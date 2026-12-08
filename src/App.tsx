import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderSync,
  GitCompareArrows,
  Loader2,
  MessageSquare,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { ChatPanel, detectSpecialLink } from './components/ChatPanel';
import { ComparisonView } from './components/ComparisonView';
import { CoopDownloadView } from './components/CoopDownloadView';
import { DuplicatesView } from './components/DuplicatesView';
import { FriendsView } from './components/FriendsView';
import { GameDiagnosticView } from './components/GameDiagnosticView';
import { ModsLibraryView } from './components/ModsLibraryView';
import { OwnerBuildPackModal } from './components/OwnerBuildPackModal';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type ActiveTab } from './components/Sidebar';
import { SyncPackModal } from './components/SyncPackModal';
import {
  VortexConnectModal,
  mapNativeScannedMods,
  type VortexModalMode,
} from './components/VortexConnectModal';
import { playSubtleChime, usePreferences } from './context/PreferencesContext';
import { VORTEX_GAMES, resolveVortexGameProfile } from './data/games';
import {
  VortexP2PClient,
  generatePeerId,
  type P2PDiagnosticEvent,
  type P2PSocketSnapshot,
} from './services/p2pClient';
import {
  APP_VERSION,
  getApiBaseUrl,
  type UpdateCheckResult,
  type UpdateProgressInfo,
  type VortexRecentDownload,
} from './utils/serverConfig';
import type {
  ChatAttachment,
  ChatMessage,
  ChatReplyRef,
  ComparisonResult,
  ComparisonSessionRequest,
  CoopDownloadItem,
  FriendPeer,
  GameProfile,
  IncomingInvite,
  ModTransferProgress,
  P2PPacket,
  ParticularityFilter,
  SyncPackData,
  SyncPackModItem,
  VortexMod,
} from './types/vortex';
import {
  compareModLists,
  detectDuplicates,
  filterModsByParticularity,
  parseVortexFolderName,
} from './utils/vortexParser';

function compareSemverStrings(a: string, b: string): number {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

const STORAGE_KEYS = {
  peerId: 'vortexlink_peer_id_v1',
  displayName: 'vortexlink_display_name_v1',
  friends: 'vortexlink_friends_v1',
  modsByGame: 'vortexlink_mods_by_game_v1',
  folderByGame: 'vortexlink_folder_by_game_v1',
  externalFoldersByGame: 'vortexlink_external_folders_v1',
  messages: 'vortexlink_messages_v1',
  customGames: 'vortexlink_custom_games_v1',
  dismissedDuplicates: 'vortexlink_dismissed_duplicates_v1',
};

const PEER_ID_REGEX = /^VTX-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_PLACEHOLDER_NAMES = new Set(['Joueur PC', 'Player PC', 'Amie', 'Friend']);

function shouldAutoSyncNickname(nickname: string, prevRemote?: string): boolean {
  const trimmed = (nickname || '').trim();
  if (!trimmed) return true;
  if (DEFAULT_PLACEHOLDER_NAMES.has(trimmed)) return true;
  if (trimmed.startsWith('VTX-')) return true;
  if (/^(Amie|Friend)\s*\(/i.test(trimmed)) return true;
  if (prevRemote && trimmed === prevRemote.trim()) return true;
  return false;
}

function syncFriendNickname(friend: FriendPeer, incomingRemoteName?: string): string {
  const remote = (incomingRemoteName || '').trim();
  if (!remote) return friend.nickname;
  if (shouldAutoSyncNickname(friend.nickname, friend.remoteDisplayName)) {
    return remote;
  }
  return friend.nickname;
}

function mergeVortexAndExternalMods(
  vortexMods: VortexMod[],
  externalMods: VortexMod[],
  existing: VortexMod[],
): VortexMod[] {
  const prevByKey = new Map<string, VortexMod>();
  for (const m of existing) {
    if (m.fileName) prevByKey.set(`file:${m.fileName.toLowerCase()}`, m);
    prevByKey.set(`norm:${m.normalizedName}`, m);
  }

  const merged: VortexMod[] = [];
  const seenFileNames = new Set<string>();
  const seenNormVersions = new Set<string>();
  const seenExternalKeys = new Set<string>();

  for (const vm of vortexMods) {
    const prev =
      (vm.fileName ? prevByKey.get(`file:${vm.fileName.toLowerCase()}`) : undefined) ||
      prevByKey.get(`norm:${vm.normalizedName}`);
    const entry: VortexMod = prev
      ? { ...vm, enabled: prev.enabled, syncScope: prev.syncScope }
      : vm;
    merged.push(entry);
    if (entry.fileName) {
      seenFileNames.add(entry.fileName.toLowerCase().replace(/\.disabled$/i, ''));
    }
    if (entry.plugins) {
      for (const p of entry.plugins) {
        seenFileNames.add(p.toLowerCase().replace(/\.disabled$/i, ''));
      }
    }
    seenNormVersions.add(`${entry.normalizedName}::${(entry.version || '').toLowerCase()}`);
  }

  for (const em of externalMods) {
    const cleanFile = (em.fileName || '').toLowerCase().replace(/\.disabled$/i, '');
    const normVer = `${em.normalizedName}::${(em.version || '').toLowerCase()}`;
    // Avoid double-counting a file that Vortex already deployed from staging
    if (cleanFile && seenFileNames.has(cleanFile)) continue;
    if (vortexMods.length > 0 && seenNormVersions.has(normVer)) continue;
    const extKey = `${(em.sourceFolder || '').toLowerCase()}::${cleanFile || em.normalizedName}`;
    if (seenExternalKeys.has(extKey)) continue;
    seenExternalKeys.add(extKey);

    const prev =
      (em.fileName ? prevByKey.get(`file:${em.fileName.toLowerCase()}`) : undefined) ||
      prevByKey.get(`norm:${em.normalizedName}`);
    merged.push(
      prev
        ? {
            ...em,
            source: 'external-folder',
            syncScope: prev.syncScope,
          }
        : { ...em, source: 'external-folder' },
    );
  }

  return merged;
}

export default function App() {
  const { prefs, t } = usePreferences();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  // Identity state
  const [peerId, setPeerId] = useState<string>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.peerId);
    if (saved && PEER_ID_REGEX.test(saved)) return saved;
    const created = generatePeerId();
    localStorage.setItem(STORAGE_KEYS.peerId, created);
    return created;
  });

  const [displayName, setDisplayName] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.displayName) || 'Joueur PC';
  });

  // Navigation & layout state (dynamic Vortex games list)
  const [activeTab, setActiveTab] = useState<ActiveTab>('mods');
  const [games, setGames] = useState<GameProfile[]>(() => {
    const saved = loadJson<GameProfile[]>(STORAGE_KEYS.customGames, []);
    return saved.length > 0 ? saved : VORTEX_GAMES;
  });
  const [vortexGamesDetected, setVortexGamesDetected] = useState(false);
  const [detectedModCounts, setDetectedModCounts] = useState<Record<string, number>>({});
  const [selectedGameId, setSelectedGameId] = useState<string>(() => {
    const saved = loadJson<GameProfile[]>(STORAGE_KEYS.customGames, []);
    return (saved[0] || VORTEX_GAMES[0]).id;
  });
  const [particularityFilter, setParticularityFilter] = useState<ParticularityFilter>('all');
  const [includeDisabled, setIncludeDisabled] = useState<boolean>(true);
  const [chatOpen, setChatOpen] = useState<boolean>(true);
  const [vortexModalOpen, setVortexModalOpen] = useState<boolean>(false);
  const [vortexModalTab, setVortexModalTab] = useState<VortexModalMode>('folder');
  const [diagInitialMode, setDiagInitialMode] = useState<'guard' | 'launch'>('guard');

  // Mods library per game
  const [modsByGame, setModsByGame] = useState<Record<string, VortexMod[]>>(() =>
    loadJson<Record<string, VortexMod[]>>(STORAGE_KEYS.modsByGame, {}),
  );
  const [folderByGame, setFolderByGame] = useState<Record<string, string>>(() =>
    loadJson<Record<string, string>>(STORAGE_KEYS.folderByGame, {}),
  );
  const [externalFoldersByGame, setExternalFoldersByGame] = useState<Record<string, string[]>>(() =>
    loadJson<Record<string, string[]>>(STORAGE_KEYS.externalFoldersByGame, {}),
  );
  const [dismissedDuplicatesByGame, setDismissedDuplicatesByGame] = useState<
    Record<string, string[]>
  >(() => loadJson<Record<string, string[]>>(STORAGE_KEYS.dismissedDuplicates, {}));

  // P2P Friends & messaging state
  const [serverConnected, setServerConnected] = useState(false);
  const [p2pDiagnosticSnapshot, setP2pDiagnosticSnapshot] = useState<P2PSocketSnapshot | null>(
    null,
  );
  const [p2pDiagnosticLogs, setP2pDiagnosticLogs] = useState<P2PDiagnosticEvent[]>([]);
  const [friends, setFriends] = useState<FriendPeer[]>(() => {
    const saved = loadJson<FriendPeer[]>(STORAGE_KEYS.friends, []);
    return saved.map((f) => ({
      ...f,
      nickname: syncFriendNickname(f, f.remoteDisplayName),
      online: false,
      transport: 'offline' as const,
    }));
  });
  const [selectedFriendId, setSelectedFriendId] = useState<string>(() => {
    const saved = loadJson<FriendPeer[]>(STORAGE_KEYS.friends, []);
    return saved.find((f) => f.status === 'accepted')?.peerId || '';
  });
  const [incomingInvites, setIncomingInvites] = useState<IncomingInvite[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadJson<ChatMessage[]>(STORAGE_KEYS.messages, []),
  );
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});

  // Mutual P2P Comparison state
  const [outgoingCompare, setOutgoingCompare] = useState<{
    requestId: string;
    friendPeerId: string;
    friendName: string;
    gameId: string;
    gameName: string;
    filter: ParticularityFilter;
    localModsSnapshot: VortexMod[];
    sentAt: number;
  } | null>(null);
  const [incomingCompareRequests, setIncomingCompareRequests] = useState<
    ComparisonSessionRequest[]
  >([]);
  const [comparisonResult, setComparisonResult] = useState<ComparisonResult | null>(null);
  const [refreshingComparison, setRefreshingComparison] = useState<boolean>(false);

  // Download Together (Co-op Download) state
  const [coopItems, setCoopItems] = useState<CoopDownloadItem[]>([]);
  const [watchingDownloads, setWatchingDownloads] = useState<boolean>(false);
  const [watchedDirPath, setWatchedDirPath] = useState<string | null>(null);

  // Auto-Updater (Wispbyte) state
  const [appVersion, setAppVersion] = useState<string>(APP_VERSION);
  const [updateState, setUpdateState] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [installingUpdate, setInstallingUpdate] = useState<boolean>(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressInfo | null>(null);

  // Rapid Sync Pack modal state
  const [activeSyncPack, setActiveSyncPack] = useState<SyncPackData | null>(null);
  const [syncPackLoading, setSyncPackLoading] = useState(false);
  const [syncPackError, setSyncPackError] = useState<string | null>(null);
  const [generatingPack, setGeneratingPack] = useState(false);

  // Direct P2P Mod File Transfer state
  const [modTransfers, setModTransfers] = useState<Record<string, ModTransferProgress>>({});
  const [p2pBatchState, setP2pBatchState] = useState<{
    active: boolean;
    total: number;
    completed: number;
    failed: number;
    currentModName: string;
  } | null>(null);

  // Passcode-protected Admin Mode state (token strictly in React memory — never persisted to localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [ownerPackModalOpen, setOwnerPackModalOpen] = useState<boolean>(false);
  const [pendingDeleteMod, setPendingDeleteMod] = useState<VortexMod | null>(null);
  const [deleteConfirmStep, setDeleteConfirmStep] = useState<1 | 2>(1);
  const [deletingMod, setDeletingMod] = useState<boolean>(false);
  const brandClickCountRef = useRef(0);
  const brandClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Subtle toast banner
  const [notice, setNotice] = useState<string | null>(null);
  const showNotice = useCallback((text: string) => {
    setNotice(text);
  }, []);

  // Desktop / Browser Notification helper (strictly honors prefs.notificationsEnabled)
  const notifyUser = useCallback((title: string, body: string) => {
    if (!prefsRef.current.notificationsEnabled) return;
    if (window.vortexNative?.showNativeNotification) {
      void window.vortexNative.showNativeNotification({ title, body });
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        try {
          new Notification(title, { body });
        } catch {
          // Ignore browser notification errors in sandboxed iframes
        }
      }
    }
  }, []);

  // Request browser notification permission gently if user enabled notifications on Web
  useEffect(() => {
    if (
      !window.vortexNative &&
      prefs.notificationsEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      void Notification.requestPermission().catch(() => {});
    }
  }, [prefs.notificationsEnabled]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4200);
    return () => clearTimeout(timer);
  }, [notice]);

  // Persist local data
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.peerId, peerId);
  }, [peerId]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.displayName, displayName);
  }, [displayName]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.modsByGame, JSON.stringify(modsByGame));
  }, [modsByGame]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.folderByGame, JSON.stringify(folderByGame));
  }, [folderByGame]);

  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEYS.externalFoldersByGame,
      JSON.stringify(externalFoldersByGame),
    );
  }, [externalFoldersByGame]);

  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEYS.dismissedDuplicates,
      JSON.stringify(dismissedDuplicatesByGame),
    );
  }, [dismissedDuplicatesByGame]);

  useEffect(() => {
    const persistable = friends.map((f) => ({
      ...f,
      online: false,
      transport: 'offline' as const,
    }));
    localStorage.setItem(STORAGE_KEYS.friends, JSON.stringify(persistable));
  }, [friends]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(messages.slice(-200)));
    } catch {
      // If base64 images exceed localStorage quota, store text-only copies safely
      try {
        const compact = messages.slice(-120).map((m) =>
          m.attachment?.kind === 'image' ? { ...m, attachment: undefined } : m,
        );
        localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(compact));
      } catch {
        // Ignore storage errors
      }
    }
  }, [messages]);

  // Derived data for selected game
  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) || games[0] || VORTEX_GAMES[0],
    [games, selectedGameId],
  );
  const currentGameMods = useMemo(
    () => modsByGame[selectedGame.id] || [],
    [modsByGame, selectedGame.id],
  );
  const allCurrentDuplicates = useMemo(
    () => detectDuplicates(currentGameMods, prefs.language),
    [currentGameMods, prefs.language],
  );
  const dismissedIdsForGame = useMemo(
    () => new Set(dismissedDuplicatesByGame[selectedGame.id] || []),
    [dismissedDuplicatesByGame, selectedGame.id],
  );
  const currentDuplicates = useMemo(
    () => allCurrentDuplicates.filter((d) => !dismissedIdsForGame.has(d.id)),
    [allCurrentDuplicates, dismissedIdsForGame],
  );
  const dismissedCurrentDuplicates = useMemo(
    () => allCurrentDuplicates.filter((d) => dismissedIdsForGame.has(d.id)),
    [allCurrentDuplicates, dismissedIdsForGame],
  );
  const totalUnreadMessages = useMemo(
    () => friends.reduce((acc, f) => acc + f.unreadCount, 0),
    [friends],
  );

  // Discover ALL games managed in the user's local Vortex installation on PC (.exe)
  const discoverLocalVortexGames = useCallback(async () => {
    if (!window.vortexNative?.discoverVortexGames) return;
    try {
      const res = await window.vortexNative.discoverVortexGames();
      if (!res.ok || res.games.length === 0) return;

      const discoveredProfiles = res.games.map((g) =>
        resolveVortexGameProfile(g.gameId, undefined, g.stagingPath || undefined),
      );
      const counts: Record<string, number> = {};
      const discoveredExternals: Record<string, string[]> = {};
      for (const g of res.games) {
        const gid = g.gameId.toLowerCase();
        counts[gid] = g.modCount;
        if (Array.isArray(g.externalFolders) && g.externalFolders.length > 0) {
          discoveredExternals[gid] = g.externalFolders;
        }
      }

      if (Object.keys(discoveredExternals).length > 0) {
        setExternalFoldersByGame((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [gid, folders] of Object.entries(discoveredExternals)) {
            const current = next[gid] || [];
            const lowerSet = new Set(current.map((f) => f.toLowerCase()));
            const additions = folders.filter((f) => f && !lowerSet.has(f.toLowerCase()));
            if (additions.length > 0) {
              next[gid] = [...current, ...additions];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      setDetectedModCounts(counts);
      setVortexGamesDetected(true);
      setGames((prev) => {
        const byId = new Map<string, GameProfile>();
        for (const p of discoveredProfiles) byId.set(p.id, p);
        // Keep any custom user-added games that already had mods saved
        for (const existing of prev) {
          if (!byId.has(existing.id) && (modsByGame[existing.id]?.length || 0) > 0) {
            byId.set(existing.id, existing);
          }
        }
        const merged = Array.from(byId.values());
        localStorage.setItem(STORAGE_KEYS.customGames, JSON.stringify(merged));
        return merged;
      });

      const activeLower = res.activeGameId?.toLowerCase();
      setSelectedGameId((curr) => {
        if (activeLower && discoveredProfiles.some((p) => p.id === activeLower)) {
          return activeLower;
        }
        return discoveredProfiles.some((p) => p.id === curr) ? curr : discoveredProfiles[0].id;
      });
    } catch {
      // Ignore native discovery failure cleanly
    }
  }, [modsByGame]);

  useEffect(() => {
    void discoverLocalVortexGames();
    // Run once on startup in Electron PC app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAddCustomGame = useCallback(
    (rawInput: string) => {
      const id = rawInput
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '');
      if (!id) return;
      const profile = resolveVortexGameProfile(id, rawInput.trim());
      setGames((prev) => {
        if (prev.some((g) => g.id === profile.id)) return prev;
        const next = [profile, ...prev];
        localStorage.setItem(STORAGE_KEYS.customGames, JSON.stringify(next));
        return next;
      });
      setSelectedGameId(profile.id);
      showNotice(
        prefsRef.current.language === 'en'
          ? `Game "${profile.name}" added to your list.`
          : `Jeu « ${profile.name} » ajouté à votre liste.`,
      );
    },
    [showNotice],
  );

  const [refreshingVortex, setRefreshingVortex] = useState(false);

  // Refs for latest state inside P2P & async rescan callbacks
  const friendsRef = useRef(friends);
  friendsRef.current = friends;
  const folderByGameRef = useRef(folderByGame);
  folderByGameRef.current = folderByGame;
  const externalFoldersByGameRef = useRef(externalFoldersByGame);
  externalFoldersByGameRef.current = externalFoldersByGame;
  const modsByGameRef = useRef(modsByGame);
  modsByGameRef.current = modsByGame;
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const selectedGameRef = useRef(selectedGame);
  selectedGameRef.current = selectedGame;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;
  const peerIdRef = useRef(peerId);
  peerIdRef.current = peerId;
  const includeDisabledRef = useRef(includeDisabled);
  includeDisabledRef.current = includeDisabled;
  const outgoingCompareRef = useRef(outgoingCompare);
  outgoingCompareRef.current = outgoingCompare;
  const comparisonResultRef = useRef(comparisonResult);
  comparisonResultRef.current = comparisonResult;
  const pendingCompareRefreshRef = useRef<{
    requestId: string;
    friendPeerId: string;
    friendName: string;
    game: GameProfile;
    filter: ParticularityFilter;
    localModsSnapshot: VortexMod[];
    timer?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const coopWatchFriendIdRef = useRef<string>('');
  const coopLocalFilesRef = useRef<Map<string, string>>(new Map());
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const selectedFriendRef = useRef(selectedFriendId);
  selectedFriendRef.current = selectedFriendId;
  const p2pRef = useRef<VortexP2PClient | null>(null);

  // Fresh Vortex + Outside Vortex scan helper: reads the REAL local Vortex staging folder AND
  // every linked non-Vortex mod folder so newly installed/updated mods are always up to date.
  const rescanGameFromVortex = useCallback(
    async (game: GameProfile, silent = true, explicitExternalFolders?: string[]): Promise<VortexMod[]> => {
      const existing = modsByGameRef.current[game.id] || [];
      if (!window.vortexNative) return existing;

      setRefreshingVortex(true);
      try {
        const storedFolder = folderByGameRef.current[game.id];
        const hasStoredPath = Boolean(
          storedFolder && (storedFolder.includes('\\') || storedFolder.includes('/')),
        );
        const hasRealDefaultPath = Boolean(
          game.defaultVortexPath && !game.defaultVortexPath.includes('<Nom>'),
        );
        const preferLiveVortexState = Boolean(window.__VORTEXLINK_CONFIG__?.isVortexExtension);

        let res = preferLiveVortexState
          ? await window.vortexNative.scanVortexGame(game.id, game.nexusDomain)
          : hasStoredPath
            ? await window.vortexNative.scanCustomPath(storedFolder)
            : hasRealDefaultPath
              ? await window.vortexNative.scanCustomPath(game.defaultVortexPath)
              : await window.vortexNative.scanVortexGame(game.id, game.nexusDomain);

        if (preferLiveVortexState && (!res.ok || !res.mods || res.mods.length === 0) && hasStoredPath) {
          res = await window.vortexNative.scanCustomPath(storedFolder);
        } else if (
          !preferLiveVortexState &&
          (!res.ok || !res.mods || res.mods.length === 0) &&
          (hasStoredPath || hasRealDefaultPath)
        ) {
          res = await window.vortexNative.scanVortexGame(game.id, game.nexusDomain);
        }

        const vortexMods =
          res.ok && res.mods && res.mods.length > 0 ? mapNativeScannedMods(res.mods) : [];

        // Also scan all linked external (non-Vortex) folders for this game
        let linkedFolders = explicitExternalFolders ?? (externalFoldersByGameRef.current[game.id] || []);

        // If no Vortex mods AND no linked external folders yet, auto-discover standard external folders
        if (
          vortexMods.length === 0 &&
          linkedFolders.length === 0 &&
          window.vortexNative.discoverExternalModFolders
        ) {
          const disc = await window.vortexNative.discoverExternalModFolders(game.id, game.name);
          if (disc.ok && disc.folders.length > 0) {
            const withMods = disc.folders.filter((f) => f.modCount > 0).map((f) => f.path);
            if (withMods.length > 0) {
              linkedFolders = withMods;
              setExternalFoldersByGame((prev) => ({ ...prev, [game.id]: withMods }));
            }
          }
        }

        const externalMods: VortexMod[] = [];
        if (window.vortexNative.scanExternalFolder && linkedFolders.length > 0) {
          for (const folder of linkedFolders) {
            try {
              const extRes = await window.vortexNative.scanExternalFolder(folder, game.id);
              if (extRes.ok && extRes.mods && extRes.mods.length > 0) {
                const mappedExt = mapNativeScannedMods(extRes.mods).map((m) => ({
                  ...m,
                  source: 'external-folder' as const,
                  sourceFolder: m.sourceFolder || extRes.stagingPath || folder,
                }));
                externalMods.push(...mappedExt);
              }
            } catch {
              // Ignore individual external folder errors
            }
          }
        }

        if (vortexMods.length > 0 || externalMods.length > 0) {
          const merged = mergeVortexAndExternalMods(vortexMods, externalMods, existing);

          setModsByGame((prev) => ({ ...prev, [game.id]: merged }));
          if (res.ok && res.stagingPath) {
            setFolderByGame((prev) => ({
              ...prev,
              [game.id]: res.stagingPath || prev[game.id] || `Vortex PC (${game.shortName})`,
            }));
          } else if (linkedFolders.length > 0 && !folderByGameRef.current[game.id]) {
            setFolderByGame((prev) => ({ ...prev, [game.id]: linkedFolders[0] }));
          }
          setDetectedModCounts((prev) => ({ ...prev, [game.id]: merged.length }));

          if (!silent) {
            const extFinalCount = merged.filter((m) => m.source === 'external-folder').length;
            showNotice(
              prefsRef.current.language === 'en'
                ? `Refreshed ${game.shortName}: ${merged.length} mods detected${extFinalCount > 0 ? ` (${extFinalCount} outside Vortex)` : ''}.`
                : `Actualisé pour ${game.shortName} : ${merged.length} mods détectés${extFinalCount > 0 ? ` (dont ${extFinalCount} hors Vortex)` : ''}.`,
            );
          }
          return merged;
        }

        // If disk folders were successfully scanned and now have 0 mods (e.g. last mod was deleted), reflect empty list
        if (res.ok || linkedFolders.length > 0) {
          const remaining = existing.filter((m) => m.source === 'manual');
          setModsByGame((prev) => ({ ...prev, [game.id]: remaining }));
          setDetectedModCounts((prev) => ({ ...prev, [game.id]: remaining.length }));
          return remaining;
        }

        if (!silent && existing.length === 0) {
          showNotice(
            prefsRef.current.language === 'en'
              ? `No mods auto-detected for ${game.shortName}. Click "Mod Sources" to pick your Vortex or game mods folder.`
              : `Aucun mod détecté automatiquement pour ${game.shortName}. Cliquez sur « Sources & dossiers » pour choisir Vortex ou un dossier hors Vortex.`,
          );
        }
        return existing;
      } catch {
        return existing;
      } finally {
        setRefreshingVortex(false);
      }
    },
    [showNotice],
  );

  const handleLinkExternalFolder = useCallback(
    (gameId: string, folderPath: string) => {
      const trimmed = folderPath.trim();
      if (!trimmed) return;
      const current = externalFoldersByGameRef.current[gameId] || [];
      if (current.some((f) => f.toLowerCase() === trimmed.toLowerCase())) return;
      const nextList = [...current, trimmed];
      externalFoldersByGameRef.current = {
        ...externalFoldersByGameRef.current,
        [gameId]: nextList,
      };
      setExternalFoldersByGame((prev) => ({ ...prev, [gameId]: nextList }));
      const targetGame = gamesRef.current.find((g) => g.id === gameId);
      if (targetGame) {
        void rescanGameFromVortex(targetGame, true, nextList);
      }
    },
    [rescanGameFromVortex],
  );

  const handleRemoveExternalFolder = useCallback(
    (gameId: string, folderPath: string) => {
      const current = externalFoldersByGameRef.current[gameId] || [];
      const nextList = current.filter((f) => f.toLowerCase() !== folderPath.toLowerCase());
      externalFoldersByGameRef.current = {
        ...externalFoldersByGameRef.current,
        [gameId]: nextList,
      };
      setExternalFoldersByGame((prev) => ({ ...prev, [gameId]: nextList }));
      const targetGame = gamesRef.current.find((g) => g.id === gameId);
      if (targetGame) {
        void rescanGameFromVortex(targetGame, false, nextList);
      }
    },
    [rescanGameFromVortex],
  );

  // Automatic fresh Vortex rescan once per session per game on PC (.exe)
  const autoTriedGamesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!window.vortexNative) return;
    if (autoTriedGamesRef.current.has(selectedGame.id)) return;
    autoTriedGamesRef.current.add(selectedGame.id);

    const hadCachedMods = (modsByGameRef.current[selectedGame.id] || []).length > 0;
    void rescanGameFromVortex(selectedGame, hadCachedMods);
  }, [selectedGame, rescanGameFromVortex]);

  // Direct P2P Mod Transfer mutable session refs (zero stale closures)
  const activeUploadsRef = useRef<
    Map<
      string,
      {
        cancelled: boolean;
        ackedIndex: number;
        wakeAck?: () => void;
      }
    >
  >(new Map());

  const activeDownloadsRef = useRef<
    Map<
      string,
      {
        transferId: string;
        modKey: string;
        peerId: string;
        peerName: string;
        gameId: string;
        nexusDomain: string;
        modName: string;
        archiveName: string;
        coopItemId?: string;
        totalChunks: number;
        totalBytes: number;
        downloadedAt?: number;
        source?: 'vortex-download' | 'staging-zip' | 'local-file';
        receivedChunks: number;
        bytesReceived: number;
        useNative: boolean;
        browserChunks: Uint8Array[];
        writeChain: Promise<void>;
        doneResolve?: (ok: boolean) => void;
        timeoutTimer?: ReturnType<typeof setTimeout>;
        cancelled: boolean;
      }
    >
  >(new Map());
  const batchCancelledRef = useRef(false);

  const upsertTransfer = useCallback(
    (transferId: string, updater: (prev?: ModTransferProgress) => ModTransferProgress) => {
      setModTransfers((prev) => ({
        ...prev,
        [transferId]: updater(prev[transferId]),
      }));
    },
    [],
  );

  const runIncomingModUpload = useCallback(
    async (
      fromPeerId: string,
      friendLabel: string,
      req: Extract<P2PPacket, { kind: 'mod-transfer:request' }>,
    ) => {
      const {
        transferId,
        gameId,
        nexusDomain,
        modName,
        fileName,
        archiveName,
        nexusModId,
        version,
        coopItemId,
      } = req;
      const CHUNK_SIZE = 48 * 1024;
      const ACK_WINDOW = 4;

      if (!window.vortexNative?.packageModForP2P || !window.vortexNative?.readP2PChunk) {
        p2pRef.current?.sendPacket(fromPeerId, {
          kind: 'mod-transfer:meta',
          transferId,
          ok: false,
          modName,
          error:
            prefsRef.current.language === 'en'
              ? 'Your friend must use VortexLink inside Vortex or the desktop app to share mod files.'
              : 'Votre amie doit utiliser VortexLink dans Vortex ou le logiciel PC pour partager ses fichiers de mods.',
        });
        return;
      }

      const uploadState = {
        cancelled: false,
        ackedIndex: -1,
        wakeAck: undefined as (() => void) | undefined,
      };
      activeUploadsRef.current.set(transferId, uploadState);

      if (coopItemId) {
        setCoopItems((prev) =>
          prev.map((it) =>
            it.id === coopItemId ? { ...it, remoteStatus: 'sending', transferId } : it,
          ),
        );
      }

      const modKey = coopItemId ? `coop:${coopItemId}` : `upload:${transferId}`;
      upsertTransfer(transferId, () => ({
        transferId,
        modKey,
        direction: 'upload',
        peerId: fromPeerId,
        peerName: friendLabel,
        gameId,
        modName,
        status: 'packaging',
        receivedChunks: 0,
        totalChunks: 1,
        bytesTransferred: 0,
        totalBytes: 0,
        updatedAt: Date.now(),
      }));

      try {
        const storedFolder = folderByGameRef.current[gameId];
        const stagingPath =
          storedFolder && (storedFolder.includes('\\') || storedFolder.includes('/'))
            ? storedFolder
            : undefined;

        const mappedLocalPath = coopItemId ? coopLocalFilesRef.current.get(coopItemId) : undefined;
        // Also resolve direct file path if the requested mod lives in a linked external (non-Vortex) folder
        let externalFilePath: string | undefined;
        if (!mappedLocalPath) {
          const gameMods = modsByGameRef.current[gameId] || [];
          const match = gameMods.find(
            (m) =>
              m.source === 'external-folder' &&
              m.sourceFolder &&
              m.fileName &&
              ((fileName && m.fileName.toLowerCase() === fileName.toLowerCase()) ||
                m.name.toLowerCase() === modName.toLowerCase()),
          );
          if (match && match.sourceFolder && match.fileName) {
            const sep = match.sourceFolder.includes('\\') ? '\\' : '/';
            externalFilePath = `${match.sourceFolder.replace(/[\\/]+$/, '')}${sep}${match.fileName}`;
          }
        }
        const directFilePath = mappedLocalPath || externalFilePath;
        const pkg =
          directFilePath && window.vortexNative.packageLocalFileForP2P
            ? await window.vortexNative.packageLocalFileForP2P({
                transferId,
                filePath: directFilePath,
              })
            : await window.vortexNative.packageModForP2P({
                transferId,
                gameId,
                nexusDomain,
                stagingPath,
                modName,
                fileName,
                archiveName,
                nexusModId,
                version,
              });

        if (uploadState.cancelled) {
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'cancelled',
            updatedAt: Date.now(),
          }));
          return;
        }

        if (!pkg.ok || !pkg.archiveName || typeof pkg.sizeBytes !== 'number') {
          const errMsg = pkg.error || `Mod « ${modName} » introuvable sur ce PC.`;
          p2pRef.current?.sendPacket(fromPeerId, {
            kind: 'mod-transfer:meta',
            transferId,
            ok: false,
            modName,
            error: errMsg,
          });
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'error',
            error: errMsg,
            updatedAt: Date.now(),
          }));
          return;
        }

        // Enforce strict direct PC-to-PC WebRTC tunnel before sending any file chunks (0 bytes on Wispbyte!)
        const directReady = await p2pRef.current?.ensureDirectP2P(fromPeerId, 9000);
        if (!directReady) {
          const errMsg =
            prefsRef.current.language === 'en'
              ? 'Direct P2P connection could not be established (blocked by router/firewall). Mod files are only transferred directly PC-to-PC.'
              : 'Impossible d’établir la connexion P2P directe (bloquée par un routeur ou pare-feu). Les archives de mods passent uniquement en direct de PC à PC.';
          p2pRef.current?.sendPacket(fromPeerId, {
            kind: 'mod-transfer:meta',
            transferId,
            ok: false,
            modName,
            error: errMsg,
          });
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'error',
            error: errMsg,
            updatedAt: Date.now(),
          }));
          return;
        }

        const totalBytes = pkg.sizeBytes;
        const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE));

        upsertTransfer(transferId, (prev) => ({
          ...(prev as ModTransferProgress),
          archiveName: pkg.archiveName,
          source: pkg.source,
          status: 'transferring',
          totalChunks,
          totalBytes,
          updatedAt: Date.now(),
        }));

        p2pRef.current?.sendPacket(fromPeerId, {
          kind: 'mod-transfer:meta',
          transferId,
          ok: true,
          modName,
          archiveName: pkg.archiveName,
          sizeBytes: totalBytes,
          totalChunks,
          chunkSize: CHUNK_SIZE,
          downloadedAt: pkg.downloadedAt,
          source: pkg.source,
        });

        let sentBytes = 0;
        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
          if (uploadState.cancelled) break;

          const offset = chunkIndex * CHUNK_SIZE;
          const length = Math.min(CHUNK_SIZE, Math.max(1, totalBytes - offset));
          const readRes = await window.vortexNative.readP2PChunk({
            transferId,
            offset,
            length,
          });
          if (!readRes.ok || typeof readRes.dataBase64 !== 'string') {
            const errMsg = readRes.error || 'Erreur lecture disque du mod.';
            p2pRef.current?.sendPacket(fromPeerId, {
              kind: 'mod-transfer:cancel',
              transferId,
              reason: errMsg,
            });
            upsertTransfer(transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: errMsg,
              updatedAt: Date.now(),
            }));
            return;
          }

          await p2pRef.current?.waitForChannelReady(fromPeerId);
          if (uploadState.cancelled) break;

          const sentDirectly = p2pRef.current?.sendDirectOnlyPacket(fromPeerId, {
            kind: 'mod-transfer:chunk',
            transferId,
            chunkIndex,
            totalChunks,
            dataBase64: readRes.dataBase64,
          });
          if (!sentDirectly) {
            const errMsg =
              prefsRef.current.language === 'en'
                ? 'Direct P2P connection dropped during transfer.'
                : 'Connexion P2P directe interrompue pendant le transfert.';
            p2pRef.current?.sendPacket(fromPeerId, {
              kind: 'mod-transfer:cancel',
              transferId,
              reason: errMsg,
            });
            upsertTransfer(transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: errMsg,
              updatedAt: Date.now(),
            }));
            return;
          }

          sentBytes += readRes.bytesRead || length;

          if (chunkIndex % 3 === 0 || chunkIndex === totalChunks - 1) {
            const chunksNow = chunkIndex + 1;
            const bytesNow = Math.min(totalBytes, sentBytes);
            upsertTransfer(transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              receivedChunks: chunksNow,
              bytesTransferred: bytesNow,
              updatedAt: Date.now(),
            }));
          }

          // Windowed ACK flow control so receiver disk & network stay in sync
          const isLast = chunkIndex === totalChunks - 1;
          while (
            !uploadState.cancelled &&
            (isLast ? uploadState.ackedIndex < chunkIndex : chunkIndex - uploadState.ackedIndex >= ACK_WINDOW)
          ) {
            const timedOut = await new Promise<boolean>((resolve) => {
              const timer = setTimeout(() => {
                uploadState.wakeAck = undefined;
                resolve(true);
              }, 25000);
              uploadState.wakeAck = () => {
                clearTimeout(timer);
                uploadState.wakeAck = undefined;
                resolve(false);
              };
            });
            if (timedOut) {
              p2pRef.current?.sendPacket(fromPeerId, {
                kind: 'mod-transfer:cancel',
                transferId,
                reason: 'Délai de réception dépassé.',
              });
              upsertTransfer(transferId, (prev) => ({
                ...(prev as ModTransferProgress),
                status: 'error',
                error: 'Délai dépassé pendant l’envoi P2P.',
                updatedAt: Date.now(),
              }));
              return;
            }
          }
        }

        if (!uploadState.cancelled) {
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'done',
            receivedChunks: totalChunks,
            bytesTransferred: totalBytes,
            updatedAt: Date.now(),
          }));
          if (coopItemId) {
            setCoopItems((prev) =>
              prev.map((it) => (it.id === coopItemId ? { ...it, remoteStatus: 'received' } : it)),
            );
          }
        } else {
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'cancelled',
            updatedAt: Date.now(),
          }));
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Erreur pendant le transfert.';
        p2pRef.current?.sendPacket(fromPeerId, {
          kind: 'mod-transfer:cancel',
          transferId,
          reason: errMsg,
        });
        upsertTransfer(transferId, (prev) => ({
          ...(prev as ModTransferProgress),
          status: 'error',
          error: errMsg,
          updatedAt: Date.now(),
        }));
      } finally {
        activeUploadsRef.current.delete(transferId);
        void window.vortexNative?.cleanupP2PPackage?.(transferId);
      }
    },
    [upsertTransfer],
  );

  // Open ?sync=<token> deep link if present in URL
  const fetchSyncPackByToken = useCallback(async (token: string) => {
    if (!token) return;
    setSyncPackLoading(true);
    setSyncPackError(null);
    setActiveSyncPack(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/sync-packs/${encodeURIComponent(token)}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setSyncPackError(body.error || 'Lien de synchronisation introuvable ou expiré.');
        return;
      }
      const data = (await res.json()) as SyncPackData;
      setActiveSyncPack(data);
    } catch {
      setSyncPackError('Impossible de charger le pack de synchronisation.');
    } finally {
      setSyncPackLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('sync');
    if (token) {
      void fetchSyncPackByToken(token);
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (params.get('builder') === '1' || params.get('admin') === '1') {
      setOwnerPackModalOpen(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [fetchSyncPackByToken]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = typeof e.key === 'string' ? e.key.toLowerCase() : '';
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'a' || key === 'b')) {
        e.preventDefault();
        setOwnerPackModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleBrandSecretClick = useCallback(() => {
    brandClickCountRef.current += 1;
    if (brandClickTimerRef.current) clearTimeout(brandClickTimerRef.current);
    if (brandClickCountRef.current >= 5) {
      brandClickCountRef.current = 0;
      setOwnerPackModalOpen(true);
      return;
    }
    brandClickTimerRef.current = setTimeout(() => {
      brandClickCountRef.current = 0;
    }, 1500);
  }, []);

  // Forward-ref for auto-pulling incoming Co-op Downloads
  const pullCoopItemRef = useRef<(item: CoopDownloadItem) => Promise<void>>(async () => {});

  // Handle incoming P2P packets (WebRTC DataChannel or private relay)
  const handlePacketReceived = useCallback(
    (fromPeerId: string, packet: P2PPacket, transport: 'webrtc' | 'relay') => {
      const friend = friendsRef.current.find((f) => f.peerId === fromPeerId);
      const friendLabel = friend?.nickname || friend?.remoteDisplayName || fromPeerId;
      const isEn = prefsRef.current.language === 'en';

      switch (packet.kind) {
        case 'chat:message': {
          const newMsg: ChatMessage = {
            id: packet.messageId,
            peerId: fromPeerId,
            senderPeerId: fromPeerId,
            senderName: friend?.nickname || packet.senderName || (isEn ? 'Friend' : 'Amie'),
            text: packet.text,
            timestamp: packet.timestamp,
            transport,
            replyTo: packet.replyTo,
            attachment: packet.attachment,
          };

          setMessages((prev) => {
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          });

          const viewingThisChat =
            chatOpenRef.current && selectedFriendRef.current === fromPeerId;
          const windowHidden = typeof document !== 'undefined' && document.hidden;
          if (!viewingThisChat || windowHidden) {
            playSubtleChime(prefsRef.current.chatSoundEnabled);
            const preview =
              newMsg.text ||
              (newMsg.attachment?.kind === 'image'
                ? isEn
                  ? 'Sent an image'
                  : 'A envoyé une image'
                : newMsg.attachment?.kind === 'coop-download'
                  ? `${isEn ? 'Shared mod:' : 'Mod partagé :'} ${newMsg.attachment.modName}`
                  : newMsg.attachment?.kind === 'mod-link'
                    ? newMsg.attachment.title
                    : isEn
                      ? 'New message'
                      : 'Nouveau message');
            notifyUser(`${newMsg.senderName} — VortexLink`, preview.slice(0, 120));
          }
          if (!viewingThisChat) {
            if (prefsRef.current.autoOpenChatOnMessage) {
              setSelectedFriendId(fromPeerId);
              setChatOpen(true);
            } else {
              setFriends((prev) =>
                prev.map((f) =>
                  f.peerId === fromPeerId ? { ...f, unreadCount: f.unreadCount + 1 } : f,
                ),
              );
            }
          }
          break;
        }

        case 'chat:typing': {
          setTypingPeers((prev) => ({ ...prev, [fromPeerId]: packet.isTyping }));
          break;
        }

        case 'compare:request': {
          const req: ComparisonSessionRequest = {
            ...packet.request,
            fromPeerId,
            fromDisplayName: friendLabel,
          };
          setIncomingCompareRequests((prev) => {
            if (prev.some((r) => r.requestId === req.requestId)) return prev;
            return [req, ...prev];
          });
          playSubtleChime(prefsRef.current.chatSoundEnabled);
          const msg = isEn
            ? `${friendLabel} requested a mod comparison for ${req.gameName}.`
            : `${friendLabel} demande une comparaison de mods pour ${req.gameName}.`;
          showNotice(msg);
          notifyUser(isEn ? 'Comparison request' : 'Demande de comparaison', msg);
          break;
        }

        case 'compare:accept': {
          const pending = outgoingCompareRef.current;
          if (!pending || pending.requestId !== packet.requestId) return;
          const game = resolveVortexGameProfile(pending.gameId, pending.gameName);
          const diff = compareModLists({
            sessionId: packet.requestId,
            friendPeerId: fromPeerId,
            friendName: friendLabel,
            game,
            filter: pending.filter,
            localMods: pending.localModsSnapshot,
            remoteMods: packet.mods,
            lang: prefsRef.current.language,
          });
          setOutgoingCompare(null);
          setComparisonResult(diff);
          setActiveTab('compare');
          showNotice(
            isEn
              ? `${friendLabel} accepted the comparison for ${game.shortName}.`
              : `${friendLabel} a accepté la comparaison pour ${game.shortName}.`,
          );
          break;
        }

        case 'compare:decline': {
          const pending = outgoingCompareRef.current;
          if (pending && pending.requestId === packet.requestId) {
            setOutgoingCompare(null);
            showNotice(
              isEn
                ? `${friendLabel} declined the comparison request.`
                : `${friendLabel} a refusé la demande de comparaison.`,
            );
          }
          break;
        }

        case 'compare:refresh-request': {
          // Mutual accepted friend refreshed comparison -> silently rescan our real Vortex folder & reply
          if (!friend || friend.status !== 'accepted') break;
          void (async () => {
            const game =
              gamesRef.current.find((g) => g.id === packet.gameId) ||
              resolveVortexGameProfile(packet.gameId);
            const freshLocal = window.vortexNative
              ? await rescanGameFromVortex(game, true)
              : modsByGameRef.current[game.id] || [];
            const filteredLocal = filterModsByParticularity(
              freshLocal,
              packet.filter,
              packet.includeDisabled,
            );

            p2pRef.current?.sendPacket(fromPeerId, {
              kind: 'compare:refresh-response',
              sessionId: packet.sessionId,
              gameId: game.id,
              responderName: displayNameRef.current,
              filter: packet.filter,
              mods: filteredLocal,
            });

            // Also live-update our own ComparisonView if we were comparing this friend
            if (
              comparisonResultRef.current &&
              comparisonResultRef.current.friendPeerId === fromPeerId &&
              comparisonResultRef.current.gameId === game.id
            ) {
              const updatedDiff = compareModLists({
                sessionId: packet.sessionId,
                friendPeerId: fromPeerId,
                friendName: friendLabel,
                game,
                filter: packet.filter,
                localMods: filteredLocal,
                remoteMods: packet.mods,
                lang: prefsRef.current.language,
              });
              setComparisonResult(updatedDiff);
            }
          })();
          break;
        }

        case 'compare:refresh-response': {
          const pending = pendingCompareRefreshRef.current;
          if (!pending || pending.requestId !== packet.sessionId) break;
          if (pending.timer) clearTimeout(pending.timer);
          pendingCompareRefreshRef.current = null;
          setRefreshingComparison(false);

          const diff = compareModLists({
            sessionId: packet.sessionId,
            friendPeerId: fromPeerId,
            friendName: friendLabel,
            game: pending.game,
            filter: pending.filter,
            localMods: pending.localModsSnapshot,
            remoteMods: packet.mods,
            lang: prefsRef.current.language,
          });
          setComparisonResult(diff);
          const totalDiffs =
            diff.missingLocal.length + diff.missingRemote.length + diff.versionConflicts.length;
          showNotice(
            totalDiffs === 0
              ? isEn
                ? `Comparison refreshed: 100% synced with ${friendLabel} (0 differences)!`
                : `Comparaison actualisée : 100 % synchronisé avec ${friendLabel} (0 différence) !`
              : isEn
                ? `Comparison refreshed with ${friendLabel}: ${totalDiffs} difference(s) remaining.`
                : `Comparaison actualisée avec ${friendLabel} : ${totalDiffs} différence(s) restante(s).`,
          );
          break;
        }

        case 'coop-dl:announce': {
          const incomingItem: CoopDownloadItem = {
            id: packet.item.id,
            gameId: packet.item.gameId,
            gameName: packet.item.gameName,
            nexusDomain: packet.item.nexusDomain,
            modName: packet.item.modName,
            archiveName: packet.item.archiveName,
            version: packet.item.version,
            url: packet.item.url,
            sizeBytes: packet.item.sizeBytes,
            originPeerId: fromPeerId,
            originName: friendLabel || packet.senderName,
            targetPeerId: peerIdRef.current,
            targetName: displayNameRef.current,
            createdAt: packet.item.createdAt,
            localStatus: packet.item.hasFile ? 'ready' : 'saved',
            remoteStatus: 'received',
          };
          setCoopItems((prev) => {
            if (prev.some((it) => it.id === incomingItem.id)) return prev;
            return [incomingItem, ...prev].slice(0, 60);
          });
          playSubtleChime(prefsRef.current.chatSoundEnabled);
          const msg = packet.item.hasFile
            ? isEn
              ? `${friendLabel} shared "${incomingItem.modName}" to download together.`
              : `${friendLabel} partage « ${incomingItem.modName} » pour le télécharger ensemble.`
            : isEn
              ? `${friendLabel} shared a mod link: "${incomingItem.modName}".`
              : `${friendLabel} a partagé un lien de mod : « ${incomingItem.modName} ».`;
          showNotice(msg);
          notifyUser(isEn ? 'Download Together' : 'Télécharger ensemble', msg);

          if (
            packet.item.hasFile &&
            packet.item.autoPull &&
            prefsRef.current.autoReceiveCoopDownloads &&
            window.vortexNative?.receiveModBegin
          ) {
            void pullCoopItemRef.current(incomingItem);
          }
          break;
        }

        case 'coop-dl:status': {
          setCoopItems((prev) =>
            prev.map((it) =>
              it.id === packet.itemId
                ? {
                    ...it,
                    remoteStatus: packet.status,
                    error: packet.error || it.error,
                  }
                : it,
            ),
          );
          break;
        }

        case 'mod-transfer:request': {
          void runIncomingModUpload(fromPeerId, friendLabel, packet);
          break;
        }

        case 'mod-transfer:ack': {
          const up = activeUploadsRef.current.get(packet.transferId);
          if (up) {
            if (packet.chunkIndex > up.ackedIndex) {
              up.ackedIndex = packet.chunkIndex;
            }
            up.wakeAck?.();
          }
          break;
        }

        case 'mod-transfer:cancel': {
          const up = activeUploadsRef.current.get(packet.transferId);
          if (up) {
            up.cancelled = true;
            up.wakeAck?.();
          }
          const dl = activeDownloadsRef.current.get(packet.transferId);
          if (dl) {
            dl.cancelled = true;
            if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
            activeDownloadsRef.current.delete(packet.transferId);
            if (dl.useNative) {
              void window.vortexNative?.receiveModAbort?.(packet.transferId);
            }
            upsertTransfer(packet.transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: packet.reason || 'Transfert annulé par votre amie.',
              updatedAt: Date.now(),
            }));
            dl.doneResolve?.(false);
          }
          break;
        }

        case 'mod-transfer:meta': {
          const dl = activeDownloadsRef.current.get(packet.transferId);
          if (!dl || dl.cancelled) break;

          if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);

          if (!packet.ok || !packet.archiveName) {
            activeDownloadsRef.current.delete(packet.transferId);
            upsertTransfer(packet.transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: packet.error || 'Fichier indisponible chez votre amie.',
              updatedAt: Date.now(),
            }));
            dl.doneResolve?.(false);
            break;
          }

          dl.archiveName = packet.archiveName;
          dl.totalChunks = Math.max(1, packet.totalChunks || 1);
          dl.totalBytes = packet.sizeBytes || 0;
          dl.downloadedAt = packet.downloadedAt;
          dl.source = packet.source;

          dl.timeoutTimer = setTimeout(() => {
            if (dl.cancelled) return;
            dl.cancelled = true;
            activeDownloadsRef.current.delete(dl.transferId);
            if (dl.useNative) void window.vortexNative?.receiveModAbort?.(dl.transferId);
            p2pRef.current?.sendPacket(dl.peerId, {
              kind: 'mod-transfer:cancel',
              transferId: dl.transferId,
              reason: 'Timeout réception',
            });
            upsertTransfer(dl.transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: 'Connexion interrompue pendant le transfert.',
              updatedAt: Date.now(),
            }));
            dl.doneResolve?.(false);
          }, 45000);

          upsertTransfer(packet.transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            archiveName: dl.archiveName,
            source: dl.source,
            status: 'transferring',
            totalChunks: dl.totalChunks,
            totalBytes: dl.totalBytes,
            updatedAt: Date.now(),
          }));

          if (dl.useNative && window.vortexNative?.receiveModBegin) {
            dl.writeChain = dl.writeChain.then(async () => {
              if (dl.cancelled) return;
              const beginRes = await window.vortexNative!.receiveModBegin!({
                transferId: dl.transferId,
                gameId: dl.gameId,
                nexusDomain: dl.nexusDomain,
                archiveName: dl.archiveName,
              });
              if (!beginRes.ok) {
                dl.cancelled = true;
                if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
                activeDownloadsRef.current.delete(dl.transferId);
                p2pRef.current?.sendPacket(dl.peerId, {
                  kind: 'mod-transfer:cancel',
                  transferId: dl.transferId,
                  reason: beginRes.error || 'Erreur écriture disque',
                });
                upsertTransfer(dl.transferId, (prev) => ({
                  ...(prev as ModTransferProgress),
                  status: 'error',
                  error: beginRes.error || "Impossible d'écrire dans Vortex Downloads.",
                  updatedAt: Date.now(),
                }));
                dl.doneResolve?.(false);
              }
            });
          }
          break;
        }

        case 'mod-transfer:chunk': {
          const dl = activeDownloadsRef.current.get(packet.transferId);
          if (!dl || dl.cancelled) break;

          if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
          dl.timeoutTimer = setTimeout(() => {
            if (dl.cancelled) return;
            dl.cancelled = true;
            activeDownloadsRef.current.delete(dl.transferId);
            if (dl.useNative) void window.vortexNative?.receiveModAbort?.(dl.transferId);
            upsertTransfer(dl.transferId, (prev) => ({
              ...(prev as ModTransferProgress),
              status: 'error',
              error: 'Connexion interrompue pendant le téléchargement.',
              updatedAt: Date.now(),
            }));
            dl.doneResolve?.(false);
          }, 45000);

          dl.writeChain = dl.writeChain.then(async () => {
            if (dl.cancelled) return;

            if (dl.useNative && window.vortexNative?.receiveModChunk) {
              const writeRes = await window.vortexNative.receiveModChunk({
                transferId: dl.transferId,
                dataBase64: packet.dataBase64,
              });
              if (!writeRes.ok) {
                dl.cancelled = true;
                if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
                activeDownloadsRef.current.delete(dl.transferId);
                p2pRef.current?.sendPacket(dl.peerId, {
                  kind: 'mod-transfer:cancel',
                  transferId: dl.transferId,
                  reason: writeRes.error || 'Erreur écriture chunk',
                });
                upsertTransfer(dl.transferId, (prev) => ({
                  ...(prev as ModTransferProgress),
                  status: 'error',
                  error: writeRes.error || "Erreur d'écriture sur le disque.",
                  updatedAt: Date.now(),
                }));
                dl.doneResolve?.(false);
                return;
              }
              dl.bytesReceived = writeRes.bytesWritten || dl.bytesReceived;
            } else {
              const binary = atob(packet.dataBase64);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i += 1) {
                bytes[i] = binary.charCodeAt(i);
              }
              dl.browserChunks.push(bytes);
              dl.bytesReceived += bytes.length;
            }

            dl.receivedChunks += 1;

            p2pRef.current?.sendPacket(dl.peerId, {
              kind: 'mod-transfer:ack',
              transferId: dl.transferId,
              chunkIndex: packet.chunkIndex,
            });

            const isFinal = packet.chunkIndex >= dl.totalChunks - 1;
            if (!isFinal && dl.receivedChunks % 2 === 0) {
              upsertTransfer(dl.transferId, (prev) => ({
                ...(prev as ModTransferProgress),
                receivedChunks: dl.receivedChunks,
                bytesTransferred: Math.min(dl.totalBytes || dl.bytesReceived, dl.bytesReceived),
                updatedAt: Date.now(),
              }));
            }

            if (isFinal) {
              if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
              upsertTransfer(dl.transferId, (prev) => ({
                ...(prev as ModTransferProgress),
                status: 'saving',
                receivedChunks: dl.totalChunks,
                bytesTransferred: dl.totalBytes || dl.bytesReceived,
                updatedAt: Date.now(),
              }));

              if (dl.useNative && window.vortexNative?.receiveModFinish) {
                const fin = await window.vortexNative.receiveModFinish({
                  transferId: dl.transferId,
                  downloadedAt: dl.downloadedAt,
                });
                activeDownloadsRef.current.delete(dl.transferId);
                if (!fin.ok) {
                  upsertTransfer(dl.transferId, (prev) => ({
                    ...(prev as ModTransferProgress),
                    status: 'error',
                    error: fin.error || 'Impossible de finaliser le fichier.',
                    updatedAt: Date.now(),
                  }));
                  dl.doneResolve?.(false);
                  return;
                }
                upsertTransfer(dl.transferId, (prev) => ({
                  ...(prev as ModTransferProgress),
                  status: 'done',
                  savedPath: fin.savedPath,
                  downloadsDir: fin.downloadsDir,
                  updatedAt: Date.now(),
                }));
                dl.doneResolve?.(true);
              } else {
                // Browser fallback: trigger download of the reconstructed archive
                const blob = new Blob(
                  dl.browserChunks.map((c) => c.buffer as ArrayBuffer),
                  { type: 'application/octet-stream' },
                );
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = dl.archiveName || `${dl.modName}.zip`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                activeDownloadsRef.current.delete(dl.transferId);
                upsertTransfer(dl.transferId, (prev) => ({
                  ...(prev as ModTransferProgress),
                  status: 'done',
                  updatedAt: Date.now(),
                }));
                dl.doneResolve?.(true);
              }
            }
          });
          break;
        }
      }
    },
    [notifyUser, rescanGameFromVortex, runIncomingModUpload, showNotice, upsertTransfer],
  );

  // Initialize P2P client once and clean up on unmount
  useEffect(() => {
    const initialAccepted = friendsRef.current
      .filter((f) => f.status === 'accepted' || f.status === 'pending-outgoing')
      .map((f) => f.peerId);

    const client = new VortexP2PClient(peerId, displayName, initialAccepted, {
      onServerConnectionChange: (connected) => setServerConnected(connected),
      onOnlineFriendsList: (onlineList) => {
        const onlineMap = new Map(onlineList.map((f) => [f.peerId, f.displayName]));
        setFriends((prev) =>
          prev.map((f) => {
            const remoteName = onlineMap.get(f.peerId);
            if (remoteName !== undefined) {
              return {
                ...f,
                status: 'accepted',
                online: true,
                transport: f.transport === 'webrtc' ? 'webrtc' : 'relay',
                nickname: syncFriendNickname(f, remoteName),
                remoteDisplayName: remoteName,
              };
            }
            return { ...f, online: false, transport: 'offline' };
          }),
        );
      },
      onFriendPresence: (targetId, online, remoteName) => {
        setFriends((prev) =>
          prev.map((f) =>
            f.peerId === targetId
              ? {
                  ...f,
                  online,
                  transport: online ? (f.transport === 'webrtc' ? 'webrtc' : 'relay') : 'offline',
                  nickname: syncFriendNickname(f, remoteName),
                  remoteDisplayName: remoteName || f.remoteDisplayName,
                }
              : f,
          ),
        );
      },
      onFriendTransportChange: (targetId, transport) => {
        setFriends((prev) =>
          prev.map((f) => (f.peerId === targetId ? { ...f, transport } : f)),
        );
      },
      onInviteReceived: (invite) => {
        setIncomingInvites((prev) => {
          if (prev.some((i) => i.fromPeerId === invite.fromPeerId)) return prev;
          return [invite, ...prev];
        });
        playSubtleChime(prefsRef.current.chatSoundEnabled);
        const msg =
          prefsRef.current.language === 'en'
            ? `New private P2P invite from ${invite.fromDisplayName}.`
            : `Nouvelle invitation P2P reçue de ${invite.fromDisplayName}.`;
        showNotice(msg);
        notifyUser(
          prefsRef.current.language === 'en' ? 'New P2P Invite' : 'Nouvelle invitation P2P',
          msg,
        );
      },
      onInviteAck: (_targetId, status) => {
        const isEn = prefsRef.current.language === 'en';
        if (status === 'delivered') {
          showNotice(isEn ? 'P2P invite sent to your friend.' : 'Invitation P2P envoyée à votre amie.');
        } else if (status === 'queued') {
          showNotice(
            isEn
              ? 'Invite queued. It will be delivered as soon as they come online.'
              : 'Invitation enregistrée. Elle sera délivrée dès sa connexion.',
          );
        }
      },
      onFriendAccepted: (targetId, remoteName, online) => {
        setFriends((prev) => {
          const exists = prev.some((f) => f.peerId === targetId);
          if (!exists) {
            return [
              ...prev,
              {
                peerId: targetId,
                nickname: remoteName,
                remoteDisplayName: remoteName,
                status: 'accepted',
                online,
                transport: online ? 'relay' : 'offline',
                addedAt: Date.now(),
                unreadCount: 0,
              },
            ];
          }
          return prev.map((f) =>
            f.peerId === targetId
              ? {
                  ...f,
                  status: 'accepted',
                  online,
                  transport: online ? (f.transport === 'webrtc' ? 'webrtc' : 'relay') : 'offline',
                  nickname: syncFriendNickname(f, remoteName),
                  remoteDisplayName: remoteName,
                }
              : f,
          );
        });
        setSelectedFriendId((curr) => curr || targetId);
        showNotice(
          prefsRef.current.language === 'en'
            ? `${remoteName} is now connected via P2P with you.`
            : `${remoteName} est maintenant connectée en P2P avec vous.`,
        );
      },
      onFriendDeclined: (targetId) => {
        setFriends((prev) => prev.filter((f) => f.peerId !== targetId));
        showNotice(
          prefsRef.current.language === 'en'
            ? 'Your connection request was declined.'
            : 'Votre demande de connexion a été refusée.',
        );
      },
      onPacketReceived: handlePacketReceived,
      onDeliveryFailed: () => {
        showNotice(
          prefsRef.current.language === 'en'
            ? 'Your friend appears to be offline right now.'
            : 'Votre amie semble hors ligne pour le moment.',
        );
      },
      onDiagnosticUpdate: (snapshot, logs) => {
        setP2pDiagnosticSnapshot(snapshot);
        setP2pDiagnosticLogs(logs);
      },
    });

    p2pRef.current = client;
    setP2pDiagnosticSnapshot(client.getDiagnosticSnapshot());
    client.connect();

    return () => {
      client.destroy();
      p2pRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push identity changes to P2P client
  useEffect(() => {
    const acceptedIds = friends
      .filter((f) => f.status === 'accepted' || f.status === 'pending-outgoing')
      .map((f) => f.peerId);
    p2pRef.current?.updateIdentity(peerId, displayName, acceptedIds);
  }, [peerId, displayName, friends.length]);

  // Clear unread count when selecting a friend in open chat
  const handleSelectFriend = useCallback((targetPeerId: string) => {
    setSelectedFriendId(targetPeerId);
    setFriends((prev) =>
      prev.map((f) => (f.peerId === targetPeerId ? { ...f, unreadCount: 0 } : f)),
    );
  }, []);

  // Mod library handlers
  const handleImportMods = (
    imported: VortexMod[],
    mode: 'replace' | 'merge',
    sourceLabel: string,
  ) => {
    const isPureExternal =
      imported.length > 0 && imported.every((m) => m.source === 'external-folder');

    setModsByGame((prev) => {
      const existing = prev[selectedGame.id] || [];
      if (mode === 'replace') {
        return { ...prev, [selectedGame.id]: imported };
      }
      const existingVortex = existing.filter((m) => m.source !== 'external-folder');
      const existingExt = existing.filter((m) => m.source === 'external-folder');
      const incomingVortex = imported.filter((m) => m.source !== 'external-folder');
      const incomingExt = imported.filter((m) => m.source === 'external-folder');
      const merged = mergeVortexAndExternalMods(
        [...existingVortex, ...incomingVortex],
        [...existingExt, ...incomingExt],
        existing,
      );
      return { ...prev, [selectedGame.id]: merged };
    });

    if (!isPureExternal || !folderByGameRef.current[selectedGame.id]) {
      setFolderByGame((prev) => ({ ...prev, [selectedGame.id]: sourceLabel }));
    }
    showNotice(
      prefsRef.current.language === 'en'
        ? `${imported.length} mod(s) loaded for ${selectedGame.shortName}.`
        : `${imported.length} mod(s) chargé(s) pour ${selectedGame.shortName}.`,
    );
  };

  const handleToggleModEnabled = (modId: string) => {
    const target = (modsByGame[selectedGame.id] || []).find((m) => m.id === modId);
    if (!target) return;
    const nextEnabled = !target.enabled;

    // On PC (.exe), genuinely toggle external mods on disk (.ModFolder for SMAPI / .disabled suffix)
    if (
      target.source === 'external-folder' &&
      target.sourceFolder &&
      target.fileName &&
      window.vortexNative?.toggleExternalModEnabled
    ) {
      const sep = target.sourceFolder.includes('\\') ? '\\' : '/';
      const baseFolder = target.sourceFolder.replace(/[\\/]+$/, '');
      const fullPath = `${baseFolder}${sep}${target.fileName}`;
      void window.vortexNative
        .toggleExternalModEnabled({ filePath: fullPath, enable: nextEnabled })
        .then((res) => {
          const isEn = prefsRef.current.language === 'en';
          if (res.ok) {
            const newBase = res.newPath
              ? res.newPath.split(/[\\/]/).pop() || target.fileName
              : target.fileName;
            setModsByGame((prev) => ({
              ...prev,
              [selectedGame.id]: (prev[selectedGame.id] || []).map((m) =>
                m.id === modId ? { ...m, enabled: nextEnabled, fileName: newBase } : m,
              ),
            }));
            showNotice(
              isEn
                ? `${target.name} ${nextEnabled ? 'enabled' : 'disabled'} on disk.`
                : `« ${target.name} » ${nextEnabled ? 'réactivé' : 'désactivé'} sur le PC.`,
            );
          } else {
            showNotice(
              res.error ||
                (isEn
                  ? `Could not toggle ${target.name} on disk.`
                  : `Impossible de modifier « ${target.name} » sur le disque.`),
            );
          }
        });
      return;
    }

    setModsByGame((prev) => ({
      ...prev,
      [selectedGame.id]: (prev[selectedGame.id] || []).map((m) =>
        m.id === modId ? { ...m, enabled: nextEnabled } : m,
      ),
    }));
  };

  const handleToggleModScope = (modId: string) => {
    setModsByGame((prev) => ({
      ...prev,
      [selectedGame.id]: (prev[selectedGame.id] || []).map((m) =>
        m.id === modId
          ? { ...m, syncScope: m.syncScope === 'coop-required' ? 'client-only' : 'coop-required' }
          : m,
      ),
    }));
  };

  const handleDeleteMod = (modId: string) => {
    const target = (modsByGame[selectedGame.id] || []).find((m) => m.id === modId);
    if (!target) return;
    setDeleteConfirmStep(1);
    setPendingDeleteMod(target);
  };

  const closeDeleteModModal = () => {
    if (deletingMod) return;
    setPendingDeleteMod(null);
    setDeleteConfirmStep(1);
  };

  const handleConfirmDeleteMod = async (mode: 'disk' | 'list-only') => {
    const target = pendingDeleteMod;
    if (!target || deletingMod) return;
    const isEn = prefsRef.current.language === 'en';

    if (mode === 'list-only' || !window.vortexNative?.deleteModFromDisk || !target.fileName) {
      setModsByGame((prev) => ({
        ...prev,
        [selectedGame.id]: (prev[selectedGame.id] || []).filter((m) => m.id !== target.id),
      }));
      setPendingDeleteMod(null);
      setDeleteConfirmStep(1);
      const isDesktop = Boolean(window.vortexNative?.deleteModFromDisk && target.fileName);
      showNotice(
        isDesktop
          ? isEn
            ? `“${target.name}” removed from list (files kept on PC).`
            : `« ${target.name} » retiré de la liste (fichiers conservés sur le PC).`
          : isEn
            ? `“${target.name}” removed from the list.`
            : `« ${target.name} » supprimé de la liste.`,
      );
      return;
    }

    setDeletingMod(true);
    try {
      const res = await window.vortexNative.deleteModFromDisk({
        gameId: selectedGame.id,
        nexusDomain: selectedGame.nexusDomain,
        modName: target.name,
        fileName: target.fileName,
        nexusModId: target.nexusModId,
        modInternalId: target.modInternalId,
        source: target.source,
        sourceFolder: target.sourceFolder,
        stagingPath: folderByGame[selectedGame.id],
        externalFolders: externalFoldersByGame[selectedGame.id] || [],
      });

      if (!res.ok) {
        showNotice(
          res.error ||
            (isEn
              ? `Could not delete “${target.name}”. Close the game or Vortex if the files are in use.`
              : `Impossible de supprimer « ${target.name} ». Fermez le jeu ou Vortex si le fichier est utilisé.`),
        );
        return;
      }

      setModsByGame((prev) => ({
        ...prev,
        [selectedGame.id]: (prev[selectedGame.id] || []).filter((m) => m.id !== target.id),
      }));
      setPendingDeleteMod(null);
      setDeleteConfirmStep(1);

      if (res.alreadyGone) {
        showNotice(
          isEn
            ? `“${target.name}” removed (already absent from disk).`
            : `« ${target.name} » retiré (déjà absent du disque).`,
        );
      } else {
        const deployedSuffix =
          res.deployedRemovedCount > 0
            ? isEn
              ? ` (+${res.deployedRemovedCount} deployed file(s) cleaned)`
              : ` (+${res.deployedRemovedCount} fichier(s) déployé(s) nettoyé(s))`
            : '';
        showNotice(
          res.usedTrash
            ? isEn
              ? `“${target.name}” deleted and sent to the Recycle Bin${deployedSuffix}.`
              : `« ${target.name} » supprimé et envoyé dans la Corbeille Windows${deployedSuffix}.`
            : isEn
              ? `“${target.name}” permanently deleted from disk${deployedSuffix}.`
              : `« ${target.name} » supprimé du disque${deployedSuffix}.`,
        );
      }
    } finally {
      setDeletingMod(false);
    }
  };

  const handleDismissDuplicate = (groupId: string) => {
    setDismissedDuplicatesByGame((prev) => {
      const current = prev[selectedGame.id] || [];
      if (current.includes(groupId)) return prev;
      return { ...prev, [selectedGame.id]: [...current, groupId] };
    });
  };

  const handleRestoreDuplicate = (groupId: string) => {
    setDismissedDuplicatesByGame((prev) => ({
      ...prev,
      [selectedGame.id]: (prev[selectedGame.id] || []).filter((id) => id !== groupId),
    }));
  };

  // Friend management handlers
  const handleAddFriendByPeerId = (rawPeerId: string, rawNickname: string) => {
    const isEn = prefsRef.current.language === 'en';
    const cleanedId = rawPeerId.trim().toUpperCase();
    if (!PEER_ID_REGEX.test(cleanedId)) {
      return {
        ok: false,
        message: isEn
          ? 'Invalid format. Use a Peer ID formatted as VTX-XXXX-XXXX-XXXX.'
          : 'Format invalide. Utilisez un Peer ID au format VTX-XXXX-XXXX-XXXX.',
      };
    }
    if (cleanedId === peerId) {
      return {
        ok: false,
        message: isEn
          ? 'You cannot add your own Peer ID.'
          : 'Vous ne pouvez pas ajouter votre propre Peer ID.',
      };
    }
    if (friends.some((f) => f.peerId === cleanedId)) {
      return {
        ok: false,
        message: isEn
          ? 'This Peer ID is already in your private list.'
          : 'Ce Peer ID est déjà dans votre liste privée.',
      };
    }

    const nickname = rawNickname.trim() || `${isEn ? 'Friend' : 'Amie'} (${cleanedId.slice(-4)})`;
    const newFriend: FriendPeer = {
      peerId: cleanedId,
      nickname,
      status: 'pending-outgoing',
      online: false,
      transport: 'offline',
      addedAt: Date.now(),
      unreadCount: 0,
    };

    setFriends((prev) => [newFriend, ...prev]);
    p2pRef.current?.sendFriendInvite(cleanedId);
    return {
      ok: true,
      message: isEn
        ? `Private invite sent to ${nickname}. They will appear online once accepted.`
        : `Invitation privée envoyée à ${nickname}. Elle apparaîtra en ligne dès qu’elle acceptera.`,
    };
  };

  const handleAcceptInvite = (invite: IncomingInvite) => {
    setIncomingInvites((prev) => prev.filter((i) => i.fromPeerId !== invite.fromPeerId));
    setFriends((prev) => {
      if (prev.some((f) => f.peerId === invite.fromPeerId)) {
        return prev.map((f) =>
          f.peerId === invite.fromPeerId
            ? {
                ...f,
                status: 'accepted',
                online: true,
                transport: 'relay',
                nickname: syncFriendNickname(f, invite.fromDisplayName),
                remoteDisplayName: invite.fromDisplayName,
              }
            : f,
        );
      }
      return [
        {
          peerId: invite.fromPeerId,
          nickname: invite.fromDisplayName,
          remoteDisplayName: invite.fromDisplayName,
          status: 'accepted',
          online: true,
          transport: 'relay',
          addedAt: Date.now(),
          unreadCount: 0,
        },
        ...prev,
      ];
    });
    setSelectedFriendId((curr) => curr || invite.fromPeerId);
    p2pRef.current?.acceptFriendInvite(invite.fromPeerId);
  };

  const handleDeclineInvite = (invite: IncomingInvite) => {
    setIncomingInvites((prev) => prev.filter((i) => i.fromPeerId !== invite.fromPeerId));
    p2pRef.current?.declineFriendInvite(invite.fromPeerId);
  };

  const handleRemoveFriend = (targetPeerId: string) => {
    setFriends((prev) => prev.filter((f) => f.peerId !== targetPeerId));
    p2pRef.current?.removeFriend(targetPeerId);
    if (selectedFriendId === targetPeerId) {
      setSelectedFriendId('');
    }
  };

  const handleRegeneratePeerId = () => {
    const fresh = generatePeerId();
    setPeerId(fresh);
    showNotice(
      prefsRef.current.language === 'en'
        ? 'New private Peer ID generated. Share it privately with your friends.'
        : 'Nouveau Peer ID privé généré. Partagez-le IRL à vos amis.',
    );
  };

  // Mutual Comparison Handshake handlers (always rescan real Vortex folder first on PC!)
  const handleStartComparison = async (friendPeerId: string) => {
    const friend = friends.find((f) => f.peerId === friendPeerId);
    if (!friend || !friend.online) {
      showNotice(
        prefsRef.current.language === 'en'
          ? 'Your friend must be online to start a P2P comparison.'
          : 'Votre amie doit être en ligne pour lancer une comparaison P2P.',
      );
      return;
    }

    const freshLocalMods = window.vortexNative
      ? await rescanGameFromVortex(selectedGame, true)
      : currentGameMods;

    const filteredLocal = filterModsByParticularity(
      freshLocalMods,
      particularityFilter,
      includeDisabled,
    );
    const requestId = crypto.randomUUID();
    const request: ComparisonSessionRequest = {
      requestId,
      fromPeerId: peerId,
      fromDisplayName: displayName,
      gameId: selectedGame.id,
      gameName: selectedGame.name,
      filter: particularityFilter,
      includeDisabled,
      modCount: filteredLocal.length,
      mods: filteredLocal,
      createdAt: Date.now(),
    };

    setOutgoingCompare({
      requestId,
      friendPeerId,
      friendName: friend.nickname,
      gameId: selectedGame.id,
      gameName: selectedGame.name,
      filter: particularityFilter,
      localModsSnapshot: filteredLocal,
      sentAt: Date.now(),
    });
    setActiveTab('compare');

    p2pRef.current?.sendPacket(friendPeerId, {
      kind: 'compare:request',
      request,
    });
  };

  const handleAcceptIncomingComparison = async (req: ComparisonSessionRequest) => {
    const game =
      games.find((g) => g.id === req.gameId) ||
      resolveVortexGameProfile(req.gameId, req.gameName);
    setGames((prev) => (prev.some((g) => g.id === game.id) ? prev : [game, ...prev]));
    setSelectedGameId(game.id);

    const localForGame = window.vortexNative
      ? await rescanGameFromVortex(game, true)
      : modsByGame[game.id] || [];
    const filteredLocal = filterModsByParticularity(
      localForGame,
      req.filter,
      req.includeDisabled,
    );

    p2pRef.current?.sendPacket(req.fromPeerId, {
      kind: 'compare:accept',
      requestId: req.requestId,
      gameId: game.id,
      responderName: displayName,
      filter: req.filter,
      mods: filteredLocal,
    });

    const diff = compareModLists({
      sessionId: req.requestId,
      friendPeerId: req.fromPeerId,
      friendName: req.fromDisplayName,
      game,
      filter: req.filter,
      localMods: filteredLocal,
      remoteMods: req.mods,
      lang: prefsRef.current.language,
    });

    setIncomingCompareRequests((prev) => prev.filter((r) => r.requestId !== req.requestId));
    setComparisonResult(diff);
    setActiveTab('compare');
  };

  const handleDeclineIncomingComparison = (req: ComparisonSessionRequest) => {
    setIncomingCompareRequests((prev) => prev.filter((r) => r.requestId !== req.requestId));
    p2pRef.current?.sendPacket(req.fromPeerId, {
      kind: 'compare:decline',
      requestId: req.requestId,
    });
  };

  // Instant comparison refresh: rescans BOTH PCs' real Vortex folders without re-asking consent
  const handleRefreshComparison = useCallback(async () => {
    const current = comparisonResultRef.current;
    if (!current || refreshingComparison) return;
    const isEn = prefsRef.current.language === 'en';
    const friend = friendsRef.current.find((f) => f.peerId === current.friendPeerId);
    if (!friend || !friend.online) {
      showNotice(
        isEn
          ? `${current.friendName} must be online to refresh the comparison.`
          : `${current.friendName} doit être en ligne pour actualiser la comparaison.`,
      );
      return;
    }

    setRefreshingComparison(true);
    try {
      const game =
        gamesRef.current.find((g) => g.id === current.gameId) ||
        resolveVortexGameProfile(current.gameId, current.gameName);
      const freshLocal = window.vortexNative
        ? await rescanGameFromVortex(game, true)
        : modsByGameRef.current[game.id] || [];
      const filteredLocal = filterModsByParticularity(
        freshLocal,
        current.filterUsed,
        includeDisabledRef.current,
      );

      const requestId = crypto.randomUUID();
      if (pendingCompareRefreshRef.current?.timer) {
        clearTimeout(pendingCompareRefreshRef.current.timer);
      }

      const timer = setTimeout(() => {
        if (pendingCompareRefreshRef.current?.requestId === requestId) {
          pendingCompareRefreshRef.current = null;
          setRefreshingComparison(false);
          showNotice(
            prefsRef.current.language === 'en'
              ? `No response from ${current.friendName} — make sure they updated VortexLink.`
              : `Aucune réponse de ${current.friendName} — vérifiez qu’elle utilise la dernière version de VortexLink.`,
          );
        }
      }, 15000);

      pendingCompareRefreshRef.current = {
        requestId,
        friendPeerId: current.friendPeerId,
        friendName: current.friendName,
        game,
        filter: current.filterUsed,
        localModsSnapshot: filteredLocal,
        timer,
      };

      p2pRef.current?.sendPacket(current.friendPeerId, {
        kind: 'compare:refresh-request',
        sessionId: requestId,
        gameId: game.id,
        filter: current.filterUsed,
        includeDisabled: includeDisabledRef.current,
        requesterName: displayNameRef.current,
        mods: filteredLocal,
      });
    } catch {
      setRefreshingComparison(false);
    }
  }, [refreshingComparison, rescanGameFromVortex, showNotice]);

  // Rapid Sync Pack creation
  const handleGenerateSyncPack = async (params: {
    directionLabel: string;
    mods: SyncPackModItem[];
  }) => {
    if (!comparisonResult || params.mods.length === 0) return;
    setGeneratingPack(true);
    setSyncPackError(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/sync-packs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          createdBy: displayName,
          gameId: comparisonResult.gameId,
          gameName: comparisonResult.gameName,
          nexusDomain: comparisonResult.nexusDomain,
          directionLabel: params.directionLabel,
          mods: params.mods,
        }),
      });

      if (!res.ok) {
        throw new Error('Erreur serveur');
      }
      const created = (await res.json()) as { token: string; createdAt: number };
      const fullPack: SyncPackData = {
        token: created.token,
        createdAt: created.createdAt,
        createdBy: displayName,
        gameId: comparisonResult.gameId,
        gameName: comparisonResult.gameName,
        nexusDomain: comparisonResult.nexusDomain,
        directionLabel: params.directionLabel,
        mods: params.mods,
      };
      setActiveSyncPack(fullPack);
    } catch {
      showNotice('Impossible de générer le lien de synchronisation pour le moment.');
    } finally {
      setGeneratingPack(false);
    }
  };

  // Direct P2P Mod Download from friend's PC -> local Vortex Downloads folder
  const handlePullSingleModFromFriend = useCallback(
    (params: {
      friendPeerId: string;
      friendName: string;
      gameId: string;
      nexusDomain: string;
      mod: VortexMod;
      modKey: string;
      coopItemId?: string;
      archiveName?: string;
    }): Promise<boolean> => {
      const friend = friendsRef.current.find((f) => f.peerId === params.friendPeerId);
      const isEn = prefsRef.current.language === 'en';
      if (!friend?.online || !p2pRef.current) {
        showNotice(
          isEn
            ? `${params.friendName} must be online to transfer this mod via P2P.`
            : `${params.friendName} doit être en ligne pour transférer ce mod en P2P.`,
        );
        return Promise.resolve(false);
      }

      const transferId = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      const useNative = Boolean(
        window.vortexNative?.receiveModBegin &&
          window.vortexNative?.receiveModChunk &&
          window.vortexNative?.receiveModFinish,
      );

      return new Promise<boolean>((resolve) => {
        const entry = {
          transferId,
          modKey: params.modKey,
          peerId: params.friendPeerId,
          peerName: params.friendName,
          gameId: params.gameId,
          nexusDomain: params.nexusDomain,
          modName: params.mod.name,
          archiveName: params.archiveName || params.mod.fileName || `${params.mod.name}.zip`,
          coopItemId: params.coopItemId,
          totalChunks: 1,
          totalBytes: params.mod.fileSizeBytes || 0,
          downloadedAt: params.mod.downloadedAt,
          receivedChunks: 0,
          bytesReceived: 0,
          useNative,
          browserChunks: [] as Uint8Array[],
          writeChain: Promise.resolve(),
          doneResolve: resolve,
          timeoutTimer: undefined as ReturnType<typeof setTimeout> | undefined,
          cancelled: false,
        };

        entry.timeoutTimer = setTimeout(() => {
          if (entry.cancelled) return;
          entry.cancelled = true;
          activeDownloadsRef.current.delete(transferId);
          if (entry.useNative) void window.vortexNative?.receiveModAbort?.(transferId);
          p2pRef.current?.sendPacket(params.friendPeerId, {
            kind: 'mod-transfer:cancel',
            transferId,
            reason: isEn ? 'Initial timeout' : 'Délai initial dépassé',
          });
          upsertTransfer(transferId, (prev) => ({
            ...(prev as ModTransferProgress),
            status: 'error',
            error: isEn
              ? 'No response from your friend’s PC. Make sure they have VortexLink open in Vortex and are online.'
              : "Aucune réponse du PC de votre amie. Vérifiez qu'elle a bien VortexLink ouvert dans Vortex et qu'elle est en ligne.",
            updatedAt: Date.now(),
          }));
          resolve(false);
        }, 90000);

        activeDownloadsRef.current.set(transferId, entry);

        upsertTransfer(transferId, () => ({
          transferId,
          modKey: params.modKey,
          direction: 'download',
          peerId: params.friendPeerId,
          peerName: params.friendName,
          gameId: params.gameId,
          modName: params.mod.name,
          status: 'requesting',
          receivedChunks: 0,
          totalChunks: 1,
          bytesTransferred: 0,
          totalBytes: params.mod.fileSizeBytes || 0,
          updatedAt: Date.now(),
        }));

        // Proactively warm up direct PC-to-PC WebRTC tunnel right as we request the mod
        void p2pRef.current?.ensureDirectP2P(params.friendPeerId, 9000);

        p2pRef.current?.sendPacket(params.friendPeerId, {
          kind: 'mod-transfer:request',
          transferId,
          gameId: params.gameId,
          nexusDomain: params.nexusDomain,
          modName: params.mod.name,
          fileName: params.mod.fileName,
          archiveName: params.archiveName,
          nexusModId: params.mod.nexusModId,
          version: params.mod.version,
          coopItemId: params.coopItemId,
        });
      });
    },
    [showNotice, upsertTransfer],
  );

  const handleCancelModTransfer = useCallback(
    (transferId: string) => {
      const dl = activeDownloadsRef.current.get(transferId);
      if (dl) {
        dl.cancelled = true;
        if (dl.timeoutTimer) clearTimeout(dl.timeoutTimer);
        activeDownloadsRef.current.delete(transferId);
        if (dl.useNative) void window.vortexNative?.receiveModAbort?.(transferId);
        p2pRef.current?.sendPacket(dl.peerId, {
          kind: 'mod-transfer:cancel',
          transferId,
          reason: 'Annulé par le destinataire.',
        });
        upsertTransfer(transferId, (prev) => ({
          ...(prev as ModTransferProgress),
          status: 'cancelled',
          updatedAt: Date.now(),
        }));
        dl.doneResolve?.(false);
      }
      const up = activeUploadsRef.current.get(transferId);
      if (up) {
        up.cancelled = true;
        up.wakeAck?.();
      }
    },
    [upsertTransfer],
  );

  const handlePullBatchFromFriend = useCallback(
    async (params: {
      friendPeerId: string;
      friendName: string;
      gameId: string;
      nexusDomain: string;
      items: Array<{ mod: VortexMod; modKey: string }>;
    }) => {
      if (params.items.length === 0) return;
      batchCancelledRef.current = false;
      let completed = 0;
      let failed = 0;

      setP2pBatchState({
        active: true,
        total: params.items.length,
        completed: 0,
        failed: 0,
        currentModName: params.items[0].mod.name,
      });

      for (const item of params.items) {
        if (batchCancelledRef.current) break;
        setP2pBatchState({
          active: true,
          total: params.items.length,
          completed,
          failed,
          currentModName: item.mod.name,
        });
        const ok = await handlePullSingleModFromFriend({
          friendPeerId: params.friendPeerId,
          friendName: params.friendName,
          gameId: params.gameId,
          nexusDomain: params.nexusDomain,
          mod: item.mod,
          modKey: item.modKey,
        });
        if (ok) completed += 1;
        else failed += 1;
      }

      setP2pBatchState({
        active: false,
        total: params.items.length,
        completed,
        failed,
        currentModName: '',
      });

      if (completed > 0) {
        showNotice(
          `${completed} mod(s) téléchargé(s) depuis ${params.friendName} directement dans votre dossier Vortex Downloads !`,
        );
      } else if (!batchCancelledRef.current) {
        showNotice(`Aucun mod n'a pu être transféré depuis ${params.friendName}.`);
      }
    },
    [handlePullSingleModFromFriend, showNotice],
  );

  const handleCancelBatchPull = useCallback(() => {
    batchCancelledRef.current = true;
    for (const id of Array.from(activeDownloadsRef.current.keys())) {
      handleCancelModTransfer(id);
    }
    setP2pBatchState(null);
  }, [handleCancelModTransfer]);

  // Chat handlers (with replies, images, smart links & co-op cards)
  const handleSendChatMessage = useCallback(
    (
      targetPeerId: string,
      text: string,
      options?: {
        replyTo?: ChatReplyRef;
        attachment?: ChatAttachment;
      },
    ) => {
      const messageId = crypto.randomUUID();
      const timestamp = Date.now();
      const rawTransport = p2pRef.current?.sendPacket(targetPeerId, {
        kind: 'chat:message',
        messageId,
        text,
        timestamp,
        senderName: displayNameRef.current,
        replyTo: options?.replyTo,
        attachment: options?.attachment,
      });
      const transport: 'webrtc' | 'relay' = rawTransport === 'webrtc' ? 'webrtc' : 'relay';

      const localMsg: ChatMessage = {
        id: messageId,
        peerId: targetPeerId,
        senderPeerId: peerIdRef.current,
        senderName: displayNameRef.current,
        text,
        timestamp,
        transport,
        replyTo: options?.replyTo,
        attachment: options?.attachment,
      };

      setMessages((prev) => [...prev, localMsg]);
    },
    [],
  );

  const handleTypingChange = (targetPeerId: string, isTyping: boolean) => {
    p2pRef.current?.sendPacket(targetPeerId, {
      kind: 'chat:typing',
      isTyping,
    });
  };

  const handleSharePackInChat = (pack: SyncPackData) => {
    const targetPeerId =
      comparisonResult?.friendPeerId ||
      selectedFriendId ||
      friends.find((f) => f.status === 'accepted')?.peerId;
    if (!targetPeerId) return;
    handleSendChatMessage(
      targetPeerId,
      prefsRef.current.language === 'en'
        ? `Quick sync pack for ${pack.gameName} (${pack.mods.length} mods).`
        : `Voici le lien de téléchargement rapide pour ${pack.gameName} (${pack.mods.length} mods).`,
      {
        attachment: {
          kind: 'sync-pack',
          token: pack.token,
          gameName: pack.gameName,
          directionLabel: pack.directionLabel,
          modCount: pack.mods.length,
        },
      },
    );
    setSelectedFriendId(targetPeerId);
    setChatOpen(true);
  };

  // =========================================================================
  // DOWNLOAD TOGETHER ("Télécharger ensemble") ENGINE
  // =========================================================================
  const handlePullCoopItem = useCallback(
    async (item: CoopDownloadItem) => {
      if (!item.archiveName) return;
      setCoopItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, localStatus: 'downloading', error: undefined } : it)),
      );
      p2pRef.current?.sendPacket(item.originPeerId, {
        kind: 'coop-dl:status',
        itemId: item.id,
        status: 'sending',
      });

      const synthMod: VortexMod = {
        id: item.id,
        name: item.modName,
        normalizedName: item.modName.toLowerCase(),
        version: item.version || '',
        author: item.originName,
        category: 'other',
        syncScope: 'coop-required',
        fileName: item.archiveName || item.modName,
        fileSizeBytes: item.sizeBytes,
        downloadedAt: item.createdAt,
        enabled: true,
        installedAt: new Date(item.createdAt).toISOString(),
        source: 'vortex-scan',
      };

      const ok = await handlePullSingleModFromFriend({
        friendPeerId: item.originPeerId,
        friendName: item.originName,
        gameId: item.gameId,
        nexusDomain: item.nexusDomain,
        mod: synthMod,
        modKey: `coop:${item.id}`,
        coopItemId: item.id,
        archiveName: item.archiveName,
      });

      setCoopItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                localStatus: ok ? 'saved' : 'error',
                error: ok
                  ? undefined
                  : prefsRef.current.language === 'en'
                    ? 'Transfer failed'
                    : 'Échec du transfert',
              }
            : it,
        ),
      );

      p2pRef.current?.sendPacket(item.originPeerId, {
        kind: 'coop-dl:status',
        itemId: item.id,
        status: ok ? 'received' : 'error',
      });

      if (ok) {
        const msg =
          prefsRef.current.language === 'en'
            ? `"${item.modName}" received in your Vortex Downloads!`
            : `« ${item.modName} » reçu dans votre dossier Vortex Downloads !`;
        showNotice(msg);
        notifyUser(
          prefsRef.current.language === 'en' ? 'Mod ready in Vortex' : 'Mod prêt dans Vortex',
          msg,
        );
      }
    },
    [handlePullSingleModFromFriend, notifyUser, showNotice],
  );

  pullCoopItemRef.current = handlePullCoopItem;

  const shareLocalArchiveWithFriend = useCallback(
    (
      friendPeerId: string,
      file: { fileName: string; filePath: string; sizeBytes: number; mtimeMs?: number },
      autoPull = true,
    ) => {
      const friend = friendsRef.current.find((f) => f.peerId === friendPeerId);
      const isEn = prefsRef.current.language === 'en';
      if (!friend || !friend.online) {
        showNotice(
          isEn
            ? 'Your friend must be online to share a mod directly.'
            : 'Votre amie doit être en ligne pour partager un mod directement.',
        );
        return;
      }

      const parsed = parseVortexFolderName(file.fileName);
      const game = selectedGameRef.current;
      const item: CoopDownloadItem = {
        id: crypto.randomUUID(),
        gameId: game.id,
        gameName: game.name,
        nexusDomain: game.nexusDomain,
        modName: parsed.cleanName || file.fileName,
        version: parsed.version || undefined,
        archiveName: file.fileName,
        localFilePath: file.filePath,
        sizeBytes: file.sizeBytes,
        originPeerId: peerIdRef.current,
        originName: displayNameRef.current,
        targetPeerId: friendPeerId,
        targetName: friend.nickname,
        createdAt: file.mtimeMs || Date.now(),
        localStatus: 'saved',
        remoteStatus: 'waiting',
      };

      coopLocalFilesRef.current.set(item.id, file.filePath);
      setCoopItems((prev) => [item, ...prev].slice(0, 60));

      p2pRef.current?.sendPacket(friendPeerId, {
        kind: 'coop-dl:announce',
        senderName: displayNameRef.current,
        item: {
          id: item.id,
          gameId: item.gameId,
          gameName: item.gameName,
          nexusDomain: item.nexusDomain,
          modName: item.modName,
          archiveName: item.archiveName,
          version: item.version,
          sizeBytes: item.sizeBytes,
          hasFile: true,
          autoPull,
          createdAt: item.createdAt,
        },
      });

      handleSendChatMessage(
        friendPeerId,
        isEn
          ? `Shared mod for both of us: ${item.modName}`
          : `Mod partagé pour nous deux : ${item.modName}`,
        {
          attachment: {
            kind: 'coop-download',
            itemId: item.id,
            gameId: game.id,
            gameName: game.name,
            modName: item.modName,
            archiveName: item.archiveName,
            sizeBytes: item.sizeBytes,
          },
        },
      );

      showNotice(
        isEn
          ? `Shared "${item.modName}" with ${friend.nickname}!`
          : `« ${item.modName} » envoyé à ${friend.nickname} !`,
      );
    },
    [handleSendChatMessage, showNotice],
  );

  const handleToggleWatchDownloads = useCallback(
    async (friendPeerId: string) => {
      if (!window.vortexNative?.startWatchVortexDownloads || !window.vortexNative?.stopWatchVortexDownloads) {
        return;
      }
      if (watchingDownloads) {
        await window.vortexNative.stopWatchVortexDownloads();
        setWatchingDownloads(false);
        setWatchedDirPath(null);
        coopWatchFriendIdRef.current = '';
        return;
      }
      const res = await window.vortexNative.startWatchVortexDownloads(
        selectedGame.id,
        selectedGame.nexusDomain,
      );
      if (res.ok) {
        coopWatchFriendIdRef.current = friendPeerId;
        setWatchingDownloads(true);
        setWatchedDirPath(res.downloadsDir || null);
        showNotice(
          prefsRef.current.language === 'en'
            ? 'Live Vortex Downloads watch enabled — new mods will be sent automatically!'
            : 'Surveillance Vortex Downloads activée — tout nouveau mod téléchargé sera envoyé automatiquement !',
        );
      } else if (res.error) {
        showNotice(res.error);
      }
    },
    [selectedGame.id, selectedGame.nexusDomain, showNotice, watchingDownloads],
  );

  // Stop downloads watcher cleanly if game changes or on unmount
  useEffect(() => {
    if (!watchingDownloads) return;
    return () => {
      void window.vortexNative?.stopWatchVortexDownloads?.();
    };
  }, [watchingDownloads, selectedGame.id]);

  // Subscribe to newly detected files in Vortex Downloads folder
  useEffect(() => {
    if (!window.vortexNative?.onNewVortexDownload) return;
    const unsub = window.vortexNative.onNewVortexDownload((ev) => {
      const targetFriendId = coopWatchFriendIdRef.current;
      if (!targetFriendId) return;
      shareLocalArchiveWithFriend(
        targetFriendId,
        {
          fileName: ev.fileName,
          filePath: ev.filePath,
          sizeBytes: ev.sizeBytes,
          mtimeMs: ev.mtimeMs,
        },
        true,
      );
    });
    return () => {
      unsub();
    };
  }, [shareLocalArchiveWithFriend]);

  const handlePickAndShareArchive = useCallback(
    async (friendPeerId: string) => {
      if (!window.vortexNative?.pickLocalModArchive || !window.vortexNative?.copyFileToVortexDownloads) {
        return;
      }
      const picked = await window.vortexNative.pickLocalModArchive();
      if (!picked.ok || !picked.filePath || !picked.fileName) return;

      // Copy into sender's Vortex Downloads too so BOTH PCs have the archive ready in Vortex!
      const copied = await window.vortexNative.copyFileToVortexDownloads({
        filePath: picked.filePath,
        gameId: selectedGame.id,
        nexusDomain: selectedGame.nexusDomain,
      });
      const finalPath = copied.ok && copied.savedPath ? copied.savedPath : picked.filePath;
      shareLocalArchiveWithFriend(
        friendPeerId,
        {
          fileName: copied.fileName || picked.fileName,
          filePath: finalPath,
          sizeBytes: picked.sizeBytes || 0,
        },
        true,
      );
    },
    [selectedGame.id, selectedGame.nexusDomain, shareLocalArchiveWithFriend],
  );

  const handleShareRecentDownload = useCallback(
    async (friendPeerId: string, file: VortexRecentDownload) => {
      shareLocalArchiveWithFriend(
        friendPeerId,
        {
          fileName: file.fileName,
          filePath: file.filePath,
          sizeBytes: file.sizeBytes,
          mtimeMs: file.mtimeMs,
        },
        true,
      );
    },
    [shareLocalArchiveWithFriend],
  );

  const handleShareModLink = useCallback(
    (friendPeerId: string, rawUrl: string, customTitle?: string) => {
      const trimmed = rawUrl.trim();
      const isEn = prefsRef.current.language === 'en';
      const isSafe =
        /^https?:\/\//i.test(trimmed) ||
        /^nxm:\/\/[a-z0-9_-]+\/mods\/\d+(?:\/files\/\d+)?$/i.test(trimmed);
      if (!isSafe) {
        showNotice(
          isEn
            ? 'Please enter a valid https:// or nxm:// link.'
            : 'Entrez un lien valide commençant par https:// ou nxm://.',
        );
        return;
      }

      const detected = detectSpecialLink(trimmed);
      const title = customTitle?.trim() || detected?.title || trimmed;
      const game = selectedGameRef.current;
      const targetFriend = friendsRef.current.find((f) => f.peerId === friendPeerId);

      const item: CoopDownloadItem = {
        id: crypto.randomUUID(),
        gameId: game.id,
        gameName: game.name,
        nexusDomain: detected?.nexusDomain || game.nexusDomain,
        modName: title,
        url: trimmed,
        originPeerId: peerIdRef.current,
        originName: displayNameRef.current,
        targetPeerId: friendPeerId,
        targetName: targetFriend?.nickname || friendPeerId,
        createdAt: Date.now(),
        localStatus: 'saved',
        remoteStatus: 'received',
      };

      setCoopItems((prev) => [item, ...prev].slice(0, 60));

      p2pRef.current?.sendPacket(friendPeerId, {
        kind: 'coop-dl:announce',
        senderName: displayNameRef.current,
        item: {
          id: item.id,
          gameId: item.gameId,
          gameName: item.gameName,
          nexusDomain: item.nexusDomain,
          modName: item.modName,
          url: item.url,
          hasFile: false,
          autoPull: false,
          createdAt: item.createdAt,
        },
      });

      handleSendChatMessage(friendPeerId, trimmed, {
        attachment: detected || {
          kind: 'mod-link',
          url: trimmed,
          site: 'web',
          title,
        },
      });

      showNotice(
        isEn
          ? `Shared link "${title}" in Chat and Download Together.`
          : `Lien « ${title} » partagé dans le tchat et Télécharger ensemble.`,
      );
    },
    [handleSendChatMessage, showNotice],
  );

  // =========================================================================
  // AUTO-UPDATER (WISPBYTE)
  // =========================================================================
  useEffect(() => {
    if (window.vortexNative?.getAppVersion) {
      void window.vortexNative
        .getAppVersion()
        .then((info) => {
          if (info?.version) setAppVersion(info.version);
        })
        .catch(() => {});
    }
  }, []);

  const handleCheckUpdate = useCallback(
    async (silent = false) => {
      setCheckingUpdate(true);
      try {
        const apiUrl = getApiBaseUrl();
        let res: UpdateCheckResult;
        if (window.vortexNative?.checkAppUpdate) {
          res = await window.vortexNative.checkAppUpdate(apiUrl);
        } else {
          const resp = await fetch(`${apiUrl}/api/updates/latest`, { cache: 'no-store' });
          const data = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            latest?: UpdateCheckResult['latest'];
          };
          const latest = data.latest || null;
          const available = Boolean(
            latest?.version && compareSemverStrings(latest.version, APP_VERSION) > 0,
          );
          res = {
            ok: resp.ok,
            currentVersion: APP_VERSION,
            updateAvailable: available,
            latest,
          };
        }
        setUpdateState(res);
        if (res.currentVersion) setAppVersion(res.currentVersion);
        if (!silent) {
          const isEn = prefsRef.current.language === 'en';
          if (!res.ok) {
            showNotice(
              res.error ||
                (isEn
                  ? 'Unable to reach Wispbyte server to check updates.'
                  : 'Impossible de joindre le serveur Wispbyte pour vérifier les mises à jour.'),
            );
          } else if (res.updateAvailable && res.latest) {
            showNotice(
              isEn
                ? `Update v${res.latest.version} is available! Click Install in Settings.`
                : `Mise à jour v${res.latest.version} disponible ! Cliquez sur Installer dans Paramètres.`,
            );
          } else {
            showNotice(
              isEn
                ? `VortexLink v${res.currentVersion} is already up to date.`
                : `VortexLink v${res.currentVersion} est déjà à jour.`,
            );
          }
        }
      } catch {
        if (!silent) {
          showNotice(
            prefsRef.current.language === 'en'
              ? 'Update check failed.'
              : 'Échec de la vérification de mise à jour.',
          );
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showNotice],
  );

  // Quietly check for a new version once shortly after startup
  useEffect(() => {
    const timer = setTimeout(() => {
      void handleCheckUpdate(true);
    }, 3000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to native download & install progress events
  useEffect(() => {
    if (!window.vortexNative?.onUpdateProgress) return;
    const unsub = window.vortexNative.onUpdateProgress((info) => {
      setUpdateProgress(info);
    });
    return () => {
      unsub();
    };
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    if (!window.vortexNative?.downloadAndInstallUpdate) return;
    if (!updateState?.latest) {
      await handleCheckUpdate(false);
      return;
    }
    setInstallingUpdate(true);
    setUpdateProgress({
      phase: 'downloading',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: updateState.latest.sizeBytes || 0,
    });
    try {
      const res = await window.vortexNative.downloadAndInstallUpdate({
        serverUrl: getApiBaseUrl(),
        expectedSha256: updateState.latest.sha256,
        fileName: updateState.latest.fileName,
      });
      if (!res.ok) {
        showNotice(
          res.error ||
            (prefsRef.current.language === 'en'
              ? 'Update installation failed.'
              : 'Échec de l’installation de la mise à jour.'),
        );
        setInstallingUpdate(false);
      } else if (res.extensionUpdated) {
        setUpdateProgress({ phase: 'done', percent: 100 });
        setInstallingUpdate(false);
        setUpdateState((prev) =>
          prev
            ? {
                ...prev,
                currentVersion: prev.latest?.version || prev.currentVersion,
                updateAvailable: false,
              }
            : prev,
        );
        showNotice(
          prefsRef.current.language === 'en'
            ? 'VortexLink extension updated! Restart Vortex to load the new version.'
            : 'Extension VortexLink mise à jour ! Redémarrez Vortex pour charger la nouvelle version.',
        );
      }
    } catch {
      setInstallingUpdate(false);
    }
  }, [handleCheckUpdate, showNotice, updateState?.latest]);

  const handleTriggerUpdateAction = useCallback(() => {
    if (updateState?.updateAvailable) {
      setActiveTab('settings');
      return;
    }
    void handleCheckUpdate(false).then(() => {
      setActiveTab('settings');
    });
  }, [handleCheckUpdate, updateState?.updateAvailable]);

  const pendingCoopCount = useMemo(
    () => coopItems.filter((it) => it.localStatus === 'ready' || it.localStatus === 'downloading').length,
    [coopItems],
  );

  const tabTitle: Record<ActiveTab, string> = {
    mods: t('tabMods'),
    compare: t('tabCompare'),
    'coop-download': t('tabCoopDownload'),
    duplicates: t('tabDuplicates'),
    'game-diagnostic': t('tabGameDiag'),
    friends: t('tabFriends'),
    settings: t('tabSettings'),
  };

  const resolvedStagingPath = useMemo(() => {
    const stored = folderByGame[selectedGame.id];
    if (stored && (stored.includes('\\') || stored.includes('/'))) return stored;
    if (selectedGame.defaultVortexPath && !selectedGame.defaultVortexPath.includes('<Nom>')) {
      return selectedGame.defaultVortexPath;
    }
    return null;
  }, [folderByGame, selectedGame.id, selectedGame.defaultVortexPath]);

  const isEn = prefs.language === 'en';

  return (
    <div className="vl-theme-root h-screen w-screen overflow-hidden bg-[#0B0F17] text-[#E6ECF5] flex">
      {/* Left Desktop Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        peerId={peerId}
        displayName={displayName}
        onUpdateDisplayName={setDisplayName}
        serverConnected={serverConnected}
        onRetryConnection={() => p2pRef.current?.forceReset()}
        modCount={currentGameMods.length}
        duplicateCount={currentDuplicates.length}
        coopQueueCount={pendingCoopCount}
        friends={friends}
        incomingInvites={incomingInvites}
        pendingCompareCount={incomingCompareRequests.length}
        connectedFolderLabel={folderByGame[selectedGame.id] || null}
        onOpenVortexModal={() => {
          setVortexModalTab('folder');
          setVortexModalOpen(true);
        }}
        appVersion={appVersion}
        updateState={updateState}
        checkingUpdate={checkingUpdate}
        onTriggerUpdateAction={handleTriggerUpdateAction}
        showOwnerBuildLink={Boolean(adminToken)}
        onBrandSecretClick={handleBrandSecretClick}
        onOpenOwnerBuildModal={() => setOwnerPackModalOpen(true)}
      />

      {/* Center Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* Top Bar Contract: Breadcrumb on left, max 2 single-line primary actions on right */}
        <header className="h-14 shrink-0 px-6 border-b border-slate-800/80 bg-[#0E1420]/90 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap truncate">
              {selectedGame.name}
            </span>
            <span className="text-slate-600" aria-hidden="true">/</span>
            <h1 className="font-display font-bold text-slate-100 whitespace-nowrap truncate">
              {tabTitle[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setVortexModalTab('folder');
                setVortexModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0"
            >
              <FolderSync className="w-3.5 h-3.5" />
              {t('connectVortex')}
            </button>
            <button
              type="button"
              onClick={() => {
                setChatOpen((v) => !v);
                if (!chatOpen && selectedFriendId) {
                  handleSelectFriend(selectedFriendId);
                }
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                chatOpen
                  ? 'bg-[#1B2436] border-amber-500/40 text-amber-300'
                  : 'bg-[#111827] border-slate-800 text-slate-200 hover:bg-[#161F30]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              {t('chat')}
              {totalUnreadMessages > 0 && (
                <span className="font-mono text-amber-400 font-semibold tabular-nums">
                  ({totalUnreadMessages})
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="max-w-[1160px] mx-auto space-y-5">
            {/* Inline Notification Banner */}
            {notice && (
              <div className="px-4 py-3 rounded-lg bg-[#161F30] border border-slate-700/80 text-xs text-slate-200 flex items-center justify-between gap-4">
                <span>{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="text-slate-400 hover:text-slate-100"
                  aria-label={t('close')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Active Outgoing P2P Mod Upload Banner */}
            {Object.values(modTransfers)
              .filter(
                (tr) =>
                  tr.direction === 'upload' &&
                  (tr.status === 'packaging' || tr.status === 'transferring'),
              )
              .slice(0, 1)
              .map((tr) => {
                const pct =
                  tr.totalChunks > 0
                    ? Math.min(100, Math.round((tr.receivedChunks / tr.totalChunks) * 100))
                    : 0;
                return (
                  <div
                    key={tr.transferId}
                    className="px-4 py-3 rounded-lg bg-[#161F30] border border-sky-500/40 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
                      <span className="truncate">
                        {isEn ? 'Sending via P2P to' : 'Envoi P2P vers'}{' '}
                        <strong>{tr.peerName}</strong>: <strong>{tr.modName}</strong>{' '}
                        <span className="font-mono text-sky-300">
                          {tr.status === 'packaging'
                            ? isEn
                              ? '(preparing archive...)'
                              : '(préparation archive...)'
                            : `${pct}%`}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCancelModTransfer(tr.transferId)}
                      className="px-2.5 py-1 rounded bg-[#0B0F17] border border-slate-700 text-[11px] text-slate-300 hover:text-white"
                    >
                      {isEn ? 'Cancel' : 'Annuler'}
                    </button>
                  </div>
                );
              })}

            {/* Incoming Comparison Banner when browsing another tab */}
            {activeTab !== 'compare' && incomingCompareRequests.length > 0 && (
              <div className="px-5 py-3.5 rounded-xl bg-[#161F30] border border-amber-500/40 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 text-xs text-slate-200">
                  <GitCompareArrows className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong>{incomingCompareRequests[0].fromDisplayName}</strong>{' '}
                    {t('compareRequestFrom')}{' '}
                    <strong>{incomingCompareRequests[0].gameName}</strong>.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeclineIncomingComparison(incomingCompareRequests[0])}
                    className="px-3 py-1.5 rounded-md bg-[#0B0F17] border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    {t('decline')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAcceptIncomingComparison(incomingCompareRequests[0])}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {t('acceptAndCompare')}
                  </button>
                </div>
              </div>
            )}

            {/* Incoming Friend Invite Banner when browsing another tab */}
            {activeTab !== 'friends' && incomingInvites.length > 0 && (
              <div className="px-5 py-3.5 rounded-xl bg-[#161F30] border border-amber-500/40 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 text-xs text-slate-200">
                  <UserPlus className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {t('privateInviteFrom')} <strong>{incomingInvites[0].fromDisplayName}</strong> (
                    <span className="font-mono text-slate-400">
                      {incomingInvites[0].fromPeerId}
                    </span>
                    ).
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeclineInvite(incomingInvites[0])}
                    className="px-3 py-1.5 rounded-md bg-[#0B0F17] border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    {t('decline')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAcceptInvite(incomingInvites[0])}
                    className="px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
                  >
                    {t('accept')}
                  </button>
                </div>
              </div>
            )}

            {/* Active Workspace View */}
            {activeTab === 'mods' && (
              <ModsLibraryView
                games={games}
                detectedModCounts={detectedModCounts}
                vortexGamesDetected={vortexGamesDetected}
                onRefreshVortexGames={
                  typeof window !== 'undefined' && window.vortexNative?.discoverVortexGames
                    ? () => void discoverLocalVortexGames()
                    : undefined
                }
                onAddCustomGame={handleAddCustomGame}
                selectedGame={selectedGame}
                onSelectGame={setSelectedGameId}
                mods={currentGameMods}
                duplicates={currentDuplicates}
                particularityFilter={particularityFilter}
                onChangeFilter={setParticularityFilter}
                includeDisabled={includeDisabled}
                onToggleIncludeDisabled={() => setIncludeDisabled((v) => !v)}
                friends={friends}
                selectedFriendId={selectedFriendId}
                onSelectFriend={handleSelectFriend}
                onStartComparison={handleStartComparison}
                onOpenVortexModal={() => {
                  setVortexModalTab('folder');
                  setVortexModalOpen(true);
                }}
                onOpenExternalModal={() => {
                  setVortexModalTab('external');
                  setVortexModalOpen(true);
                }}
                externalFolders={externalFoldersByGame[selectedGame.id] || []}
                onRemoveExternalFolder={(folderPath) =>
                  handleRemoveExternalFolder(selectedGame.id, folderPath)
                }
                onJumpToGuard={() => {
                  setDiagInitialMode('guard');
                  setActiveTab('game-diagnostic');
                }}
                onToggleModEnabled={handleToggleModEnabled}
                onToggleModScope={handleToggleModScope}
                onDeleteMod={handleDeleteMod}
                onJumpToDuplicates={() => setActiveTab('duplicates')}
                onJumpToFriends={() => setActiveTab('friends')}
              />
            )}

            {activeTab === 'compare' && (
              <ComparisonView
                selectedGame={selectedGame}
                particularityFilter={particularityFilter}
                onChangeFilter={setParticularityFilter}
                friends={friends}
                selectedFriendId={selectedFriendId}
                onSelectFriend={handleSelectFriend}
                localModCount={currentGameMods.length}
                outgoingRequest={outgoingCompare}
                incomingRequests={incomingCompareRequests}
                result={comparisonResult}
                onStartComparison={(id) => void handleStartComparison(id)}
                onCancelOutgoing={() => setOutgoingCompare(null)}
                onAcceptIncoming={(req) => void handleAcceptIncomingComparison(req)}
                onDeclineIncoming={handleDeclineIncomingComparison}
                onGenerateSyncPack={handleGenerateSyncPack}
                generatingPack={generatingPack}
                modTransfers={modTransfers}
                p2pBatchState={p2pBatchState}
                onPullModFromFriend={handlePullSingleModFromFriend}
                onPullBatchFromFriend={handlePullBatchFromFriend}
                onCancelTransfer={handleCancelModTransfer}
                onCancelBatch={handleCancelBatchPull}
                onRefreshLocalVortex={
                  typeof window !== 'undefined' && window.vortexNative
                    ? () => void rescanGameFromVortex(selectedGame, false)
                    : undefined
                }
                refreshingVortex={refreshingVortex}
                onRefreshComparison={() => void handleRefreshComparison()}
                refreshingComparison={refreshingComparison}
              />
            )}

            {activeTab === 'coop-download' && (
              <CoopDownloadView
                selectedGame={selectedGame}
                friends={friends}
                selectedFriendId={selectedFriendId}
                onSelectFriend={handleSelectFriend}
                selfPeerId={peerId}
                items={coopItems}
                modTransfers={modTransfers}
                watchingDownloads={watchingDownloads}
                watchedDirPath={watchedDirPath}
                onToggleWatchDownloads={handleToggleWatchDownloads}
                onPickAndShareArchive={handlePickAndShareArchive}
                onShareRecentDownload={handleShareRecentDownload}
                onShareModLink={handleShareModLink}
                onPullCoopItem={handlePullCoopItem}
              />
            )}

            {activeTab === 'duplicates' && (
              <DuplicatesView
                game={selectedGame}
                duplicates={currentDuplicates}
                dismissedDuplicates={dismissedCurrentDuplicates}
                onDismissDuplicate={handleDismissDuplicate}
                onRestoreDuplicate={handleRestoreDuplicate}
                onToggleModEnabled={handleToggleModEnabled}
                onDeleteMod={handleDeleteMod}
              />
            )}

            {activeTab === 'game-diagnostic' && (
              <GameDiagnosticView
                game={selectedGame}
                stagingPath={resolvedStagingPath}
                mods={currentGameMods}
                externalFolders={externalFoldersByGame[selectedGame.id] || []}
                initialMode={diagInitialMode}
                onLinkExternalFolder={(folderPath) =>
                  handleLinkExternalFolder(selectedGame.id, folderPath)
                }
                onModsChanged={() => void rescanGameFromVortex(selectedGame, true)}
              />
            )}

            {activeTab === 'friends' && (
              <FriendsView
                selfPeerId={peerId}
                onRegeneratePeerId={handleRegeneratePeerId}
                friends={friends}
                incomingInvites={incomingInvites}
                onAddFriendByPeerId={handleAddFriendByPeerId}
                onAcceptInvite={handleAcceptInvite}
                onDeclineInvite={handleDeclineInvite}
                onRemoveFriend={handleRemoveFriend}
                onOpenChatWith={(id) => {
                  handleSelectFriend(id);
                  setChatOpen(true);
                }}
                onCompareWith={(id) => {
                  handleSelectFriend(id);
                  void handleStartComparison(id);
                }}
                serverConnected={serverConnected}
                diagnosticSnapshot={p2pDiagnosticSnapshot}
                diagnosticLogs={p2pDiagnosticLogs}
                onResetP2PSocket={() => {
                  p2pRef.current?.forceReset();
                  showNotice(
                    isEn
                      ? 'P2P socket reset — reconnecting...'
                      : 'Socket P2P réinitialisé — nouvelle connexion en cours.',
                  );
                }}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                displayName={displayName}
                activeGameName={selectedGame.name}
                modCount={currentGameMods.length}
                serverConnected={serverConnected}
                onNotify={showNotice}
                appVersion={appVersion}
                updateState={updateState}
                checkingUpdate={checkingUpdate}
                installingUpdate={installingUpdate}
                updateProgress={updateProgress}
                onCheckUpdate={() => handleCheckUpdate(false)}
                onInstallUpdate={handleInstallUpdate}
              />
            )}
          </div>
        </main>
      </div>

      {/* Right Docked P2P Chat Panel */}
      <ChatPanel
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        friends={friends}
        selectedFriendId={selectedFriendId}
        onSelectFriend={handleSelectFriend}
        selfPeerId={peerId}
        messages={messages}
        typingPeers={typingPeers}
        onSendMessage={handleSendChatMessage}
        onTypingChange={handleTypingChange}
        onOpenSyncToken={(token) => void fetchSyncPackByToken(token)}
        onJumpToFriends={() => setActiveTab('friends')}
        onJumpToCoopDownload={() => setActiveTab('coop-download')}
        onAddLinkToCoopDownload={(targetId, url, title) =>
          handleShareModLink(targetId, url, title)
        }
      />

      {/* Modals */}
      <VortexConnectModal
        open={vortexModalOpen}
        game={selectedGame}
        initialTab={vortexModalTab}
        linkedExternalFolders={externalFoldersByGame[selectedGame.id] || []}
        onClose={() => setVortexModalOpen(false)}
        onImportMods={handleImportMods}
        onLinkExternalFolder={(folderPath) =>
          handleLinkExternalFolder(selectedGame.id, folderPath)
        }
      />

      <SyncPackModal
        pack={activeSyncPack}
        loading={syncPackLoading}
        error={syncPackError}
        onClose={() => {
          setActiveSyncPack(null);
          setSyncPackError(null);
        }}
        canShareInChat={friends.some((f) => f.status === 'accepted' && f.online)}
        onShareInChat={handleSharePackInChat}
      />

      <OwnerBuildPackModal
        open={ownerPackModalOpen}
        adminToken={adminToken}
        onAdminAuthenticated={(token) => setAdminToken(token)}
        onAdminLogout={() => setAdminToken(null)}
        onClose={() => setOwnerPackModalOpen(false)}
      />

      {pendingDeleteMod && (() => {
        const isNativeDesktop = Boolean(window.vortexNative);
        const canDeleteOnDisk = Boolean(
          window.vortexNative?.deleteModFromDisk && pendingDeleteMod.fileName,
        );
        const outdatedDesktopPreload = Boolean(
          isNativeDesktop && !window.vortexNative?.deleteModFromDisk,
        );
        const isStep2 = deleteConfirmStep === 2;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-mod-modal-title"
          >
            <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isStep2
                        ? 'bg-red-500/25 border border-red-500/50 text-red-300'
                        : 'bg-amber-500/15 border border-amber-500/35 text-amber-400'
                    }`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono text-slate-400">
                      {`Confirmation ${deleteConfirmStep}/2`}
                    </p>
                    <h2
                      id="delete-mod-modal-title"
                      className="font-display text-base font-bold text-slate-100 truncate"
                    >
                      {isStep2
                        ? prefs.language === 'en'
                          ? 'Reaaally delete this mod?'
                          : 'Tu veux vraaaiment le supprimer ?'
                        : prefs.language === 'en'
                          ? 'Delete this mod?'
                          : 'Supprimer ce mod ?'}
                    </h2>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingMod}
                  onClick={closeDeleteModModal}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors disabled:opacity-40 shrink-0"
                  aria-label={prefs.language === 'en' ? 'Close' : 'Fermer'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3 text-xs text-slate-300 leading-relaxed">
                {outdatedDesktopPreload && (
                  <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] leading-relaxed">
                    {prefs.language === 'en'
                      ? 'This .exe was built with an older Build-VortexLink-PC.ps1 script, so disk deletion is disabled. Download the new Build-VortexLink-PC.ps1 in Admin Mode and rebuild the .exe.'
                      : 'Ce .exe a été compilé avec un ancien script Build-VortexLink-PC.ps1 : la suppression sur disque n’y est pas activée. Téléchargez le nouveau Build-VortexLink-PC.ps1 dans le Mode Admin puis recompilez le .exe.'}
                  </div>
                )}
                {!isStep2 ? (
                  <>
                    <p>
                      {prefs.language === 'en' ? (
                        canDeleteOnDisk ? (
                          <>
                            Are you sure you want to delete{' '}
                            <strong className="text-slate-100">« {pendingDeleteMod.name} »</strong>?
                            It will be removed from your mod folder (and any Vortex deployed files)
                            and sent to the <strong>Windows Recycle Bin</strong>.
                          </>
                        ) : (
                          <>
                            Are you sure you want to remove{' '}
                            <strong className="text-slate-100">« {pendingDeleteMod.name} »</strong>{' '}
                            from your mod list?
                          </>
                        )
                      ) : canDeleteOnDisk ? (
                        <>
                          Voulez-vous supprimer le mod{' '}
                          <strong className="text-slate-100">« {pendingDeleteMod.name} »</strong> ?
                          Il sera retiré de votre dossier de mods (ainsi que ses fichiers déployés
                          par Vortex) et envoyé dans la <strong>Corbeille Windows</strong>.
                        </>
                      ) : (
                        <>
                          Voulez-vous supprimer le mod{' '}
                          <strong className="text-slate-100">« {pendingDeleteMod.name} »</strong> de
                          votre liste ?
                        </>
                      )}
                    </p>
                    {pendingDeleteMod.fileName && (
                      <div className="px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-[11px] text-slate-400 break-all">
                        {pendingDeleteMod.sourceFolder
                          ? `${pendingDeleteMod.sourceFolder}\\${pendingDeleteMod.fileName}`
                          : pendingDeleteMod.fileName}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/35 space-y-2">
                    <p className="text-red-200 font-medium leading-relaxed">
                      {prefs.language === 'en' ? (
                        <>
                          Last check: do you <strong>reaaally</strong> want to delete{' '}
                          <span className="text-white font-bold">“{pendingDeleteMod.name}”</span>?
                        </>
                      ) : (
                        <>
                          Dernière vérification : tu veux <strong>vraaaiment</strong> supprimer le
                          mod{' '}
                          <span className="text-white font-bold">« {pendingDeleteMod.name} »</span>{' '}
                          ?
                        </>
                      )}
                    </p>
                    <p className="text-[11px] text-red-300/80">
                      {canDeleteOnDisk
                        ? prefs.language === 'en'
                          ? 'The files will be moved to the Windows Recycle Bin immediately.'
                          : 'Les fichiers seront envoyés dans la Corbeille Windows immédiatement.'
                        : prefs.language === 'en'
                          ? 'This mod will be removed from your list immediately.'
                          : 'Ce mod sera retiré de votre liste immédiatement.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0E1420] flex flex-wrap items-center justify-between gap-2">
                {canDeleteOnDisk && !isStep2 ? (
                  <button
                    type="button"
                    disabled={deletingMod}
                    onClick={() => void handleConfirmDeleteMod('list-only')}
                    className="text-[11px] text-slate-400 hover:text-slate-200 underline underline-offset-4 disabled:opacity-40"
                  >
                    {prefs.language === 'en'
                      ? 'Hide from list only'
                      : 'Retirer de la liste seulement'}
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deletingMod}
                    onClick={closeDeleteModModal}
                    className="px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-40"
                  >
                    {prefs.language === 'en' ? 'Cancel' : 'Annuler'}
                  </button>
                  {!isStep2 ? (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmStep(2)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                    >
                      {prefs.language === 'en' ? 'Yes, continue' : 'Oui, continuer'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingMod}
                      onClick={() =>
                        void handleConfirmDeleteMod(canDeleteOnDisk ? 'disk' : 'list-only')
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-500 hover:bg-red-400 text-white font-semibold text-xs transition-colors disabled:opacity-40 max-w-[230px]"
                    >
                      {deletingMod ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {deletingMod
                          ? prefs.language === 'en'
                            ? 'Deleting...'
                            : 'Suppression...'
                          : prefs.language === 'en'
                            ? `Yes, delete “${pendingDeleteMod.name}”`
                            : `Oui, supprimer « ${pendingDeleteMod.name} »`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

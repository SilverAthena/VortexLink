import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FolderOpen,
  FolderSearch,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type { GameProfile } from '../types/vortex';
import type {
  ExternalModFolderCandidate,
  InGameAuditModEntry,
  InGameAuditResult,
  ModSnapshotInfo,
  SafeModUpdateResult,
} from '../utils/serverConfig';
import { formatFileSize } from '../utils/vortexParser';

interface ModGuardAuditPanelProps {
  game: GameProfile;
  stagingPath: string | null;
  externalFolders: string[];
  onLinkExternalFolder?: (folderPath: string) => void;
  onModsChanged?: () => void;
}

const GAME_FOLDER_STORAGE_KEY = 'vortexlink_guard_game_folder_v1';

function loadSavedGameFolder(gameId: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(GAME_FOLDER_STORAGE_KEY) || '{}') as Record<
      string,
      string
    >;
    return map[gameId] || '';
  } catch {
    return '';
  }
}

function saveGameFolder(gameId: string, folderPath: string): void {
  try {
    const map = JSON.parse(localStorage.getItem(GAME_FOLDER_STORAGE_KEY) || '{}') as Record<
      string,
      string
    >;
    map[gameId] = folderPath;
    localStorage.setItem(GAME_FOLDER_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage error
  }
}

export function ModGuardAuditPanel({
  game,
  stagingPath,
  externalFolders,
  onLinkExternalFolder,
  onModsChanged,
}: ModGuardAuditPanelProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;

  const hasNative = Boolean(typeof window !== 'undefined' && window.vortexNative?.auditInGameMods);

  const [gameModsFolder, setGameModsFolder] = useState<string>(
    () => loadSavedGameFolder(game.id) || externalFolders[0] || '',
  );
  const [candidates, setCandidates] = useState<ExternalModFolderCandidate[]>([]);
  const [discovering, setDiscovering] = useState(false);

  const [audit, setAudit] = useState<InGameAuditResult | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [filterMode, setFilterMode] = useState<'issues' | 'all'>('all');
  const [search, setSearch] = useState('');

  const [snapshots, setSnapshots] = useState<ModSnapshotInfo[]>([]);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [includeFilesInSnap, setIncludeFilesInSnap] = useState(true);
  const [creatingSnap, setCreatingSnap] = useState(false);
  const [restoringSnapId, setRestoringSnapId] = useState<string | null>(null);

  const [rescuing, setRescuing] = useState(false);
  const [safeUpdating, setSafeUpdating] = useState(false);
  const [lastUpdateResult, setLastUpdateResult] = useState<SafeModUpdateResult | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sync saved game folder when switching games
  useEffect(() => {
    const saved = loadSavedGameFolder(game.id) || externalFolders[0] || '';
    setGameModsFolder(saved);
    setAudit(null);
    setLastUpdateResult(null);
    setFeedback(null);
    setError(null);
  }, [game.id, externalFolders]);

  const refreshSnapshots = useCallback(async () => {
    if (!window.vortexNative?.listModSnapshots) return;
    try {
      const res = await window.vortexNative.listModSnapshots(game.id);
      if (res.ok) setSnapshots(res.snapshots);
    } catch {
      // Ignore
    }
  }, [game.id]);

  const runAudit = useCallback(
    async (folderOverride?: string) => {
      if (!window.vortexNative?.auditInGameMods) return;
      setAuditing(true);
      setError(null);
      try {
        const targetFolder = (folderOverride ?? gameModsFolder).trim() || undefined;
        const res = await window.vortexNative.auditInGameMods({
          gameId: game.id,
          nexusDomain: game.nexusDomain,
          stagingPath: stagingPath || undefined,
          gameModsFolder: targetFolder,
        });
        setAudit(res);
        if (res.ok && res.gameModsFolder && !folderOverride && !gameModsFolder) {
          setGameModsFolder(res.gameModsFolder);
          saveGameFolder(game.id, res.gameModsFolder);
        }
        if (res.ok && res.summary.missingInGame + res.summary.brokenManifest > 0) {
          setFilterMode('issues');
        }
        if (!res.ok && res.error) setError(res.error);
      } catch {
        setError(
          isEn
            ? 'Failed to audit your in-game mods folder.'
            : 'Impossible de lancer la vérification du dossier mods du jeu.',
        );
      } finally {
        setAuditing(false);
      }
    },
    [game.id, game.nexusDomain, gameModsFolder, isEn, stagingPath],
  );

  // Discover external game folders & snapshots on game switch
  useEffect(() => {
    if (!hasNative) return;
    let active = true;
    const init = async () => {
      setDiscovering(true);
      try {
        if (window.vortexNative?.discoverExternalModFolders) {
          const disc = await window.vortexNative.discoverExternalModFolders(game.id, game.name);
          if (active && disc.ok) {
            setCandidates(disc.folders);
            const currentSaved = loadSavedGameFolder(game.id) || externalFolders[0] || '';
            const chosen = currentSaved || disc.folders[0]?.path || '';
            if (chosen && !currentSaved) {
              setGameModsFolder(chosen);
              saveGameFolder(game.id, chosen);
            }
            await runAudit(chosen || undefined);
          }
        } else {
          await runAudit();
        }
        await refreshSnapshots();
      } finally {
        if (active) setDiscovering(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, hasNative]);

  const handleSelectFolder = (folderPath: string) => {
    setGameModsFolder(folderPath);
    saveGameFolder(game.id, folderPath);
    onLinkExternalFolder?.(folderPath);
    void runAudit(folderPath);
  };

  const handlePickGameFolder = async () => {
    if (!window.vortexNative?.pickVortexFolder) return;
    const picked = await window.vortexNative.pickVortexFolder();
    if (!picked) return;
    handleSelectFolder(picked);
  };

  const handleCreateSnapshot = async () => {
    if (!window.vortexNative?.createModSnapshot) return;
    setCreatingSnap(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await window.vortexNative.createModSnapshot({
        gameId: game.id,
        label:
          snapshotLabel.trim() ||
          (isEn
            ? `Before update (${game.shortName})`
            : `Avant mise à jour (${game.shortName})`),
        stagingPath: audit?.stagingPath || stagingPath || undefined,
        gameModsFolder: audit?.gameModsFolder || gameModsFolder || undefined,
        includeModFiles: includeFilesInSnap,
      });
      if (res.ok && res.snapshot) {
        setSnapshotLabel('');
        await refreshSnapshots();
        setFeedback(
          isEn
            ? `Snapshot saved (${res.snapshot.modCount} mods, ${res.snapshot.manifestCount} manifest(s)). You can now update safely!`
            : `Sauvegarde créée (${res.snapshot.modCount} mods, ${res.snapshot.manifestCount} manifeste(s)). Vous pouvez mettre à jour sans risque !`,
        );
      } else {
        setError(
          res.error || (isEn ? 'Unable to create snapshot.' : 'Impossible de créer la sauvegarde.'),
        );
      }
    } finally {
      setCreatingSnap(false);
    }
  };

  const handleRestoreSnapshot = async (snap: ModSnapshotInfo) => {
    if (!window.vortexNative?.restoreModSnapshot) return;
    setRestoringSnapId(snap.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await window.vortexNative.restoreModSnapshot({
        gameId: game.id,
        snapshotId: snap.id,
        targetGameModsFolder: audit?.gameModsFolder || gameModsFolder || snap.gameModsFolder,
      });
      if (res.ok) {
        setFeedback(
          isEn
            ? `Snapshot restored: ${res.restoredFiles} mod file(s) and ${res.restoredManifests} Vortex manifest(s) recovered!`
            : `Sauvegarde restaurée : ${res.restoredFiles} fichier(s) de mod et ${res.restoredManifests} manifeste(s) Vortex récupérés !`,
        );
        await runAudit();
        onModsChanged?.();
      } else {
        setError(res.error || (isEn ? 'Restore failed.' : 'Échec de la restauration.'));
      }
    } finally {
      setRestoringSnapId(null);
    }
  };

  const handleDeleteSnapshot = async (snapId: string) => {
    if (!window.vortexNative?.deleteModSnapshot) return;
    await window.vortexNative.deleteModSnapshot({ gameId: game.id, snapshotId: snapId });
    await refreshSnapshots();
  };

  const handleRescueMissingFromStaging = async () => {
    if (!window.vortexNative?.syncMissingStagingToGame) return;
    const stPath = audit?.stagingPath || stagingPath || '';
    const gmPath = audit?.gameModsFolder || gameModsFolder;
    const hasBrokenManifests = (audit?.summary.brokenManifest || 0) > 0;
    if (!gmPath || (!stPath && !hasBrokenManifests)) {
      setError(
        isEn
          ? 'Your real Game Mods folder must be selected first.'
          : 'Le dossier réel des mods du jeu doit être détecté ou sélectionné d’abord.',
      );
      return;
    }
    setRescuing(true);
    setError(null);
    setFeedback(null);
    try {
      // When broken manifests exist (e.g. Stardew Valley deleted manifest.json), scan all Staging & Downloads zips to repair them too
      const missingNames =
        !hasBrokenManifests
          ? (audit?.entries || [])
              .filter((e) => e.status === 'missing-in-game')
              .map((e) => e.fileName)
          : [];
      const res = await window.vortexNative.syncMissingStagingToGame({
        gameId: game.id,
        stagingPath: stPath,
        gameModsFolder: gmPath,
        modNames: missingNames.length > 0 ? missingNames : undefined,
      });
      if (res.ok) {
        setFeedback(
          res.copiedCount > 0
            ? isEn
              ? `Repaired / restored ${res.copiedCount} mod(s) & manifest(s) directly into your game folder!`
              : `${res.copiedCount} mod(s) et/ou manifeste(s) restaurés directement dans le dossier réel du jeu !`
            : isEn
              ? 'No missing files could be matched automatically in Vortex Staging or Downloads archives. Use "Update Mods Safely" below with the mod .zip files to rebuild them cleanly.'
              : 'Aucun fichier de secours correspondant trouvé dans Vortex Staging ou les archives téléchargées. Utilisez l’installateur sécurisé ci-dessous avec les .zip des mods pour les reconstruire proprement.',
        );
        await runAudit();
        onModsChanged?.();
      } else {
        setError(
          res.errors[0] ||
            (isEn ? 'Unable to repair missing mods.' : 'Impossible de réparer les mods manquants.'),
        );
      }
    } finally {
      setRescuing(false);
    }
  };

  const handleSafeUpdateMods = async () => {
    if (!window.vortexNative?.pickModFilesForSafeUpdate || !window.vortexNative?.safeUpdateModsInFolder) {
      return;
    }
    const gmPath = audit?.gameModsFolder || gameModsFolder;
    if (!gmPath) {
      setError(
        isEn
          ? 'Select your real game mods folder first (e.g. .minecraft/mods).'
          : 'Sélectionnez d’abord le dossier réel des mods du jeu (ex : .minecraft\\mods).',
      );
      return;
    }
    const picked = await window.vortexNative.pickModFilesForSafeUpdate();
    if (!picked.ok || picked.files.length === 0) return;

    setSafeUpdating(true);
    setError(null);
    setFeedback(null);
    setLastUpdateResult(null);
    try {
      const res = await window.vortexNative.safeUpdateModsInFolder({
        gameId: game.id,
        gameModsFolder: gmPath,
        sourceFiles: picked.files,
        stagingPath: audit?.stagingPath || stagingPath || undefined,
      });
      setLastUpdateResult(res);
      if (res.ok) {
        setFeedback(
          isEn
            ? `${res.updated.length} mod(s) safely updated! Automatic backup saved before updating.`
            : `${res.updated.length} mod(s) mis à jour en sécurité ! Une sauvegarde automatique a été créée avant l’opération.`,
        );
        await refreshSnapshots();
        await runAudit();
        onModsChanged?.();
      } else if (res.errors.length > 0) {
        setError(res.errors[0]);
      }
    } finally {
      setSafeUpdating(false);
    }
  };

  const handleToggleGameFile = async (entry: InGameAuditModEntry) => {
    if (!entry.gameFilePath || !window.vortexNative?.toggleExternalModEnabled) return;
    const res = await window.vortexNative.toggleExternalModEnabled({
      filePath: entry.gameFilePath,
      enable: Boolean(entry.disabledInGame),
    });
    if (res.ok) {
      await runAudit();
      onModsChanged?.();
    } else if (res.error) {
      setError(res.error);
    }
  };

  const issueCount = useMemo(() => {
    if (!audit) return 0;
    return audit.entries.filter(
      (e) =>
        e.status === 'missing-in-game' ||
        e.status === 'broken-manifest' ||
        e.status === 'not-loaded-in-log' ||
        e.status === 'disabled-in-game',
    ).length;
  }, [audit]);

  const filteredEntries = useMemo(() => {
    const list = audit?.entries || [];
    const byMode =
      filterMode === 'issues'
        ? list.filter(
            (e) =>
              e.status === 'missing-in-game' ||
              e.status === 'broken-manifest' ||
              e.status === 'not-loaded-in-log' ||
              e.status === 'disabled-in-game',
          )
        : list;
    const q = search.trim().toLowerCase();
    if (!q) return byMode;
    return byMode.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.fileName.toLowerCase().includes(q) ||
        (e.modInternalId && e.modInternalId.toLowerCase().includes(q)) ||
        (e.loader && e.loader.toLowerCase().includes(q)),
    );
  }, [audit?.entries, filterMode, search]);

  const renderStatusLabel = (status: InGameAuditModEntry['status']) => {
    switch (status) {
      case 'ok-loaded':
        return (
          <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Confirmed loaded in game' : 'Confirmé chargé en jeu'}
          </span>
        );
      case 'ok-present':
        return (
          <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Active & present in game' : 'Actif & présent en jeu'}
          </span>
        );
      case 'external-only':
        return (
          <span className="inline-flex items-center gap-1.5 text-sky-400 font-medium">
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Active (outside Vortex)' : 'Actif (hors Vortex)'}
          </span>
        );
      case 'missing-in-game':
        return (
          <span className="inline-flex items-center gap-1.5 text-red-400 font-semibold">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Missing from game folder!' : 'Absent du dossier jeu !'}
          </span>
        );
      case 'broken-manifest':
        return (
          <span className="inline-flex items-center gap-1.5 text-red-400 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Missing/corrupt mod manifest' : 'Manifeste interne manquant'}
          </span>
        );
      case 'not-loaded-in-log':
        return (
          <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'In folder but not loaded in log' : 'Dans le dossier mais non chargé en jeu'}
          </span>
        );
      case 'disabled-in-game':
        return (
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <ShieldOff className="w-3.5 h-3.5 shrink-0" />
            {isEn ? 'Disabled' : 'Désactivé'}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Folder Selection */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-amber-400">
              <ShieldCheck className="w-5 h-5" />
              <h2 className="font-display text-lg font-bold text-slate-100">
                {isEn
                  ? `Safe Update Shield & In-Game Mod Audit (${game.shortName})`
                  : `Bouclier de mise à jour & Vérification en jeu (${game.shortName})`}
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isEn
                ? 'Protects your mods & manifests from Vortex wipes (Stardew Valley manifest.json, Minecraft, and all games), repairs missing manifests from Staging or Downloads .zip, preserves config.json on .zip updates, and verifies every mod is active in-game.'
                : 'Protège vos mods et manifestes contre les suppressions de Vortex (manifest.json de Stardew Valley, Minecraft et tous les jeux), répare les manifestes supprimés depuis Staging ou vos archives .zip, conserve vos config.json lors des MàJ et vérifie que chaque mod est actif en jeu.'}
            </p>
          </div>
          {hasNative && (
            <button
              type="button"
              disabled={auditing}
              onClick={() => void runAudit()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-50"
            >
              {auditing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {isEn ? 'Run in-game audit' : 'Vérifier les mods en jeu'}
            </button>
          )}
        </div>

        {!hasNative && (
          <div className="p-4 rounded-lg bg-[#0E1420] border border-amber-500/30 text-xs text-amber-200/90 leading-relaxed">
            {isEn
              ? 'Real disk manifest verification, pre-update snapshots, and safe mod updates run directly inside the VortexLink extension in Vortex.'
              : 'La vérification réelle des manifestes, les sauvegardes avant MàJ et l’installation sécurisée fonctionnent directement depuis l’extension VortexLink dans Vortex.'}
          </div>
        )}

        {/* Real Game Mods Folder selector */}
        <div className="pt-4 border-t border-slate-800/80 space-y-3">
          <label className="block text-xs font-medium text-slate-300">
            {isEn
              ? 'Real game mods folder (e.g. Stardew Valley\\Mods, .minecraft\\mods, Data...)'
              : 'Dossier réel des mods du jeu (ex : Stardew Valley\\Mods, .minecraft\\mods, Data...)'}
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={gameModsFolder}
              onChange={(e) => {
                setGameModsFolder(e.target.value);
                saveGameFolder(game.id, e.target.value);
              }}
              placeholder={
                game.id === 'stardewvalley'
                  ? 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stardew Valley\\Mods'
                  : game.id === 'minecraft'
                    ? 'C:\\Users\\...\\AppData\\Roaming\\.minecraft\\mods'
                    : 'C:\\Games\\...\\Mods'
              }
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
            <button
              type="button"
              disabled={!hasNative}
              onClick={() => void handlePickGameFolder()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              {isEn ? 'Choose folder' : 'Choisir dossier'}
            </button>
            {gameModsFolder && hasNative && (
              <button
                type="button"
                onClick={() => void window.vortexNative?.openFolderInExplorer?.(gameModsFolder)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-[#161F30] border border-slate-800 text-xs text-slate-300 whitespace-nowrap"
                title={isEn ? 'Open in Windows Explorer' : 'Ouvrir dans l’Explorateur Windows'}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {isEn ? 'Open' : 'Ouvrir'}
              </button>
            )}
          </div>

          {candidates.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <FolderSearch className="w-3.5 h-3.5 text-sky-400" />
                {isEn
                  ? 'Detected folders on this PC (click to switch):'
                  : 'Dossiers détectés sur ce PC (cliquer pour basculer) :'}
              </p>
              <div className="flex flex-wrap gap-2">
                {candidates.map((cand) => {
                  const selected = cand.path.toLowerCase() === gameModsFolder.toLowerCase();
                  return (
                    <button
                      key={cand.path}
                      type="button"
                      onClick={() => handleSelectFolder(cand.path)}
                      className={`px-3 py-1.5 rounded-lg border text-xs transition-colors flex items-center gap-2 ${
                        selected
                          ? 'bg-[#1D283D] border-amber-500/60 text-amber-300 font-medium'
                          : 'bg-[#0E1420] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span>{cand.label}</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        ({cand.modCount})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {discovering && (
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              {isEn ? 'Scanning external game & launcher folders...' : 'Recherche des dossiers jeu & launchers...'}
            </p>
          )}
        </div>

        {feedback && (
          <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
        {error && (
          <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Two-Column Action Cards: Safe Mod Updater + Pre-Update Snapshots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card 1: Safe Mod Updater (bypasses Vortex manifest wipe) */}
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sky-400">
              <Upload className="w-4 h-4" />
              <h3 className="font-display text-sm font-bold text-slate-100">
                {isEn
                  ? 'Update Mods Safely (No Vortex Manifest Wipe)'
                  : 'Mettre à jour des mods sans casser les manifestes'}
              </h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isEn
                ? 'Pick your downloaded .zip / .jar / .pak mod files. VortexLink creates a backup first, extracts Stardew .zip mods cleanly, identifies existing mods by UniqueID or DLL even if unnamed or missing manifest.json, preserves config.json, and installs straight into your game folder.'
                : 'Sélectionnez vos fichiers téléchargés (.zip, .jar, .pak...). VortexLink crée une sauvegarde avant, décompresse proprement les .zip Stardew Valley, reconnaît les anciens mods par UniqueID ou DLL (même sans nom ou sans manifest.json), conserve vos config.json et installe directement dans le jeu.'}
            </p>
          </div>

          {lastUpdateResult && lastUpdateResult.updated.length > 0 && (
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 space-y-1.5 text-[11px]">
              <p className="font-medium text-emerald-400">
                {isEn ? 'Last safe update:' : 'Dernière mise à jour sécurisée :'}
              </p>
              {lastUpdateResult.updated.slice(0, 6).map((u) => (
                <div key={u.fileName} className="text-slate-300 truncate">
                  • <strong>{u.modName}</strong>{' '}
                  {u.version && <span className="font-mono text-slate-400">v{u.version}</span>}
                  {u.replacedOldFile && (
                    <span className="text-slate-500">
                      {' '}
                      ({isEn ? 'replaced' : 'a remplacé'} {u.replacedOldFile})
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={!hasNative || safeUpdating || !gameModsFolder}
            onClick={() => void handleSafeUpdateMods()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40"
          >
            {safeUpdating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            {isEn
              ? 'Select new mod files to install safely'
              : 'Choisir les nouveaux fichiers de mods à mettre à jour'}
          </button>
        </section>

        {/* Card 2: Pre-Update Snapshots & 1-Click Manifest Restore */}
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-amber-400">
              <History className="w-4 h-4" />
              <h3 className="font-display text-sm font-bold text-slate-100">
                {isEn
                  ? 'Pre-Update Backups (Mods + Manifests)'
                  : 'Sauvegardes anti-disparition (Mods + Manifestes)'}
              </h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isEn
                ? 'Save a snapshot before updating mods in Vortex. If Vortex deletes manifests or mods vanish, restore everything in one click.'
                : 'Créez un point de sauvegarde avant de toucher à Vortex. Si Vortex supprime les manifestes ou fait disparaître des mods, restaurez tout en 1 clic.'}
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder={
                  isEn
                    ? 'Optional name (e.g. Working 1.21.1 modpack)'
                    : 'Nom optionnel (ex : Modpack Minecraft OK)'
                }
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
              />
              <button
                type="button"
                disabled={!hasNative || creatingSnap}
                onClick={() => void handleCreateSnapshot()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {creatingSnap ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                {isEn ? 'Save now' : 'Sauvegarder'}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeFilesInSnap}
                onChange={(e) => setIncludeFilesInSnap(e.target.checked)}
                className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
              />
              {isEn
                ? 'Include actual mod files (.jar / folders) alongside Vortex manifests (recommended)'
                : 'Copier aussi les fichiers de mods (.jar / dossiers) en plus des manifestes (recommandé)'}
            </label>
          </div>

          {snapshots.length > 0 ? (
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {snapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="px-3 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-200 truncate">{snap.label}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(snap.createdAt).toLocaleString(isEn ? 'en-US' : 'fr-FR')} ·{' '}
                      <span className="font-mono">{snap.modCount}</span> mods ·{' '}
                      {formatFileSize(snap.totalSizeBytes, lang)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={restoringSnapId === snap.id}
                      onClick={() => void handleRestoreSnapshot(snap)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#161F30] hover:bg-emerald-500/20 border border-slate-700 hover:border-emerald-500/50 text-[11px] font-medium text-emerald-300 transition-colors"
                    >
                      {restoringSnapId === snap.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3 h-3" />
                      )}
                      {isEn ? 'Restore' : 'Restaurer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSnapshot(snap.id)}
                      className="p-1.5 text-slate-500 hover:text-red-400 transition-colors"
                      title={isEn ? 'Delete snapshot' : 'Supprimer cette sauvegarde'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 italic">
              {isEn
                ? 'No backup saved for this game yet.'
                : 'Aucune sauvegarde enregistrée pour ce jeu pour le moment.'}
            </p>
          )}
        </section>
      </div>

      {/* Audit Results Section */}
      {audit && audit.ok && (
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-5">
          {/* Health Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <span>
                {isEn ? 'Active in game:' : 'Actifs en jeu :'}{' '}
                <strong className="font-mono text-emerald-400">{audit.summary.activeInGame}</strong>
              </span>
              <span className="text-slate-700">·</span>
              <span>
                {isEn ? 'Missing from game:' : 'Absents du jeu :'}{' '}
                <strong
                  className={`font-mono ${
                    audit.summary.missingInGame > 0 ? 'text-red-400' : 'text-slate-200'
                  }`}
                >
                  {audit.summary.missingInGame}
                </strong>
              </span>
              <span className="text-slate-700">·</span>
              <span>
                {isEn ? 'Outside Vortex:' : 'Hors Vortex :'}{' '}
                <strong className="font-mono text-sky-400">{audit.summary.externalOnly}</strong>
              </span>
              <span className="text-slate-700">·</span>
              <span>
                {isEn ? 'Disabled:' : 'Désactivés :'}{' '}
                <strong className="font-mono text-slate-300">{audit.summary.disabledInGame}</strong>
              </span>
              {audit.logPath && (
                <>
                  <span className="text-slate-700">·</span>
                  <span>
                    {isEn ? 'Confirmed in log:' : 'Confirmés dans les logs :'}{' '}
                    <strong className="font-mono text-emerald-300">
                      {audit.summary.confirmedInLog}
                    </strong>
                    {audit.logModLoader && (
                      <span className="text-slate-500 ml-1 uppercase">({audit.logModLoader})</span>
                    )}
                  </span>
                </>
              )}
            </div>

            {/* Manifest Status */}
            <div className="text-xs font-medium">
              {audit.manifestStatus === 'ok' ? (
                <span className="text-emerald-400">
                  {isEn
                    ? `Vortex manifest OK (${audit.manifestModCount} tracked)`
                    : `Manifeste Vortex sain (${audit.manifestModCount} suivis)`}
                </span>
              ) : audit.stagingPath ? (
                <span className="text-amber-400">
                  {audit.manifestStatus === 'corrupt'
                    ? isEn
                      ? 'Vortex manifest CORRUPT'
                      : 'Manifeste Vortex CORROMPU'
                    : audit.manifestStatus === 'empty'
                      ? isEn
                        ? 'Vortex manifest EMPTY (0 deployed)'
                        : 'Manifeste Vortex VIDE (0 déployé)'
                      : isEn
                        ? 'Vortex manifest MISSING'
                        : 'Manifeste Vortex ABSENT / SUPPRIMÉ'}
                </span>
              ) : (
                <span className="text-sky-400">
                  {isEn ? 'Direct folder mode (no Vortex)' : 'Mode dossier direct (sans Vortex)'}
                </span>
              )}
            </div>
          </div>

          {/* Warnings + 1-Click Staging Rescue */}
          {audit.warnings.length > 0 && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/35 space-y-3">
              <div className="space-y-1.5">
                {audit.warnings.map((w, idx) => (
                  <p key={idx} className="text-xs text-red-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
              {(audit.summary.missingInGame > 0 || audit.summary.brokenManifest > 0) &&
                audit.gameModsFolder &&
                (audit.stagingPath || audit.summary.brokenManifest > 0) && (
                <div className="pt-2 border-t border-red-500/20 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-200">
                    {audit.summary.brokenManifest > 0
                      ? isEn
                        ? 'VortexLink can repair deleted manifest.json files and missing mods automatically from Vortex Staging and your downloaded .zip archives (without touching config.json):'
                        : 'VortexLink peut restaurer les manifest.json supprimés et les mods manquants depuis Vortex Staging et vos archives .zip téléchargées (sans toucher à vos config.json) :'
                      : isEn
                        ? 'Good news: your mods are still intact inside Vortex Staging! Copy them straight back into your game folder now:'
                        : 'Bonne nouvelle : vos mods sont encore intacts dans Vortex Staging ! Copiez-les directement dans le dossier du jeu :'}
                  </p>
                  <button
                    type="button"
                    disabled={rescuing}
                    onClick={() => void handleRescueMissingFromStaging()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-50"
                  >
                    {rescuing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wrench className="w-3.5 h-3.5" />
                    )}
                    {isEn
                      ? `Repair ${audit.summary.missingInGame + audit.summary.brokenManifest} missing / broken mod(s)`
                      : `Réparer ${audit.summary.missingInGame + audit.summary.brokenManifest} mod(s) / manifeste(s) cassé(s)`}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Filter & Search bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800">
              <button
                type="button"
                onClick={() => setFilterMode('issues')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  filterMode === 'issues'
                    ? 'bg-[#1D283D] text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {isEn ? `Issues (${issueCount})` : `Anomalies (${issueCount})`}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  filterMode === 'all'
                    ? 'bg-[#1D283D] text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {isEn ? `All mods (${audit.entries.length})` : `Tous les mods (${audit.entries.length})`}
              </button>
            </div>

            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isEn ? 'Filter mods...' : 'Filtrer les mods...'}
                className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
              />
            </div>
          </div>

          {/* Audit Table */}
          {filteredEntries.length === 0 ? (
            <div className="p-8 rounded-lg bg-[#0E1420] border border-slate-800/80 text-center space-y-1">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
              <p className="text-sm font-medium text-slate-100">
                {filterMode === 'issues'
                  ? isEn
                    ? 'No issues detected — all mods are present and active in game!'
                    : 'Aucune anomalie — tous les mods sont bien présents et actifs en jeu !'
                  : isEn
                    ? 'No mods found in this folder.'
                    : 'Aucun mod trouvé dans ce dossier.'}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800/80 overflow-hidden">
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0E1420] border-b border-slate-800 text-[11px] font-medium text-slate-400 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 pl-4 pr-3">{isEn ? 'Mod' : 'Mod'}</th>
                      <th className="py-2.5 px-3">{isEn ? 'Version' : 'Version'}</th>
                      <th className="py-2.5 px-3">{isEn ? 'Presence' : 'Présence'}</th>
                      <th className="py-2.5 px-3">{isEn ? 'In-Game Status' : 'État en jeu'}</th>
                      <th className="py-2.5 pl-3 pr-4 text-right">{isEn ? 'Action' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-xs">
                    {filteredEntries.map((entry) => (
                      <tr key={entry.key} className="hover:bg-[#161F30]/50">
                        <td className="py-2.5 pl-4 pr-3 max-w-[300px]">
                          <p className="font-medium text-slate-100 truncate">{entry.name}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {entry.fileName}
                            {entry.modInternalId ? ` · ${entry.modInternalId}` : ''}
                            {entry.loader ? ` · ${entry.loader.toUpperCase()}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                          {entry.version ? `v${entry.version}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-400 whitespace-nowrap">
                          <span className={entry.inGameFolder ? 'text-emerald-400' : 'text-red-400'}>
                            {isEn ? 'Game' : 'Jeu'}: {entry.inGameFolder ? 'OK' : 'NON'}
                          </span>
                          {' · '}
                          <span className={entry.inVortexStaging ? 'text-slate-300' : 'text-sky-400'}>
                            {entry.inVortexStaging ? 'Vortex' : isEn ? 'External' : 'Hors Vortex'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {renderStatusLabel(entry.status)}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                          {entry.gameFilePath && (
                            <button
                              type="button"
                              onClick={() => void handleToggleGameFile(entry)}
                              className="px-2.5 py-1 rounded bg-[#0B0F17] hover:bg-[#161F30] border border-slate-700 text-[11px] text-slate-200 transition-colors"
                            >
                              {entry.disabledInGame
                                ? isEn
                                  ? 'Enable'
                                  : 'Réactiver'
                                : isEn
                                  ? 'Disable'
                                  : 'Désactiver'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

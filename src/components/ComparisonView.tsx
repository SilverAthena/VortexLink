import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  GitCompareArrows,
  Link2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import { getCategoryLabel, getParticularityFilters } from '../data/games';
import type {
  ComparisonResult,
  ComparisonSessionRequest,
  FriendPeer,
  GameProfile,
  ModTransferProgress,
  ParticularityFilter,
  SyncPackModItem,
  VortexMod,
} from '../types/vortex';
import {
  buildNexusModUrl,
  buildVortexNxmLink,
  compareModsByDownloadDate,
  formatDownloadDate,
  formatFileSize,
  formatModVersion,
} from '../utils/vortexParser';

interface ComparisonViewProps {
  selectedGame: GameProfile;
  particularityFilter: ParticularityFilter;
  onChangeFilter: (filter: ParticularityFilter) => void;
  friends: FriendPeer[];
  selectedFriendId: string;
  onSelectFriend: (peerId: string) => void;
  localModCount: number;
  outgoingRequest: {
    requestId: string;
    friendPeerId: string;
    friendName: string;
    gameName: string;
    sentAt: number;
  } | null;
  incomingRequests: ComparisonSessionRequest[];
  result: ComparisonResult | null;
  onStartComparison: (friendPeerId: string) => void;
  onCancelOutgoing: () => void;
  onAcceptIncoming: (request: ComparisonSessionRequest) => void;
  onDeclineIncoming: (request: ComparisonSessionRequest) => void;
  onGenerateSyncPack: (params: {
    directionLabel: string;
    mods: SyncPackModItem[];
  }) => Promise<void>;
  generatingPack: boolean;
  modTransfers: Record<string, ModTransferProgress>;
  p2pBatchState: {
    active: boolean;
    total: number;
    completed: number;
    failed: number;
    currentModName: string;
  } | null;
  onPullModFromFriend: (params: {
    friendPeerId: string;
    friendName: string;
    gameId: string;
    nexusDomain: string;
    mod: VortexMod;
    modKey: string;
  }) => Promise<boolean>;
  onPullBatchFromFriend: (params: {
    friendPeerId: string;
    friendName: string;
    gameId: string;
    nexusDomain: string;
    items: Array<{ mod: VortexMod; modKey: string }>;
  }) => Promise<void>;
  onCancelTransfer: (transferId: string) => void;
  onCancelBatch: () => void;
  onRefreshLocalVortex?: () => void;
  refreshingVortex?: boolean;
  onRefreshComparison?: () => void;
  refreshingComparison?: boolean;
}

type DiffSubTab = 'all' | 'missing-local' | 'missing-remote' | 'conflicts' | 'common' | 'duplicates';

export function ComparisonView({
  selectedGame,
  particularityFilter,
  onChangeFilter,
  friends,
  selectedFriendId,
  onSelectFriend,
  localModCount,
  outgoingRequest,
  incomingRequests,
  result,
  onStartComparison,
  onCancelOutgoing,
  onAcceptIncoming,
  onDeclineIncoming,
  onGenerateSyncPack,
  generatingPack,
  modTransfers,
  p2pBatchState,
  onPullModFromFriend,
  onPullBatchFromFriend,
  onCancelTransfer,
  onCancelBatch,
  onRefreshLocalVortex,
  refreshingVortex,
  onRefreshComparison,
  refreshingComparison,
}: ComparisonViewProps) {
  const { prefs, t } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;
  const filters = useMemo(() => getParticularityFilters(lang), [lang]);

  const [subTab, setSubTab] = useState<DiffSubTab>('all');
  const [ignoreClientOnly, setIgnoreClientOnly] = useState(prefs.ignoreClientSideDefault);
  const [dismissedConflicts, setDismissedConflicts] = useState<string[]>([]);

  useEffect(() => {
    setIgnoreClientOnly(prefs.ignoreClientSideDefault);
  }, [prefs.ignoreClientSideDefault]);

  const acceptedFriends = friends.filter((f) => f.status === 'accepted');
  const activeFriend =
    acceptedFriends.find((f) => f.peerId === selectedFriendId) || acceptedFriends[0] || null;
  const resultFriendOnline = result
    ? Boolean(friends.find((f) => f.peerId === result.friendPeerId)?.online)
    : false;
  const hasNativeDownloads =
    typeof window !== 'undefined' && Boolean(window.vortexNative?.openVortexDownloadsFolder);

  const filteredDiff = useMemo(() => {
    if (!result) return null;
    const keep = (scope: string) => !ignoreClientOnly || scope === 'coop-required';
    return {
      common: result.common.filter((c) => keep(c.local.syncScope)),
      versionConflicts: result.versionConflicts.filter(
        (v) => keep(v.localMod.syncScope) && !dismissedConflicts.includes(v.key),
      ),
      missingLocal: result.missingLocal.filter((m) => keep(m.syncScope)),
      missingRemote: result.missingRemote.filter((m) => keep(m.syncScope)),
    };
  }, [result, ignoreClientOnly, dismissedConflicts]);

  // Index latest download transfer per modKey so each row displays live progress/status
  const latestTransferByModKey = useMemo(() => {
    const map = new Map<string, ModTransferProgress>();
    for (const tr of Object.values(modTransfers)) {
      if (tr.direction !== 'download') continue;
      const prev = map.get(tr.modKey);
      if (!prev || tr.updatedAt >= prev.updatedAt) {
        map.set(tr.modKey, tr);
      }
    }
    return map;
  }, [modTransfers]);

  const completedDownloadsCount = useMemo(
    () =>
      Object.values(modTransfers).filter(
        (tr) => tr.direction === 'download' && tr.status === 'done',
      ).length,
    [modTransfers],
  );

  // Build smart P2P pull list: ALL missing mods + conflicts where friend has the most recent download date
  const smartPullItems = useMemo(() => {
    if (!filteredDiff)
      return {
        items: [] as Array<{ mod: VortexMod; modKey: string }>,
        missingCount: 0,
        newerConflictsCount: 0,
        localNewerCount: 0,
      };
    const items: Array<{ mod: VortexMod; modKey: string }> = [];
    for (const m of filteredDiff.missingLocal) {
      items.push({ mod: m, modKey: `missing:${m.id}` });
    }
    let newerConflictsCount = 0;
    let localNewerCount = 0;
    for (const c of filteredDiff.versionConflicts) {
      const cmp = compareModsByDownloadDate(c.localMod, c.remoteMod);
      if (cmp.newestSide === 'local') {
        localNewerCount += 1;
      } else {
        newerConflictsCount += 1;
        items.push({ mod: c.remoteMod, modKey: `conflict:${c.key}` });
      }
    }
    return {
      items,
      missingCount: filteredDiff.missingLocal.length,
      newerConflictsCount,
      localNewerCount,
    };
  }, [filteredDiff]);

  const filterLabel = (f: ParticularityFilter) =>
    filters.find((item) => item.id === f)?.label || f;

  const buildLocalSyncItems = (): SyncPackModItem[] => {
    if (!filteredDiff) return [];
    const items: SyncPackModItem[] = [];
    for (const m of filteredDiff.missingLocal) {
      items.push({
        name: m.name,
        version: m.version,
        author: m.author,
        category: m.category,
        syncScope: m.syncScope,
        nexusModId: m.nexusModId,
        nexusFileId: m.nexusFileId,
        downloadUrl: m.downloadUrl,
        reason: 'missing',
      });
    }
    for (const c of filteredDiff.versionConflicts) {
      const cmp = compareModsByDownloadDate(c.localMod, c.remoteMod);
      if (cmp.newestSide === 'local') continue;
      items.push({
        name: c.remoteMod.name,
        version: c.remoteMod.version,
        author: c.remoteMod.author,
        category: c.remoteMod.category,
        syncScope: c.remoteMod.syncScope,
        nexusModId: c.remoteMod.nexusModId,
        nexusFileId: c.remoteMod.nexusFileId,
        downloadUrl: c.remoteMod.downloadUrl,
        reason: 'version-mismatch',
        currentVersion: c.localMod.version,
      });
    }
    return items;
  };

  const buildFriendSyncItems = (): SyncPackModItem[] => {
    if (!filteredDiff) return [];
    const items: SyncPackModItem[] = [];
    for (const m of filteredDiff.missingRemote) {
      items.push({
        name: m.name,
        version: m.version,
        author: m.author,
        category: m.category,
        syncScope: m.syncScope,
        nexusModId: m.nexusModId,
        nexusFileId: m.nexusFileId,
        downloadUrl: m.downloadUrl,
        reason: 'missing',
      });
    }
    for (const c of filteredDiff.versionConflicts) {
      const cmp = compareModsByDownloadDate(c.localMod, c.remoteMod);
      if (cmp.newestSide === 'remote') continue;
      items.push({
        name: c.localMod.name,
        version: c.localMod.version,
        author: c.localMod.author,
        category: c.localMod.category,
        syncScope: c.localMod.syncScope,
        nexusModId: c.localMod.nexusModId,
        nexusFileId: c.localMod.nexusFileId,
        downloadUrl: c.localMod.downloadUrl,
        reason: 'version-mismatch',
        currentVersion: c.remoteMod.version,
      });
    }
    return items;
  };

  const localSyncItems = buildLocalSyncItems();
  const friendSyncItems = buildFriendSyncItems();

  const renderP2PRowAction = (
    mod: VortexMod,
    modKey: string,
    emphasize: boolean,
    labelOverride?: string,
  ) => {
    if (!result) return null;
    const tr = latestTransferByModKey.get(modKey);
    const pct =
      tr && tr.totalChunks > 0
        ? Math.min(100, Math.round((tr.receivedChunks / tr.totalChunks) * 100))
        : 0;

    if (
      tr &&
      (tr.status === 'requesting' ||
        tr.status === 'packaging' ||
        tr.status === 'transferring' ||
        tr.status === 'saving')
    ) {
      return (
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-500/35 text-[11px] font-mono text-sky-300">
            <Loader2 className="w-3 h-3 animate-spin" />
            {tr.status === 'requesting' && (isEn ? 'Requesting...' : 'Demande...')}
            {tr.status === 'packaging' && (isEn ? 'Preparing...' : 'Préparation...')}
            {tr.status === 'transferring' && `${pct}%`}
            {tr.status === 'saving' && (isEn ? 'Saving...' : 'Enregistrement...')}
          </span>
          <button
            type="button"
            onClick={() => onCancelTransfer(tr.transferId)}
            className="text-slate-400 hover:text-red-300 p-1"
            title={isEn ? 'Cancel transfer' : 'Annuler le transfert'}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </span>
      );
    }

    if (tr && tr.status === 'done') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300">
          <Check className="w-3 h-3" />
          {isEn ? 'Saved in Vortex' : 'Reçu dans Vortex'}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-2">
        {tr && tr.status === 'error' && (
          <span
            className="text-[11px] text-red-400 max-w-[180px] truncate"
            title={tr.error || (isEn ? 'P2P transfer failed' : 'Échec du transfert P2P')}
          >
            {tr.error || (isEn ? 'P2P failed' : 'Échec P2P')}
          </span>
        )}
        <button
          type="button"
          disabled={!resultFriendOnline || Boolean(p2pBatchState?.active)}
          onClick={() =>
            void onPullModFromFriend({
              friendPeerId: result.friendPeerId,
              friendName: result.friendName,
              gameId: result.gameId,
              nexusDomain: result.nexusDomain,
              mod,
              modKey,
            })
          }
          title={
            resultFriendOnline
              ? isEn
                ? `Download directly from ${result.friendName}'s PC into your Vortex Downloads folder`
                : `Télécharger directement depuis le PC de ${result.friendName} dans votre dossier Vortex Downloads`
              : isEn
                ? `${result.friendName} must be online`
                : `${result.friendName} doit être en ligne`
          }
          className={
            emphasize
              ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] transition-colors disabled:opacity-40 whitespace-nowrap'
              : 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-slate-200 font-medium text-[11px] transition-colors disabled:opacity-40 whitespace-nowrap'
          }
        >
          <Download className="w-3 h-3" />
          {tr?.status === 'error'
            ? isEn
              ? 'Retry (P2P)'
              : 'Réessayer (P2P)'
            : labelOverride ||
              (isEn ? `Get from ${result.friendName}` : `Prendre chez ${result.friendName}`)}
        </button>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Incoming Mutual Consent Requests */}
      {incomingRequests.length > 0 && (
        <section className="space-y-3">
          {incomingRequests.map((req) => (
            <div
              key={req.requestId}
              className="bg-[#161F30] border border-amber-500/40 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-slate-100">
                  {isEn
                    ? `Comparison request received from ${req.fromDisplayName}`
                    : `Demande de comparaison reçue de ${req.fromDisplayName}`}
                </h3>
                <p className="text-xs text-slate-300">
                  {isEn ? 'Game:' : 'Jeu :'} <strong>{req.gameName}</strong> ·{' '}
                  {isEn ? 'Requested filter:' : 'Filtre demandé :'}{' '}
                  <strong>{filterLabel(req.filter)}</strong> ·{' '}
                  <span className="font-mono tabular-nums">{req.modCount}</span>{' '}
                  {isEn ? 'shared mods' : 'mods partagés'}
                </p>
                <p className="text-[11px] text-slate-400">
                  {isEn
                    ? `By accepting, your mod list for ${req.gameName} will be sent over P2P to ${req.fromDisplayName} to show differences on both sides.`
                    : `En acceptant, votre liste de mods pour ${req.gameName} sera envoyée en P2P à ${req.fromDisplayName} pour afficher les différences des deux côtés.`}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onDeclineIncoming(req)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  {t('decline')}
                </button>
                <button
                  type="button"
                  onClick={() => onAcceptIncoming(req)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  {t('acceptAndCompare')}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Outgoing waiting banner */}
      {outgoingRequest && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Clock className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-100">
                {isEn
                  ? `Waiting for ${outgoingRequest.friendName} to accept`
                  : `En attente de validation par ${outgoingRequest.friendName}`}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                {isEn
                  ? `Request sent for ${outgoingRequest.gameName}. The comparison will appear as soon as your friend clicks "Accept".`
                  : `Demande envoyée pour ${outgoingRequest.gameName}. La comparaison s’affichera dès que votre amie clique sur « Accepter ».`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelOutgoing}
            className="px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 transition-colors shrink-0"
          >
            {isEn ? 'Cancel' : 'Annuler'}
          </button>
        </section>
      )}

      {/* Launcher Bar */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-end gap-4">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              {isEn ? 'Selected friend' : 'Amie choisie'}
            </label>
            <select
              value={activeFriend?.peerId || ''}
              onChange={(e) => onSelectFriend(e.target.value)}
              disabled={acceptedFriends.length === 0}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70 disabled:opacity-50"
            >
              {acceptedFriends.length === 0 ? (
                <option value="">{isEn ? 'No friends added yet' : 'Aucun ami ajouté'}</option>
              ) : (
                acceptedFriends.map((f) => (
                  <option key={f.peerId} value={f.peerId}>
                    {f.nickname} ({f.online ? (isEn ? 'Online' : 'En ligne') : isEn ? 'Offline' : 'Hors ligne'})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              {isEn
                ? `Comparison scope (${selectedGame.shortName})`
                : `Périmètre de comparaison (${selectedGame.shortName})`}
            </label>
            <select
              value={particularityFilter}
              onChange={(e) => onChangeFilter(e.target.value as ParticularityFilter)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
            >
              {filters.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onRefreshLocalVortex && (
              <button
                type="button"
                disabled={Boolean(refreshingVortex)}
                onClick={onRefreshLocalVortex}
                title={
                  isEn
                    ? 'Rescan your Vortex folder to detect newly installed mods'
                    : 'Relire votre dossier Vortex pour détecter vos mods fraîchement installés'
                }
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-slate-200 font-medium text-xs transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshingVortex ? 'animate-spin text-amber-400' : ''}`}
                />
                {refreshingVortex
                  ? isEn
                    ? 'Scanning Vortex...'
                    : 'Scan Vortex...'
                  : isEn
                    ? 'Refresh Vortex'
                    : 'Actualiser Vortex'}
              </button>
            )}
            <button
              type="button"
              disabled={!activeFriend || !activeFriend.online || localModCount === 0 || Boolean(refreshingVortex)}
              onClick={() => activeFriend && onStartComparison(activeFriend.peerId)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <GitCompareArrows className="w-4 h-4" />
              {isEn ? 'Request comparison' : 'Demander une comparaison'}
            </button>
          </div>
        </div>
      </section>

      {/* Comparison Results */}
      {result && filteredDiff ? (
        <div className="space-y-5">
          {/* Metrics summary strip */}
          <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-100">
                  {isEn
                    ? `Result: You vs ${result.friendName} — ${result.gameName}`
                    : `Résultat : Vous vs ${result.friendName} — ${result.gameName}`}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {isEn ? 'Applied filter:' : 'Filtre appliqué :'} {filterLabel(result.filterUsed)} ·{' '}
                  {isEn ? 'Your mods:' : 'Vos mods :'}{' '}
                  <span className="font-mono tabular-nums">{result.localCount}</span> ·{' '}
                  {isEn ? `${result.friendName}'s mods:` : `Mods de ${result.friendName} :`}{' '}
                  <span className="font-mono tabular-nums">{result.remoteCount}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {onRefreshComparison && (
                  <button
                    type="button"
                    disabled={!resultFriendOnline || Boolean(refreshingComparison) || Boolean(refreshingVortex)}
                    onClick={onRefreshComparison}
                    title={
                      resultFriendOnline
                        ? isEn
                          ? 'Rescan both Vortex folders right now to verify all conflicts & missing mods are resolved'
                          : 'Re-scanner immédiatement les deux dossiers Vortex pour vérifier qu’il n’y a plus de conflits ni de différences'
                        : isEn
                          ? `${result.friendName} must be online to refresh`
                          : `${result.friendName} doit être en ligne pour actualiser`
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-semibold text-xs transition-colors disabled:opacity-40 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingComparison ? 'animate-spin' : ''}`}
                    />
                    {refreshingComparison ? t('refreshingComparison') : t('refreshComparisonBtn')}
                  </button>
                )}
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ignoreClientOnly}
                    onChange={(e) => setIgnoreClientOnly(e.target.checked)}
                    className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
                  />
                  {isEn
                    ? 'Ignore Client-side mods (textures/HUD)'
                    : 'Ignorer les mods Client-side (textures/HUD)'}
                </label>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-800/80">
              <div className="p-4">
                <p className="text-xs text-slate-400">{isEn ? 'In common' : 'En commun'}</p>
                <p className="font-mono text-2xl font-semibold text-emerald-400 tabular-nums mt-1">
                  {filteredDiff.common.length}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-400">
                  {isEn ? 'Missing on your PC' : 'Manquants chez vous'}
                </p>
                <p className="font-mono text-2xl font-semibold text-sky-400 tabular-nums mt-1">
                  {filteredDiff.missingLocal.length}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-400">
                  {isEn ? `Missing for ${result.friendName}` : `Manquants chez ${result.friendName}`}
                </p>
                <p className="font-mono text-2xl font-semibold text-slate-100 tabular-nums mt-1">
                  {filteredDiff.missingRemote.length}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-400">
                  {isEn ? 'Version conflicts' : 'Versions différentes'}
                </p>
                <p className="font-mono text-2xl font-semibold text-amber-400 tabular-nums mt-1">
                  {filteredDiff.versionConflicts.length}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-400">
                  {isEn ? 'Duplicates detected' : 'Doublons détectés'}
                </p>
                <p className="font-mono text-2xl font-semibold text-red-400 tabular-nums mt-1">
                  {result.localDuplicates.length + result.remoteDuplicates.length}
                </p>
              </div>
            </div>

            {/* Primary Direct P2P Mod Transfer Bar */}
            <div className="px-5 py-4 bg-[#0E1420] border-t border-slate-800/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-slate-100">
                    {isEn
                      ? `Direct transfer from ${result.friendName}'s PC (no Nexus required)`
                      : `Transfert direct depuis le PC de ${result.friendName} (sans passer par Nexus)`}
                  </div>
                  <p className="text-slate-400">
                    {isEn ? (
                      <>
                        Automatically copies missing mods ({smartPullItems.missingCount}) and{' '}
                        <span className="text-amber-300 font-medium">more recently downloaded</span>{' '}
                        versions from {result.friendName} ({smartPullItems.newerConflictsCount}) straight
                        into your <span className="font-mono text-slate-300">Vortex\downloads</span>{' '}
                        folder.
                        {smartPullItems.localNewerCount > 0 && (
                          <span className="text-emerald-400">
                            {' '}
                            ({smartPullItems.localNewerCount} conflict(s) skipped because your version is
                            already newer)
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        Copie automatiquement les mods manquants ({smartPullItems.missingCount}) et les
                        versions{' '}
                        <span className="text-amber-300 font-medium">téléchargées plus récemment</span>{' '}
                        chez {result.friendName} ({smartPullItems.newerConflictsCount}) directement dans
                        votre dossier <span className="font-mono text-slate-300">Vortex\downloads</span>.
                        {smartPullItems.localNewerCount > 0 && (
                          <span className="text-emerald-400">
                            {' '}
                            ({smartPullItems.localNewerCount} conflit(s) ignoré(s) car votre version est
                            déjà plus récente)
                          </span>
                        )}
                      </>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {p2pBatchState?.active ? (
                    <button
                      type="button"
                      onClick={onCancelBatch}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-semibold text-xs transition-colors whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      {isEn ? 'Stop' : 'Arrêter'} ({p2pBatchState.completed}/{p2pBatchState.total})
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!resultFriendOnline || smartPullItems.items.length === 0}
                      onClick={() =>
                        void onPullBatchFromFriend({
                          friendPeerId: result.friendPeerId,
                          friendName: result.friendName,
                          gameId: result.gameId,
                          nexusDomain: result.nexusDomain,
                          items: smartPullItems.items,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isEn
                        ? `Download all from ${result.friendName} (${smartPullItems.items.length})`
                        : `Tout télécharger depuis ${result.friendName} (${smartPullItems.items.length})`}
                    </button>
                  )}

                  {hasNativeDownloads && completedDownloadsCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void window.vortexNative?.openVortexDownloadsFolder?.(
                          result.gameId,
                          result.nexusDomain,
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-semibold text-xs transition-colors whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {isEn
                        ? `Open Vortex Downloads (${completedDownloadsCount})`
                        : `Ouvrir Vortex Downloads (${completedDownloadsCount})`}
                    </button>
                  )}
                </div>
              </div>

              {/* Active batch progress bar */}
              {p2pBatchState?.active && (
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-sky-500/35 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 flex items-center gap-2 min-w-0 truncate">
                      <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                      <span className="truncate">
                        {isEn ? 'Receiving from' : 'Réception depuis'}{' '}
                        <strong>{result.friendName}</strong> :{' '}
                        <span className="text-sky-300">{p2pBatchState.currentModName}</span>
                      </span>
                    </span>
                    <span className="font-mono text-slate-300 tabular-nums shrink-0">
                      {p2pBatchState.completed + p2pBatchState.failed} / {p2pBatchState.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{
                        width: `${Math.max(
                          6,
                          Math.round(
                            ((p2pBatchState.completed + p2pBatchState.failed) /
                              Math.max(1, p2pBatchState.total)) *
                              100,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Secondary Nexus Sync Pack fallback links */}
              <div className="pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>
                  {isEn ? (
                    <>
                      Offline fallback (Nexus / Vortex <span className="font-mono">nxm://</span> links):
                    </>
                  ) : (
                    <>
                      Alternative hors-ligne (liens Nexus / Vortex{' '}
                      <span className="font-mono">nxm://</span>) :
                    </>
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={generatingPack || localSyncItems.length === 0}
                    onClick={() =>
                      onGenerateSyncPack({
                        directionLabel: isEn
                          ? `Install on your PC to match ${result.friendName}`
                          : `À installer chez vous pour rejoindre ${result.friendName}`,
                        mods: localSyncItems,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700/80 text-slate-200 font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
                  >
                    <ArrowDownToLine className="w-3 h-3 text-amber-400" />
                    {isEn
                      ? `Nexus link for my PC (${localSyncItems.length})`
                      : `Lien Nexus pour mon PC (${localSyncItems.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={generatingPack || friendSyncItems.length === 0}
                    onClick={() =>
                      onGenerateSyncPack({
                        directionLabel: isEn
                          ? `Install on ${result.friendName}'s PC to match yours`
                          : `À installer chez ${result.friendName} pour vous rejoindre`,
                        mods: friendSyncItems,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700/80 text-slate-200 font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
                  >
                    <ArrowUpFromLine className="w-3 h-3 text-amber-400" />
                    {isEn
                      ? `Link for ${result.friendName} (${friendSyncItems.length})`
                      : `Lien pour ${result.friendName} (${friendSyncItems.length})`}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Diff Sub-tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800/80 w-fit">
            {(
              [
                ['all', isEn ? 'Full overview' : 'Vue complète'],
                [
                  'missing-local',
                  isEn
                    ? `Missing for you (${filteredDiff.missingLocal.length})`
                    : `Manquants chez vous (${filteredDiff.missingLocal.length})`,
                ],
                [
                  'missing-remote',
                  isEn
                    ? `Missing for ${result.friendName} (${filteredDiff.missingRemote.length})`
                    : `Manquants chez ${result.friendName} (${filteredDiff.missingRemote.length})`,
                ],
                [
                  'conflicts',
                  isEn
                    ? `Version conflicts (${filteredDiff.versionConflicts.length})`
                    : `Conflits version (${filteredDiff.versionConflicts.length})`,
                ],
                [
                  'common',
                  isEn
                    ? `In common (${filteredDiff.common.length})`
                    : `En commun (${filteredDiff.common.length})`,
                ],
                [
                  'duplicates',
                  isEn
                    ? `Duplicates (${result.localDuplicates.length + result.remoteDuplicates.length})`
                    : `Doublons (${result.localDuplicates.length + result.remoteDuplicates.length})`,
                ],
              ] as Array<[DiffSubTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === id
                    ? 'bg-[#1D283D] text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Diff Tables */}
          <div className="space-y-5">
            {/* Version Conflicts */}
            {(subTab === 'all' || subTab === 'conflicts') &&
              (filteredDiff.versionConflicts.length > 0 || dismissedConflicts.length > 0) && (
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0E1420] flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-amber-400">
                      {isEn
                        ? `Version conflicts (${filteredDiff.versionConflicts.length})`
                        : `Conflits de version (${filteredDiff.versionConflicts.length})`}
                    </h3>
                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      <span>
                        {isEn
                          ? 'Newest version automatically detected by download date'
                          : 'Version la plus récente détectée automatiquement par date de téléchargement'}
                      </span>
                      {dismissedConflicts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setDismissedConflicts([])}
                          className="text-amber-400 hover:text-amber-300 underline underline-offset-4"
                        >
                          {isEn
                            ? `Restore ${dismissedConflicts.length} dismissed`
                            : `Rétablir ${dismissedConflicts.length} ignoré(s)`}
                        </button>
                      )}
                    </div>
                  </div>
                  {filteredDiff.versionConflicts.length > 0 && (
                    <table className="w-full text-left border-collapse text-xs">
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredDiff.versionConflicts.map((c) => {
                          const cmp = compareModsByDownloadDate(c.localMod, c.remoteMod);
                          const localDate = formatDownloadDate(cmp.localDownloadedAt);
                          const remoteDate = formatDownloadDate(cmp.remoteDownloadedAt);
                          const friendIsNewer = cmp.newestSide === 'remote';
                          const localIsNewer = cmp.newestSide === 'local';

                          return (
                            <tr key={c.key} className="hover:bg-[#161F30]/60">
                              <td className="py-3 pl-5 pr-3 font-medium text-slate-100">
                                {c.localMod.name}
                                <span className="block text-[11px] font-normal text-slate-500">
                                  {getCategoryLabel(c.localMod.category, lang)} ·{' '}
                                  {c.localMod.syncScope === 'coop-required'
                                    ? isEn
                                      ? 'Co-op required'
                                      : 'Coop requis'
                                    : 'Client-side'}
                                </span>
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-slate-300">
                                <div>
                                  {isEn ? 'You:' : 'Vous :'}{' '}
                                  <span className="text-slate-100">
                                    {formatModVersion(c.localMod.version, c.localMod.versionUnknown)}
                                  </span>
                                </div>
                                <div className="text-[11px] font-sans mt-0.5">
                                  {localDate && (
                                    <span className="text-slate-500">DL: {localDate}</span>
                                  )}
                                  {localIsNewer && (
                                    <span className="text-emerald-400 font-medium">
                                      {localDate ? ' · ' : ''}
                                      {isEn ? 'Newer' : 'Plus récent'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-slate-300">
                                <div>
                                  {result.friendName}:{' '}
                                  <span className="text-amber-400">
                                    {formatModVersion(c.remoteMod.version, c.remoteMod.versionUnknown)}
                                  </span>
                                </div>
                                <div className="text-[11px] font-sans mt-0.5">
                                  {remoteDate && (
                                    <span className="text-slate-500">DL: {remoteDate}</span>
                                  )}
                                  {friendIsNewer && (
                                    <span className="text-amber-400 font-medium">
                                      {remoteDate ? ' · ' : ''}
                                      {isEn ? 'Newer' : 'Plus récent'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2.5">
                                  {renderP2PRowAction(
                                    c.remoteMod,
                                    `conflict:${c.key}`,
                                    !localIsNewer,
                                    localIsNewer
                                      ? isEn
                                        ? `Get ${result.friendName}'s copy`
                                        : `Prendre celle de ${result.friendName}`
                                      : isEn
                                        ? 'Get newer (P2P)'
                                        : 'Prendre plus récente (P2P)',
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDismissedConflicts((prev) =>
                                        prev.includes(c.key) ? prev : [...prev, c.key],
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 transition-colors"
                                  >
                                    <Check className="w-3 h-3" />
                                    {isEn ? 'Looks good' : 'Tout est bon'}
                                  </button>
                                  <a
                                    href={buildNexusModUrl(result.nexusDomain, c.remoteMod)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-300 font-medium"
                                    title={isEn ? 'Open on Nexus (fallback)' : 'Ouvrir sur Nexus (secours)'}
                                  >
                                    Nexus
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

            {/* Missing Local */}
            {(subTab === 'all' || subTab === 'missing-local') &&
              filteredDiff.missingLocal.length > 0 && (
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0E1420] flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-sky-400">
                      {isEn
                        ? `Missing on your PC (${filteredDiff.missingLocal.length})`
                        : `Manquants chez vous (${filteredDiff.missingLocal.length})`}
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      {isEn
                        ? `Pull them directly from ${result.friendName}'s PC into your Vortex`
                        : `Récupérez-les directement depuis le PC de ${result.friendName} dans votre Vortex`}
                    </span>
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredDiff.missingLocal.map((m) => {
                        const nxm = buildVortexNxmLink(result.nexusDomain, m);
                        const dlDate = formatDownloadDate(m.downloadedAt);
                        return (
                          <tr key={m.id} className="hover:bg-[#161F30]/60">
                            <td className="py-3 pl-5 pr-3 font-medium text-slate-100">
                              {m.name}
                              <span className="block text-[11px] font-normal text-slate-500">
                                {getCategoryLabel(m.category, lang)} ·{' '}
                                {m.syncScope === 'coop-required'
                                  ? isEn
                                    ? 'Co-op required'
                                    : 'Coop requis'
                                  : 'Client-side'}
                                {m.fileSizeBytes ? ` · ${formatFileSize(m.fileSizeBytes, lang)}` : ''}
                                {dlDate ? ` · DL ${dlDate}` : ''}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-300">
                              {formatModVersion(m.version, m.versionUnknown)}
                            </td>
                            <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2.5">
                                {renderP2PRowAction(m, `missing:${m.id}`, true)}
                                {nxm && (
                                  <a
                                    href={nxm}
                                    className="text-slate-400 hover:text-amber-300 font-medium"
                                    title={isEn ? 'Open in Vortex via Nexus' : 'Ouvrir dans Vortex via Nexus'}
                                  >
                                    nxm
                                  </a>
                                )}
                                <a
                                  href={buildNexusModUrl(result.nexusDomain, m)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-slate-400 hover:text-white font-medium"
                                  title={isEn ? 'Open Nexus page (fallback)' : 'Ouvrir la page Nexus (secours)'}
                                >
                                  Nexus
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

            {/* Missing Remote */}
            {(subTab === 'all' || subTab === 'missing-remote') &&
              filteredDiff.missingRemote.length > 0 && (
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0E1420] flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-200">
                      {isEn
                        ? `Only on your PC — Missing for ${result.friendName} (${filteredDiff.missingRemote.length})`
                        : `Uniquement chez vous — Manquants chez ${result.friendName} (${filteredDiff.missingRemote.length})`}
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      {isEn
                        ? `${result.friendName} can download them straight from your PC on their screen`
                        : `${result.friendName} peut les télécharger directement depuis votre PC sur son écran`}
                    </span>
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredDiff.missingRemote.map((m) => (
                        <tr key={m.id} className="hover:bg-[#161F30]/60">
                          <td className="py-3 pl-5 pr-3 font-medium text-slate-100">
                            {m.name}
                            <span className="block text-[11px] font-normal text-slate-500">
                              {getCategoryLabel(m.category, lang)} ·{' '}
                              {m.syncScope === 'coop-required'
                                ? isEn
                                  ? 'Co-op required'
                                  : 'Coop requis'
                                : 'Client-side'}
                              {formatDownloadDate(m.downloadedAt)
                                ? ` · DL ${formatDownloadDate(m.downloadedAt)}`
                                : ''}
                            </span>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-slate-300">
                            {formatModVersion(m.version, m.versionUnknown)}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            <a
                              href={buildNexusModUrl(result.nexusDomain, m)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-400"
                            >
                              Nexus
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

            {/* Common Mods */}
            {(subTab === 'all' || subTab === 'common') && filteredDiff.common.length > 0 && (
              <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0E1420] flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-emerald-400">
                    {isEn
                      ? `Identical common mods (${filteredDiff.common.length})`
                      : `Mods en commun identiques (${filteredDiff.common.length})`}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    {isEn ? 'Synced and ready' : 'Synchronisés et prêts'}
                  </span>
                </div>
                <table className="w-full text-left border-collapse text-xs">
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredDiff.common.map(({ local }) => (
                      <tr key={local.id} className="hover:bg-[#161F30]/60">
                        <td className="py-2.5 pl-5 pr-3 font-medium text-slate-200">
                          {local.name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {getCategoryLabel(local.category, lang)}
                        </td>
                        <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums text-emerald-400">
                          {formatModVersion(local.version, local.versionUnknown)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Duplicates detected during comparison */}
            {(subTab === 'all' || subTab === 'duplicates') &&
              (result.localDuplicates.length > 0 || result.remoteDuplicates.length > 0) && (
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0E1420] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h3 className="text-xs font-semibold text-amber-400">
                      {isEn
                        ? 'Duplicates detected during comparison'
                        : 'Doublons détectés lors de la comparaison'}
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-800/70 text-xs">
                    {result.localDuplicates.map((d) => (
                      <div key={`loc-${d.id}`} className="px-5 py-3.5 space-y-1">
                        <p className="font-medium text-slate-100">
                          {isEn ? 'On your PC' : 'Chez vous'} · {d.reasonLabel}
                        </p>
                        <p className="text-slate-400">{d.detail}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {d.mods
                            .map((m) => `${m.name} (${formatModVersion(m.version, m.versionUnknown)})`)
                            .join('  /  ')}
                        </p>
                      </div>
                    ))}
                    {result.remoteDuplicates.map((d) => (
                      <div key={`rem-${d.id}`} className="px-5 py-3.5 space-y-1">
                        <p className="font-medium text-slate-100">
                          {isEn ? `On ${result.friendName}'s PC` : `Chez ${result.friendName}`} ·{' '}
                          {d.reasonLabel}
                        </p>
                        <p className="text-slate-400">{d.detail}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {d.mods
                            .map((m) => `${m.name} (${formatModVersion(m.version, m.versionUnknown)})`)
                            .join('  /  ')}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {/* Fully synced state */}
            {filteredDiff.missingLocal.length === 0 &&
              filteredDiff.missingRemote.length === 0 &&
              filteredDiff.versionConflicts.length === 0 && (
                <div className="bg-[#111827] border border-emerald-500/30 rounded-xl p-8 text-center space-y-2">
                  <Check className="w-8 h-8 text-emerald-400 mx-auto" />
                  <h3 className="font-display text-base font-bold text-slate-100">
                    {isEn ? '100% synced setups!' : 'Installations 100 % synchronisées'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {isEn
                      ? `You and ${result.friendName} have the exact same mods for this filter. You are ready to launch ${result.gameName}!`
                      : `Vous et ${result.friendName} avez exactement les mêmes mods pour ce filtre. Vous pouvez lancer ${result.gameName}.`}
                  </p>
                </div>
              )}
          </div>
        </div>
      ) : (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-12 text-center space-y-3">
          <Link2 className="w-9 h-9 text-slate-600 mx-auto" />
          <h3 className="font-display text-base font-bold text-slate-100">
            {isEn
              ? 'Ready for a mutual P2P comparison'
              : 'Prêt pour une comparaison P2P mutuelle'}
          </h3>
          <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
            {isEn
              ? 'Choose your online friend above and click "Request comparison". Your friend will get an instant invite and must accept before both mod lists are compared.'
              : 'Choisissez votre amie en ligne ci-dessus puis cliquez sur « Demander une comparaison ». Votre amie recevra une invitation instantanée et devra l’accepter avant que les deux listes ne soient comparées.'}
          </p>
        </div>
      )}
    </div>
  );
}

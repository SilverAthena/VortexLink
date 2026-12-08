import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FolderPlus,
  FolderSync,
  GitCompareArrows,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import { getCategoryLabel, getGameCoopNote, getParticularityFilters } from '../data/games';
import type {
  DuplicateGroup,
  FriendPeer,
  GameProfile,
  ParticularityFilter,
  VortexMod,
} from '../types/vortex';
import {
  buildNexusModUrl,
  filterModsByParticularity,
  formatFileSize,
  formatModVersion,
  triggerTextDownload,
} from '../utils/vortexParser';

interface ModsLibraryViewProps {
  games: GameProfile[];
  detectedModCounts: Record<string, number>;
  vortexGamesDetected: boolean;
  onRefreshVortexGames?: () => void;
  onAddCustomGame: (rawGameName: string) => void;
  selectedGame: GameProfile;
  onSelectGame: (gameId: string) => void;
  mods: VortexMod[];
  duplicates: DuplicateGroup[];
  particularityFilter: ParticularityFilter;
  onChangeFilter: (filter: ParticularityFilter) => void;
  includeDisabled: boolean;
  onToggleIncludeDisabled: () => void;
  friends: FriendPeer[];
  selectedFriendId: string;
  onSelectFriend: (peerId: string) => void;
  onStartComparison: (friendPeerId: string) => void;
  onOpenVortexModal: () => void;
  onOpenExternalModal?: () => void;
  externalFolders?: string[];
  onRemoveExternalFolder?: (folderPath: string) => void;
  onJumpToGuard?: () => void;
  onToggleModEnabled: (modId: string) => void;
  onToggleModScope: (modId: string) => void;
  onDeleteMod: (modId: string) => void;
  onJumpToDuplicates: () => void;
  onJumpToFriends: () => void;
}

export function ModsLibraryView({
  games,
  detectedModCounts,
  vortexGamesDetected,
  onRefreshVortexGames,
  onAddCustomGame,
  selectedGame,
  onSelectGame,
  mods,
  duplicates,
  particularityFilter,
  onChangeFilter,
  includeDisabled,
  onToggleIncludeDisabled,
  friends,
  selectedFriendId,
  onSelectFriend,
  onStartComparison,
  onOpenVortexModal,
  onOpenExternalModal,
  externalFolders = [],
  onRemoveExternalFolder,
  onJumpToGuard,
  onToggleModEnabled,
  onToggleModScope,
  onDeleteMod,
  onJumpToDuplicates,
  onJumpToFriends,
}: ModsLibraryViewProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;
  const filters = useMemo(() => getParticularityFilters(lang), [lang]);

  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'vortex' | 'external'>('all');
  const [addingGame, setAddingGame] = useState(false);
  const [newGameInput, setNewGameInput] = useState('');

  const acceptedFriends = friends.filter((f) => f.status === 'accepted');
  const activeFriend =
    acceptedFriends.find((f) => f.peerId === selectedFriendId) || acceptedFriends[0] || null;

  const duplicateModIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of duplicates) {
      for (const m of g.mods) set.add(m.id);
    }
    return set;
  }, [duplicates]);

  const filteredMods = useMemo(() => {
    const byParticularity = filterModsByParticularity(mods, particularityFilter, includeDisabled);
    const byOrigin =
      originFilter === 'all'
        ? byParticularity
        : originFilter === 'external'
          ? byParticularity.filter((m) => m.source === 'external-folder')
          : byParticularity.filter((m) => m.source !== 'external-folder');
    const q = search.trim().toLowerCase();
    if (!q) return byOrigin;
    return byOrigin.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.author.toLowerCase().includes(q) ||
        (m.nexusModId && m.nexusModId.includes(q)) ||
        (m.fileName && m.fileName.toLowerCase().includes(q)) ||
        (m.plugins && m.plugins.some((p) => p.toLowerCase().includes(q))),
    );
  }, [mods, particularityFilter, includeDisabled, originFilter, search]);

  const coopCount = mods.filter((m) => m.syncScope === 'coop-required').length;
  const clientCount = mods.filter((m) => m.syncScope === 'client-only').length;
  const enabledCount = mods.filter((m) => m.enabled).length;
  const externalCount = mods.filter((m) => m.source === 'external-folder').length;
  const vortexCount = mods.length - externalCount;
  const coopNote = getGameCoopNote(selectedGame, lang);

  const handleExportCurrentJson = () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        gameId: selectedGame.id,
        gameName: selectedGame.name,
        mods,
      },
      null,
      2,
    );
    triggerTextDownload(`vortexlink-${selectedGame.id}-mods.json`, payload, 'application/json');
  };

  return (
    <div className="space-y-6">
      {/* Game & P2P Comparison Action Bar */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-end gap-4 flex-1">
            <div className="min-w-[260px]">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="game-select"
                  className="block text-xs font-medium text-slate-400"
                >
                  {vortexGamesDetected
                    ? isEn
                      ? `Detected games (${games.length})`
                      : `Jeux détectés (${games.length})`
                    : isEn
                      ? 'Game (Vortex & Outside Vortex)'
                      : 'Jeu (Vortex & Hors Vortex)'}
                </label>
                <div className="flex items-center gap-2">
                  {onRefreshVortexGames && (
                    <button
                      type="button"
                      onClick={onRefreshVortexGames}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-amber-400 transition-colors"
                      title={
                        isEn
                          ? 'Rescan games installed in Vortex'
                          : 'Re-scanner les jeux installés dans Vortex'
                      }
                    >
                      <RefreshCw className="w-3 h-3" />
                      {isEn ? 'Refresh' : 'Actualiser'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAddingGame((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    {isEn ? 'Other game' : 'Autre jeu'}
                  </button>
                </div>
              </div>
              {addingGame ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newGameInput.trim()) {
                      onAddCustomGame(newGameInput.trim());
                      setNewGameInput('');
                      setAddingGame(false);
                    }
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={newGameInput}
                    onChange={(e) => setNewGameInput(e.target.value)}
                    placeholder={
                      isEn
                        ? 'Name or Vortex ID (e.g. thesims4, palworld)'
                        : 'Nom ou ID Vortex (ex: thesims4, palworld)'
                    }
                    autoFocus
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0F17] border border-amber-500/60 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap"
                  >
                    {isEn ? 'Add' : 'Ajouter'}
                  </button>
                </form>
              ) : (
                <select
                  id="game-select"
                  value={selectedGame.id}
                  onChange={(e) => onSelectGame(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm font-medium text-slate-100 focus:outline-none focus:border-amber-500/70"
                >
                  {games.map((g) => {
                    const count = detectedModCounts[g.id];
                    return (
                      <option key={g.id} value={g.id}>
                        {g.name}
                        {typeof count === 'number' && count > 0 ? ` (${count} mods)` : ''}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            <div className="flex-1 min-w-[240px]">
              <label
                htmlFor="friend-compare-select"
                className="block text-xs font-medium text-slate-400 mb-1.5"
              >
                {isEn ? 'Friend to compare (private list)' : 'Amie à comparer (liste privée)'}
              </label>
              <div className="flex items-center gap-2">
                {acceptedFriends.length > 0 ? (
                  <>
                    <select
                      id="friend-compare-select"
                      value={activeFriend?.peerId || ''}
                      onChange={(e) => onSelectFriend(e.target.value)}
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                    >
                      {acceptedFriends.map((f) => (
                        <option key={f.peerId} value={f.peerId}>
                          {f.nickname} — {f.online ? (isEn ? 'Online' : 'En ligne') : isEn ? 'Offline' : 'Hors ligne'}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!activeFriend || !activeFriend.online || mods.length === 0}
                      onClick={() => activeFriend && onStartComparison(activeFriend.peerId)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors disabled:opacity-40 disabled:hover:bg-amber-500 whitespace-nowrap shrink-0"
                    >
                      <GitCompareArrows className="w-4 h-4" />
                      {isEn ? 'Compare' : 'Comparer'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onJumpToFriends}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                  >
                    {isEn
                      ? "Add a friend's Peer ID to compare"
                      : 'Ajouter le Peer ID d’une amie pour comparer'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Clean unboxed summary stats strip */}
        <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-slate-400">
            <span>
              {isEn ? 'Total:' : 'Total :'}{' '}
              <strong className="font-mono tabular-nums text-slate-100">{mods.length}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span>
              {isEn ? 'Enabled:' : 'Activés :'}{' '}
              <strong className="font-mono tabular-nums text-emerald-400">{enabledCount}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span>
              {isEn ? 'Co-op required:' : 'Coop requis :'}{' '}
              <strong className="font-mono tabular-nums text-slate-100">{coopCount}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span>
              Client-side:{' '}
              <strong className="font-mono tabular-nums text-slate-100">{clientCount}</strong>
            </span>
            {externalCount > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-700">·</span>
                <span>
                  {isEn ? 'Outside Vortex:' : 'Hors Vortex :'}{' '}
                  <strong className="font-mono tabular-nums text-sky-400">{externalCount}</strong>
                </span>
              </>
            )}
            {duplicates.length > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-700">·</span>
                <button
                  type="button"
                  onClick={onJumpToDuplicates}
                  className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-medium"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span className="font-mono tabular-nums">{duplicates.length}</span>{' '}
                  {isEn ? 'duplicate(s) detected' : 'doublon(s) détecté(s)'}
                </button>
              </>
            )}
          </div>

          <p className="text-slate-500 max-w-md truncate" title={coopNote}>
            {coopNote}
          </p>
        </div>

        {/* External (Non-Vortex) Folders + Safe Update Shield quick bar */}
        <div className="pt-3 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {onOpenExternalModal && (
              <button
                type="button"
                onClick={onOpenExternalModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#161F30] border border-sky-500/35 text-sky-300 font-medium transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                {isEn ? '+ Outside Vortex Folder' : '+ Dossier hors Vortex'}
              </button>
            )}
            {externalFolders.map((folder) => {
              const shortLabel = folder.split(/[\\/]/).slice(-2).join('\\') || folder;
              return (
                <span
                  key={folder}
                  title={folder}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B0F17] border border-slate-800 text-[11px] font-mono text-slate-300 max-w-[260px]"
                >
                  <span className="truncate">{shortLabel}</span>
                  {onRemoveExternalFolder && (
                    <button
                      type="button"
                      onClick={() => onRemoveExternalFolder(folder)}
                      className="text-slate-500 hover:text-red-400 shrink-0"
                      title={isEn ? 'Unlink folder' : 'Délier ce dossier'}
                      aria-label={isEn ? `Unlink ${shortLabel}` : `Délier ${shortLabel}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>

          {onJumpToGuard && (
            <button
              type="button"
              onClick={onJumpToGuard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {isEn ? 'Safe Update Shield & In-Game Audit' : 'Bouclier MàJ & Vérifier en jeu'}
            </button>
          )}
        </div>
      </section>

      {/* Particularity filter bar + Search */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800/80"
            role="tablist"
            aria-label={isEn ? 'Filter by mod particularity' : 'Filtrer par particularité de mod'}
          >
            {filters.map((f) => {
              const active = particularityFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeFilter(f.id)}
                  title={f.description}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1D283D] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-[#161F30]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {externalCount > 0 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#111827] border border-slate-800/80 text-[11px]">
                <button
                  type="button"
                  onClick={() => setOriginFilter('all')}
                  className={`px-2 py-1 rounded font-medium transition-colors ${
                    originFilter === 'all'
                      ? 'bg-[#1D283D] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {isEn ? 'All' : 'Tous'}
                </button>
                <button
                  type="button"
                  onClick={() => setOriginFilter('vortex')}
                  className={`px-2 py-1 rounded font-medium transition-colors ${
                    originFilter === 'vortex'
                      ? 'bg-[#1D283D] text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Vortex ({vortexCount})
                </button>
                <button
                  type="button"
                  onClick={() => setOriginFilter('external')}
                  className={`px-2 py-1 rounded font-medium transition-colors ${
                    originFilter === 'external'
                      ? 'bg-[#1D283D] text-sky-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {isEn ? 'Outside' : 'Hors Vortex'} ({externalCount})
                </button>
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none px-2">
              <input
                type="checkbox"
                checked={includeDisabled}
                onChange={onToggleIncludeDisabled}
                className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
              />
              {isEn ? 'Include disabled' : 'Inclure désactivés'}
            </label>

            {mods.length > 0 && (
              <button
                type="button"
                onClick={handleExportCurrentJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111827] hover:bg-[#161F30] border border-slate-800 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {isEn ? 'Export JSON' : 'Exporter JSON'}
              </button>
            )}
          </div>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isEn
                ? `Search your ${selectedGame.shortName} mods (name, author, Nexus ID, plugin file)...`
                : `Rechercher parmi vos mods ${selectedGame.shortName} (nom, auteur, ID Nexus, fichier .esp / .pak)...`
            }
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#111827] border border-slate-800/80 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
          />
        </div>
      </section>

      {/* Mods Table or Empty State */}
      {mods.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-12 text-center space-y-4">
          <FolderSync className="w-10 h-10 text-slate-500 mx-auto" />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="font-display text-lg font-bold text-slate-100">
              {isEn
                ? `No mods loaded for ${selectedGame.name}`
                : `Aucun mod chargé pour ${selectedGame.name}`}
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isEn ? (
                <>
                  Connect your PC Vortex folder, scan a non-Vortex mod folder (e.g.{' '}
                  <span className="font-mono text-slate-300">.minecraft\mods</span>, CurseForge,
                  Prism, MO2), or import a file.
                </>
              ) : (
                <>
                  Connectez votre dossier Vortex PC, scannez un dossier de mods hors Vortex (ex :{' '}
                  <span className="font-mono text-slate-300">.minecraft\mods</span>, CurseForge,
                  Prism, MO2) ou importez un fichier.
                </>
              )}
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenVortexModal}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors"
            >
              <FolderSync className="w-4 h-4" />
              {isEn ? 'Connect Vortex' : 'Connecter Vortex'}
            </button>
            {onOpenExternalModal && (
              <button
                type="button"
                onClick={onOpenExternalModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-sky-500/40 text-sky-300 font-semibold text-sm transition-colors"
              >
                <FolderPlus className="w-4 h-4" />
                {isEn ? 'Scan folder outside Vortex' : 'Scanner un dossier hors Vortex'}
              </button>
            )}
          </div>
        </div>
      ) : filteredMods.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-200">
            {isEn ? 'No mods match this filter.' : 'Aucun mod ne correspond à ce filtre.'}
          </p>
          <button
            type="button"
            onClick={() => {
              onChangeFilter('all');
              setOriginFilter('all');
              setSearch('');
            }}
            className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-4"
          >
            {isEn ? 'Reset filters' : 'Réinitialiser les filtres'}
          </button>
        </div>
      ) : (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#0E1420] border-b border-slate-800/90 text-[11px] font-medium text-slate-400">
                <tr>
                  <th className="py-3 pl-5 pr-3 w-12">{isEn ? 'On' : 'Actif'}</th>
                  <th className="py-3 px-3">{isEn ? 'Mod & Metadata' : 'Mod & Métadonnées'}</th>
                  <th className="py-3 px-3">{isEn ? 'Version' : 'Version'}</th>
                  <th className="py-3 px-3">{isEn ? 'Type' : 'Type'}</th>
                  <th className="py-3 px-3">{isEn ? 'Sync Scope' : 'Particularité'}</th>
                  <th className="py-3 px-3 text-right">{isEn ? 'Size' : 'Taille'}</th>
                  <th className="py-3 pl-3 pr-5 text-right">{isEn ? 'Actions' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredMods.map((mod) => {
                  const isDup = duplicateModIds.has(mod.id);
                  const nexusUrl = buildNexusModUrl(selectedGame.nexusDomain, mod);

                  return (
                    <tr
                      key={mod.id}
                      className={`hover:bg-[#161F30]/60 transition-colors ${
                        !mod.enabled ? 'opacity-55' : ''
                      }`}
                    >
                      <td className="py-3 pl-5 pr-3">
                        <input
                          type="checkbox"
                          checked={mod.enabled}
                          onChange={() => onToggleModEnabled(mod.id)}
                          aria-label={
                            isEn ? `Enable or disable ${mod.name}` : `Activer ou désactiver ${mod.name}`
                          }
                          className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-3 max-w-[340px]">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-100 truncate">{mod.name}</span>
                          {isDup && (
                            <button
                              type="button"
                              onClick={onJumpToDuplicates}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 shrink-0"
                              title={
                                isEn
                                  ? 'Duplicate detected — click to inspect'
                                  : 'Doublon détecté — cliquer pour inspecter'
                              }
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                              {isEn ? 'Duplicate' : 'Doublon'}
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {mod.source === 'external-folder' ? (
                            <span
                              className="text-sky-400 font-medium"
                              title={mod.sourceFolder || undefined}
                            >
                              {isEn ? 'Outside Vortex' : 'Hors Vortex'}
                              {mod.loader ? ` (${mod.loader.toUpperCase()})` : ''}
                            </span>
                          ) : (
                            mod.author
                          )}
                          {mod.nexusModId ? ` · Nexus #${mod.nexusModId}` : ''}
                          {mod.plugins && mod.plugins.length > 0 ? ` · ${mod.plugins[0]}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                        {formatModVersion(mod.version, mod.versionUnknown)}
                      </td>
                      <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                        {getCategoryLabel(mod.category, lang)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onToggleModScope(mod.id)}
                          title={
                            isEn
                              ? 'Click to toggle Co-op required / Client-side'
                              : 'Cliquer pour basculer Coop requis / Client-side'
                          }
                          className={`text-xs font-medium hover:underline underline-offset-4 ${
                            mod.syncScope === 'coop-required' ? 'text-sky-400' : 'text-slate-400'
                          }`}
                        >
                          {mod.syncScope === 'coop-required'
                            ? isEn
                              ? 'Co-op required'
                              : 'Coop requis'
                            : 'Client-side'}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {formatFileSize(mod.fileSizeBytes, lang)}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <a
                            href={nexusUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-400 hover:text-amber-400 transition-colors"
                            title={isEn ? 'View on Nexus Mods' : 'Voir sur Nexus Mods'}
                            aria-label={
                              isEn ? `Open ${mod.name} on Nexus Mods` : `Ouvrir ${mod.name} sur Nexus Mods`
                            }
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => onDeleteMod(mod.id)}
                            className="text-slate-500 hover:text-red-400 transition-colors"
                            title={isEn ? 'Delete this mod' : 'Supprimer ce mod'}
                            aria-label={isEn ? `Delete ${mod.name}` : `Supprimer ${mod.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

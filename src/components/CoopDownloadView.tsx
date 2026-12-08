import { useEffect, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Radio,
  RefreshCw,
  Send,
  Upload,
  Users,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type {
  CoopDownloadItem,
  FriendPeer,
  GameProfile,
  ModTransferProgress,
} from '../types/vortex';
import type { VortexRecentDownload } from '../utils/serverConfig';
import { formatFileSize, formatModVersion } from '../utils/vortexParser';

interface CoopDownloadViewProps {
  selectedGame: GameProfile;
  friends: FriendPeer[];
  selectedFriendId: string;
  onSelectFriend: (peerId: string) => void;
  selfPeerId: string;
  items: CoopDownloadItem[];
  modTransfers: Record<string, ModTransferProgress>;
  watchingDownloads: boolean;
  watchedDirPath: string | null;
  onToggleWatchDownloads: (friendPeerId: string) => Promise<void>;
  onPickAndShareArchive: (friendPeerId: string) => Promise<void>;
  onShareRecentDownload: (friendPeerId: string, file: VortexRecentDownload) => Promise<void>;
  onShareModLink: (friendPeerId: string, rawUrl: string, customTitle?: string) => void;
  onPullCoopItem: (item: CoopDownloadItem) => Promise<void>;
}

export function CoopDownloadView({
  selectedGame,
  friends,
  selectedFriendId,
  onSelectFriend,
  selfPeerId,
  items,
  modTransfers,
  watchingDownloads,
  watchedDirPath,
  onToggleWatchDownloads,
  onPickAndShareArchive,
  onShareRecentDownload,
  onShareModLink,
  onPullCoopItem,
}: CoopDownloadViewProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;

  const [recentDownloads, setRecentDownloads] = useState<VortexRecentDownload[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [sharingArchive, setSharingArchive] = useState(false);

  const acceptedFriends = friends.filter((f) => f.status === 'accepted');
  const activeFriend =
    acceptedFriends.find((f) => f.peerId === selectedFriendId) || acceptedFriends[0] || null;
  const isDesktop = typeof window !== 'undefined' && Boolean(window.vortexNative?.listRecentVortexDownloads);

  const loadRecentDownloads = async () => {
    if (!window.vortexNative?.listRecentVortexDownloads) return;
    setLoadingRecent(true);
    try {
      const res = await window.vortexNative.listRecentVortexDownloads(
        selectedGame.id,
        selectedGame.nexusDomain,
      );
      if (res.ok && Array.isArray(res.files)) {
        setRecentDownloads(res.files);
      }
    } finally {
      setLoadingRecent(false);
    }
  };

  useEffect(() => {
    void loadRecentDownloads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGame.id, selectedGame.nexusDomain]);

  const handlePickFile = async () => {
    if (!activeFriend) return;
    setSharingArchive(true);
    try {
      await onPickAndShareArchive(activeFriend.peerId);
      await loadRecentDownloads();
    } finally {
      setSharingArchive(false);
    }
  };

  const handleSubmitLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFriend) return;
    const cleaned = linkUrl.trim();
    if (!/^https?:\/\//i.test(cleaned) && !/^nxm:\/\//i.test(cleaned)) return;
    onShareModLink(activeFriend.peerId, cleaned, linkTitle.trim() || undefined);
    setLinkUrl('');
    setLinkTitle('');
  };

  const gameItems = items.filter((item) => item.gameId === selectedGame.id);

  return (
    <div className="space-y-6">
      {/* Header / Mode explanation */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-slate-100 flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-400" />
              {isEn
                ? `Download Mods Together — ${selectedGame.name}`
                : `Télécharger des mods ensemble — ${selectedGame.name}`}
            </h2>
            <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
              {isEn
                ? 'One person downloads a mod once (via Vortex or browser), and VortexLink automatically sends the exact archive over P2P into both PCs’ Vortex Downloads folder.'
                : 'Une seule personne télécharge le mod (via Vortex ou le navigateur), et VortexLink envoie automatiquement la même archive en P2P dans le dossier Vortex Downloads des deux PC.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={activeFriend?.peerId || ''}
              onChange={(e) => onSelectFriend(e.target.value)}
              disabled={acceptedFriends.length === 0}
              className="px-3.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-medium text-slate-100 focus:outline-none focus:border-amber-500/70 disabled:opacity-50"
            >
              {acceptedFriends.length === 0 ? (
                <option value="">{isEn ? 'No friend added' : 'Aucun ami ajouté'}</option>
              ) : (
                acceptedFriends.map((f) => (
                  <option key={f.peerId} value={f.peerId}>
                    {f.nickname} ({f.online ? (isEn ? 'Online' : 'En ligne') : isEn ? 'Offline' : 'Hors ligne'})
                  </option>
                ))
              )}
            </select>

            {isDesktop && (
              <button
                type="button"
                onClick={() =>
                  void window.vortexNative?.openVortexDownloadsFolder?.(
                    selectedGame.id,
                    selectedGame.nexusDomain,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                {isEn ? 'Open Vortex Downloads' : 'Ouvrir Vortex Downloads'}
              </button>
            )}
          </div>
        </div>

        {/* Auto-Watch Vortex Downloads Banner (Desktop .exe) */}
        <div className="p-4 rounded-xl bg-[#0E1420] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Radio
                className={`w-4 h-4 ${
                  watchingDownloads ? 'text-emerald-400 animate-pulse' : 'text-slate-400'
                }`}
              />
              <span>
                {isEn
                  ? 'Live Vortex Downloads Sync (Auto-Send to Both PCs)'
                  : 'Surveillance automatique de Vortex Downloads (Envoi auto chez les deux)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {watchingDownloads
                ? isEn
                  ? `Active on ${watchedDirPath || 'Vortex Downloads'}: every new mod you download for ${selectedGame.shortName} is automatically pushed to ${activeFriend?.nickname || 'your friend'}’s Vortex.`
                  : `Actif sur ${watchedDirPath || 'Vortex Downloads'} : chaque nouveau mod que vous téléchargez pour ${selectedGame.shortName} est envoyé automatiquement dans le Vortex de ${activeFriend?.nickname || 'votre amie'}.`
                : isEn
                  ? 'Enable this before downloading mods on Nexus Mods with Vortex. As soon as a download finishes on your PC, your friend receives it automatically too.'
                  : 'Activez cette option avant de télécharger des mods sur Nexus avec Vortex. Dès qu’un téléchargement se termine sur votre PC, votre amie le reçoit automatiquement aussi.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!isDesktop || !activeFriend || !activeFriend.online}
              onClick={() => activeFriend && void onToggleWatchDownloads(activeFriend.peerId)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-xs transition-colors whitespace-nowrap disabled:opacity-40 ${
                watchingDownloads
                  ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              {watchingDownloads
                ? isEn
                  ? 'Stop live sync'
                  : 'Arrêter l’envoi auto'
                : isEn
                  ? 'Start live sync'
                  : 'Activer l’envoi auto'}
            </button>

            <button
              type="button"
              disabled={!isDesktop || !activeFriend || !activeFriend.online || sharingArchive}
              onClick={() => void handlePickFile()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-slate-200 font-medium text-xs transition-colors whitespace-nowrap disabled:opacity-40"
            >
              {sharingArchive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-amber-400" />
              )}
              {isEn ? 'Pick archive for both' : 'Envoyer un fichier aux deux'}
            </button>
          </div>
        </div>

        {!isDesktop && (
          <p className="text-[11px] text-amber-400/90">
            {isEn
              ? 'Automatic file transfer into Vortex Downloads works directly inside the VortexLink extension in Vortex. In web preview you can still share mod links below.'
              : 'L’envoi direct des archives dans Vortex Downloads fonctionne directement depuis l’extension VortexLink dans Vortex. Dans le navigateur vous pouvez quand même partager des liens ci-dessous.'}
          </p>
        )}

        {/* Quick Share Nexus / Direct Mod Link */}
        <form onSubmit={handleSubmitLink} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-1">
          <div className="md:col-span-6 relative">
            <Link2 className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder={
                isEn
                  ? 'Paste a Nexus Mods or mod link (https://www.nexusmods.com/...)'
                  : 'Coller un lien Nexus Mods ou de mod (https://www.nexusmods.com/...)'
              }
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>
          <input
            type="text"
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
            placeholder={isEn ? 'Optional mod name' : 'Nom du mod (optionnel)'}
            className="md:col-span-4 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
          />
          <button
            type="submit"
            disabled={!activeFriend || !activeFriend.online || !linkUrl.trim()}
            className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-semibold text-amber-400 transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {isEn ? 'Share link' : 'Partager'}
          </button>
        </form>
      </section>

      {/* Shared Co-op Queue */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 bg-[#0E1420] flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-200">
            {isEn
              ? `Shared Co-op Downloads Queue (${gameItems.length})`
              : `File de téléchargements partagés (${gameItems.length})`}
          </h3>
          <span className="text-[11px] text-slate-500">
            {prefs.autoReceiveCoopDownloads
              ? isEn
                ? 'Auto-receive into Vortex enabled'
                : 'Réception automatique dans Vortex activée'
              : isEn
                ? 'Manual receive mode (toggle in Settings)'
                : 'Mode réception manuelle (modifiable dans Paramètres)'}
          </span>
        </div>

        {gameItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {isEn
              ? 'No shared downloads yet for this game. Enable Live Sync or pick an archive below to send it to both PCs.'
              : 'Aucun téléchargement partagé pour ce jeu. Activez l’envoi auto ou choisissez une archive ci-dessous pour l’installer chez les deux.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {gameItems.map((item) => {
              const isOrigin = item.originPeerId === selfPeerId;
              const tr = item.transferId ? modTransfers[item.transferId] : undefined;
              const pct =
                tr && tr.totalChunks > 0
                  ? Math.min(100, Math.round((tr.receivedChunks / tr.totalChunks) * 100))
                  : 0;

              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#161F30]/50"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {item.modName}
                      </span>
                      {item.version && (
                        <span className="font-mono text-[11px] text-amber-400">
                          {formatModVersion(item.version)}
                        </span>
                      )}
                      {item.sizeBytes ? (
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatFileSize(item.sizeBytes, lang)}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      {isOrigin
                        ? isEn
                          ? `Sent by you → ${item.targetName}`
                          : `Envoyé par vous → ${item.targetName}`
                        : isEn
                          ? `Shared by ${item.originName}`
                          : `Partagé par ${item.originName}`}
                      {item.archiveName ? ` · ${item.archiveName}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
                    {/* Status badge */}
                    {isOrigin ? (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                          item.remoteStatus === 'received'
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : item.remoteStatus === 'sending'
                              ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                              : item.remoteStatus === 'error'
                                ? 'bg-red-500/15 border-red-500/35 text-red-300'
                                : 'bg-slate-800/80 border-slate-700 text-slate-300'
                        }`}
                      >
                        {item.remoteStatus === 'received' && <Check className="w-3 h-3" />}
                        {item.remoteStatus === 'sending' && <Loader2 className="w-3 h-3 animate-spin" />}
                        {item.remoteStatus === 'received'
                          ? isEn
                            ? `Installed on both PCs`
                            : `Reçu chez les deux !`
                          : item.remoteStatus === 'sending'
                            ? isEn
                              ? `Sending to ${item.targetName}...`
                              : `Envoi vers ${item.targetName}...`
                            : item.remoteStatus === 'error'
                              ? item.error || (isEn ? 'Error' : 'Erreur')
                              : isEn
                                ? `Waiting for ${item.targetName}`
                                : `En attente de ${item.targetName}`}
                      </span>
                    ) : item.localStatus === 'saved' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300">
                        <Check className="w-3 h-3" />
                        {isEn ? 'Saved in Vortex' : 'Reçu dans Vortex'}
                      </span>
                    ) : item.localStatus === 'downloading' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-500/35 text-[11px] font-mono text-sky-300">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {pct > 0 ? `${pct}%` : isEn ? 'Downloading...' : 'Réception...'}
                      </span>
                    ) : item.archiveName ? (
                      <button
                        type="button"
                        onClick={() => void onPullCoopItem(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] transition-colors"
                      >
                        <Download className="w-3 h-3" />
                        {isEn ? 'Download into Vortex' : 'Télécharger dans Vortex'}
                      </button>
                    ) : null}

                    {item.url && /^https?:\/\//i.test(item.url) && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-[11px] text-slate-300 hover:text-amber-300"
                      >
                        {isEn ? 'Open link' : 'Ouvrir'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Vortex Downloads on this PC — 1-click push to friend */}
      {isDesktop && (
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 bg-[#0E1420] flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-200">
              {isEn
                ? `Your Recent Vortex Downloads (${recentDownloads.length})`
                : `Vos téléchargements Vortex récents (${recentDownloads.length})`}
            </h3>
            <button
              type="button"
              onClick={() => void loadRecentDownloads()}
              disabled={loadingRecent}
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-amber-400 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${loadingRecent ? 'animate-spin' : ''}`} />
              {isEn ? 'Refresh' : 'Actualiser'}
            </button>
          </div>

          {recentDownloads.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {isEn
                ? `No archives found yet in Vortex\\downloads\\${selectedGame.id}.`
                : `Aucune archive trouvée pour l’instant dans Vortex\\downloads\\${selectedGame.id}.`}
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-[340px] overflow-y-auto">
              {recentDownloads.map((file) => (
                <div
                  key={file.filePath}
                  className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#161F30]/50 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-100 truncate">{file.modName}</p>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {file.fileName} · {formatFileSize(file.sizeBytes, lang)}
                      {file.version ? ` · ${formatModVersion(file.version)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!activeFriend || !activeFriend.online}
                    onClick={() => activeFriend && void onShareRecentDownload(activeFriend.peerId, file)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3 h-3" />
                    {isEn
                      ? `Send to ${activeFriend?.nickname || 'friend'}`
                      : `Envoyer chez ${activeFriend?.nickname || 'amie'}`}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  Loader2,
  Send,
  X,
  Zap,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import { getCategoryLabel } from '../data/games';
import type { ModCategory, SyncPackData } from '../types/vortex';
import {
  buildNexusModUrl,
  buildVortexNxmLink,
  formatModVersion,
  generateVortexManifestJson,
  generateWindowsBatchSyncScript,
  triggerTextDownload,
} from '../utils/vortexParser';
import { getShareBaseUrl, type AutoDownloadModResult } from '../utils/serverConfig';

interface SyncPackModalProps {
  pack: SyncPackData | null;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onShareInChat?: (pack: SyncPackData) => void;
  canShareInChat?: boolean;
}

export function SyncPackModal({
  pack,
  loading,
  error,
  onClose,
  onShareInChat,
  canShareInChat,
}: SyncPackModalProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedAllUrls, setCopiedAllUrls] = useState(false);
  const [sharedSent, setSharedSent] = useState(false);
  const [autoDownloading, setAutoDownloading] = useState(false);
  const [downloadStatuses, setDownloadStatuses] = useState<Record<string, AutoDownloadModResult>>({});
  const [downloadSummary, setDownloadSummary] = useState<string | null>(null);

  if (!pack && !loading && !error) return null;

  const shareUrl = pack ? `${getShareBaseUrl()}/?sync=${pack.token}` : '';

  const handleAutoDownloadAll = async () => {
    if (!pack || autoDownloading) return;
    setAutoDownloading(true);
    setDownloadSummary(null);

    try {
      if (window.vortexNative?.autoDownloadSyncPack) {
        const res = await window.vortexNative.autoDownloadSyncPack({
          gameId: pack.gameId,
          nexusDomain: pack.nexusDomain,
          apiKey: prefs.nexusApiKey || undefined,
          mode: prefs.autoDownloadMode,
          mods: pack.mods.map((m) => ({
            name: m.name,
            version: m.version,
            nexusModId: m.nexusModId,
            nexusFileId: m.nexusFileId,
            downloadUrl: m.downloadUrl,
          })),
        });
        const map: Record<string, AutoDownloadModResult> = {};
        for (const r of res.results) {
          map[r.name] = r;
        }
        setDownloadStatuses(map);
        const directCount = res.results.filter((r) => r.status === 'downloaded').length;
        const queuedCount = res.results.filter((r) => r.status === 'queued-vortex').length;
        const searchCount = res.results.filter((r) => r.status === 'opened-search').length;
        setDownloadSummary(
          isEn
            ? `Done: ${directCount} downloaded directly, ${queuedCount} sent to Vortex (nxm://), ${searchCount} opened on Nexus.`
            : `Terminé : ${directCount} téléchargé(s) directement dans Vortex, ${queuedCount} envoyé(s) à Vortex (nxm://), ${searchCount} ouvert(s) sur Nexus.`,
        );
      } else {
        // Browser fallback: trigger nxm:// links sequentially for mods with IDs
        let count = 0;
        for (const m of pack.mods) {
          const nxm = buildVortexNxmLink(pack.nexusDomain, m);
          if (nxm) {
            const a = document.createElement('a');
            a.href = nxm;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            count += 1;
            await new Promise((r) => setTimeout(r, 700));
          }
        }
        setDownloadSummary(
          isEn
            ? `${count} mod(s) sent to Vortex. Tip: open VortexLink inside Vortex + add your optional Nexus API key in Settings for silent background downloads.`
            : `${count} mod(s) envoyé(s) vers Vortex. Astuce : ouvrez VortexLink dans Vortex et ajoutez votre clé API Nexus dans Paramètres pour télécharger automatiquement en arrière-plan.`,
        );
      }
    } finally {
      setAutoDownloading(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Ignore clipboard rejection
    }
  };

  const handleCopyAllNexusUrls = async () => {
    if (!pack) return;
    const list = pack.mods
      .map((m) => `${m.name} (v${m.version}) — ${buildNexusModUrl(pack.nexusDomain, m)}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(list);
      setCopiedAllUrls(true);
      setTimeout(() => setCopiedAllUrls(false), 1800);
    } catch {
      // Ignore clipboard rejection
    }
  };

  const handleDownloadBatch = () => {
    if (!pack) return;
    const bat = generateWindowsBatchSyncScript(pack);
    triggerTextDownload(`VortexLink-Sync-${pack.gameId}.bat`, bat);
  };

  const handleDownloadManifest = () => {
    if (!pack) return;
    const json = generateVortexManifestJson(pack);
    triggerTextDownload(`VortexLink-Pack-${pack.gameId}.json`, json, 'application/json');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-pack-title"
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-[#111827] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="sync-pack-title" className="font-display text-lg font-bold text-slate-100 truncate">
              {pack
                ? `${isEn ? 'Quick Sync Pack' : 'Pack de synchronisation rapide'} — ${pack.gameName}`
                : isEn
                  ? 'Sync Pack'
                  : 'Pack de synchronisation'}
            </h2>
            {pack && (
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                {pack.directionLabel} · {isEn ? 'By' : 'Généré par'} {pack.createdBy} ·{' '}
                <span className="font-mono tabular-nums">{pack.mods.length}</span>{' '}
                {isEn ? 'mods to sync' : 'mods à synchroniser'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            aria-label={isEn ? 'Close' : 'Fermer'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading && (
          <div className="p-10 text-center text-sm text-slate-400">
            {isEn ? 'Loading sync pack...' : 'Chargement du pack de synchronisation...'}
          </div>
        )}

        {error && !loading && (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-red-300">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {isEn ? 'Close' : 'Fermer'}
            </button>
          </div>
        )}

        {pack && !loading && (
          <>
            {/* Auto-download CTA + Rapid share URL + batch export actions */}
            <div className="px-6 py-4 bg-[#0B0F17] border-b border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#111827] border border-amber-500/35">
                <div className="text-xs text-slate-300 space-y-0.5">
                  <p className="font-semibold text-slate-100">
                    {isEn
                      ? 'Automatic 1-click download into Vortex'
                      : 'Téléchargement automatique en 1 clic dans Vortex'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {prefs.nexusApiKey
                      ? isEn
                        ? 'Nexus API key active: downloads archives straight into Vortex downloads folder.'
                        : 'Clé API Nexus active : télécharge directement les archives dans votre dossier Vortex.'
                      : isEn
                        ? 'Automatically queues all mods into Vortex (nxm://) — add a free Nexus API key in Settings for silent background download.'
                        : 'Envoie automatiquement la file dans Vortex (nxm://) — ajoutez votre clé API Nexus dans Paramètres pour un téléchargement 100 % automatique.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={autoDownloading}
                  onClick={() => void handleAutoDownloadAll()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0"
                >
                  {autoDownloading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  {autoDownloading
                    ? isEn
                      ? 'Downloading...'
                      : 'Téléchargement...'
                    : isEn
                      ? `Auto-download all (${pack.mods.length})`
                      : `Tout télécharger auto (${pack.mods.length})`}
                </button>
              </div>

              {downloadSummary && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  {downloadSummary}
                </p>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 font-mono text-xs text-slate-300 truncate select-all">
                  {shareUrl}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyShareUrl}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-slate-100 font-semibold text-xs transition-colors whitespace-nowrap"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink
                      ? isEn
                        ? 'Link copied'
                        : 'Lien copié'
                      : isEn
                        ? 'Copy quick link'
                        : 'Copier le lien rapide'}
                  </button>
                  {canShareInChat && onShareInChat && (
                    <button
                      type="button"
                      onClick={() => {
                        onShareInChat(pack);
                        setSharedSent(true);
                        setTimeout(() => setSharedSent(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-100 transition-colors whitespace-nowrap"
                    >
                      {sharedSent ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Send className="w-3.5 h-3.5 text-amber-400" />}
                      {sharedSent
                        ? isEn
                          ? 'Sent to chat'
                          : 'Envoyé au tchat'
                        : isEn
                          ? 'Send in chat'
                          : 'Envoyer dans le tchat'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadBatch}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
                  {isEn ? 'Windows script (.bat)' : 'Script Windows (.bat)'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadManifest}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                >
                  <FileJson className="w-3.5 h-3.5 text-slate-400" />
                  {isEn ? 'Export manifest (.json)' : 'Export manifeste (.json)'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyAllNexusUrls}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                >
                  {copiedAllUrls ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
                  {copiedAllUrls
                    ? isEn
                      ? 'List copied'
                      : 'Liste copiée'
                    : isEn
                      ? 'Copy all links'
                      : 'Copier tous les liens'}
                </button>
              </div>
            </div>

            {/* Mods table */}
            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#111827] border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <tr>
                    <th className="py-2.5 pl-6 pr-3">Mod</th>
                    <th className="py-2.5 px-3">{isEn ? 'Target version' : 'Version cible'}</th>
                    <th className="py-2.5 px-3">{isEn ? 'Reason' : 'Motif'}</th>
                    <th className="py-2.5 pl-3 pr-6 text-right">{isEn ? 'Download' : 'Téléchargement'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {pack.mods.map((mod, idx) => {
                    const nexusUrl = buildNexusModUrl(pack.nexusDomain, mod);
                    const nxmUrl = buildVortexNxmLink(pack.nexusDomain, mod);
                    const dlStatus = downloadStatuses[mod.name];
                    return (
                      <tr key={`${mod.name}-${idx}`} className="hover:bg-[#161F30]/60 transition-colors">
                        <td className="py-3 pl-6 pr-3">
                          <div className="font-medium text-slate-100">{mod.name}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {getCategoryLabel((mod.category as ModCategory) || 'other', prefs.language)}
                            {' · '}
                            {mod.syncScope === 'client-only'
                              ? 'Client-side'
                              : isEn
                                ? 'Co-op required'
                                : 'Coop requis'}
                            {mod.nexusModId ? ` · Nexus #${mod.nexusModId}` : ''}
                          </div>
                          {dlStatus && (
                            <p
                              className={`text-[11px] mt-0.5 ${
                                dlStatus.status === 'failed'
                                  ? 'text-red-400'
                                  : dlStatus.status === 'downloaded'
                                    ? 'text-emerald-400'
                                    : 'text-amber-300'
                              }`}
                            >
                              {dlStatus.detail}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                          {formatModVersion(mod.version)}
                          {mod.currentVersion && (
                            <span className="block text-[11px] text-slate-500">
                              {isEn ? 'Current:' : 'Actuelle :'} {formatModVersion(mod.currentVersion)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={
                              mod.reason === 'version-mismatch' ? 'text-amber-400' : 'text-sky-400'
                            }
                          >
                            {mod.reason === 'version-mismatch'
                              ? isEn
                                ? 'Version update'
                                : 'Mise à jour version'
                              : isEn
                                ? 'Missing mod'
                                : 'Mod manquant'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            {nxmUrl && (
                              <a
                                href={nxmUrl}
                                className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium"
                                title={
                                  isEn
                                    ? 'Open directly in Vortex on your PC'
                                    : 'Ouvrir directement dans Vortex sur votre PC'
                                }
                              >
                                <Download className="w-3.5 h-3.5" />
                                Vortex
                              </a>
                            )}
                            <a
                              href={nexusUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-300 hover:text-white font-medium"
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
          </>
        )}
      </div>
    </div>
  );
}

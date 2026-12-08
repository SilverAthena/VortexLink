import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileJson,
  FolderOpen,
  FolderSearch,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import {
  CATEGORY_LABELS,
  generateVortexPowerShellExporter,
  getCategoryLabel,
  getSampleProfileMods,
} from '../data/games';
import type { GameProfile, ModCategory, SyncScope, VortexMod } from '../types/vortex';
import type { ExternalModFolderCandidate, NativeScannedMod } from '../utils/serverConfig';
import {
  inferCategoryAndScope,
  isVersionUnknown,
  normalizeModName,
  parseImportedVortexFile,
  scanVortexDirectoryHandle,
  triggerTextDownload,
} from '../utils/vortexParser';

export type VortexModalMode = 'folder' | 'external' | 'file' | 'manual';

interface VortexConnectModalProps {
  open: boolean;
  game: GameProfile;
  initialTab?: VortexModalMode;
  linkedExternalFolders?: string[];
  onClose: () => void;
  onImportMods: (mods: VortexMod[], mode: 'replace' | 'merge', sourceLabel: string) => void;
  onLinkExternalFolder?: (folderPath: string) => void;
}

export function mapNativeScannedMods(rawMods: NativeScannedMod[]): VortexMod[] {
  const now = new Date().toISOString();
  return rawMods.map((m) => {
    const inferred = inferCategoryAndScope(m.name, m.plugins, m.fileName);
    const installedAt =
      typeof m.downloadedAt === 'number' && m.downloadedAt > 0
        ? new Date(m.downloadedAt).toISOString()
        : now;
    const version = (m.version || '').trim();
    const versionUnknown =
      typeof m.versionUnknown === 'boolean' ? m.versionUnknown : isVersionUnknown({ version });
    const isExternal = m.origin === 'external';
    const loaderTag = m.loader ? m.loader.toUpperCase() : undefined;
    return {
      id: crypto.randomUUID(),
      name: m.name,
      normalizedName: normalizeModName(m.name),
      version,
      versionUnknown,
      author: isExternal ? loaderTag || 'Hors Vortex' : 'Vortex PC',
      category: inferred.category,
      syncScope: inferred.syncScope,
      nexusModId: m.nexusModId,
      nexusFileId: m.nexusFileId,
      downloadUrl: m.downloadUrl,
      fileName: m.fileName,
      fileSizeBytes: m.fileSizeBytes,
      downloadedAt: m.downloadedAt,
      enabled: m.enabled,
      installedAt,
      source: isExternal ? 'external-folder' : 'vortex-scan',
      sourceFolder: m.sourceFolder,
      loader: m.loader,
      modInternalId: m.modInternalId,
      plugins: m.plugins.length > 0 ? m.plugins : undefined,
    };
  });
}

export function VortexConnectModal({
  open,
  game,
  initialTab = 'folder',
  linkedExternalFolders = [],
  onClose,
  onImportMods,
  onLinkExternalFolder,
}: VortexConnectModalProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;

  const [tab, setTab] = useState<VortexModalMode>(initialTab);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [busy, setBusy] = useState(false);
  const [autoDetectState, setAutoDetectState] = useState<'idle' | 'scanning' | 'not-found'>('idle');
  const [customPath, setCustomPath] = useState('');
  const [externalCandidates, setExternalCandidates] = useState<ExternalModFolderCandidate[]>([]);
  const [discoveringExternal, setDiscoveringExternal] = useState(false);
  const [externalPathInput, setExternalPathInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual mod form state
  const [manualName, setManualName] = useState('');
  const [manualVersion, setManualVersion] = useState('1.0.0');
  const [manualAuthor, setManualAuthor] = useState('');
  const [manualNexusId, setManualNexusId] = useState('');
  const [manualCategory, setManualCategory] = useState<ModCategory>('gameplay');
  const [manualScope, setManualScope] = useState<SyncScope>('coop-required');
  const [manualPlugin, setManualPlugin] = useState('');

  const isElectronNative = typeof window !== 'undefined' && Boolean(window.vortexNative);
  const supportsDirectoryPicker =
    typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  const loadExternalCandidates = useCallback(async () => {
    if (!window.vortexNative?.discoverExternalModFolders) return;
    setDiscoveringExternal(true);
    try {
      const res = await window.vortexNative.discoverExternalModFolders(game.id, game.name);
      if (res.ok) {
        setExternalCandidates(res.folders || []);
      }
    } catch {
      // Ignore discovery errors
    } finally {
      setDiscoveringExternal(false);
    }
  }, [game.id, game.name]);

  const runAutoDetect = useCallback(async () => {
    setError(null);
    setFeedback(null);
    setAutoDetectState('scanning');
    setBusy(true);

    try {
      if (window.vortexNative) {
        const res = await window.vortexNative.scanVortexGame(game.id, game.nexusDomain);
        if (res.ok && res.mods && res.mods.length > 0) {
          onImportMods(
            mapNativeScannedMods(res.mods),
            importMode,
            res.stagingPath || `Vortex PC (${game.shortName})`,
          );
          setAutoDetectState('idle');
          onClose();
          return;
        }
        setAutoDetectState('not-found');
        setError(
          res.ok
            ? isEn
              ? `Folder detected (${res.stagingPath}), but no mods were found inside. You can also scan a non-Vortex folder in the "Outside Vortex" tab.`
              : `Dossier détecté (${res.stagingPath}), mais aucun mod trouvé dedans. Vous pouvez aussi scanner un dossier du jeu dans l’onglet « Hors Vortex ».`
            : isEn
              ? `Could not auto-detect Vortex for ${game.name}. Enter your Vortex path below or switch to the "Outside Vortex" tab.`
              : `Vortex n’a pas pu être détecté automatiquement pour ${game.name}. Indiquez votre chemin Vortex ci-dessous ou passez à l’onglet « Hors Vortex ».`,
        );
        return;
      }

      setAutoDetectState('not-found');
    } catch {
      setAutoDetectState('not-found');
      setError(
        isEn
          ? 'Unable to start automatic Vortex detection.'
          : 'Impossible de lancer la détection automatique de Vortex.',
      );
    } finally {
      setBusy(false);
    }
  }, [game.id, game.name, game.nexusDomain, game.shortName, importMode, isEn, onClose, onImportMods]);

  useEffect(() => {
    if (!open) {
      setAutoDetectState('idle');
      setError(null);
      setFeedback(null);
      return;
    }
    const nextTab = initialTab || 'folder';
    setTab(nextTab);
    if (nextTab === 'external') {
      setImportMode('merge');
      if (isElectronNative) {
        void loadExternalCandidates();
      }
    } else if (nextTab === 'folder' && isElectronNative) {
      void runAutoDetect();
    } else {
      setAutoDetectState('idle');
    }
  }, [open, initialTab, isElectronNative, runAutoDetect, loadExternalCandidates]);

  useEffect(() => {
    if (open && tab === 'external' && isElectronNative) {
      void loadExternalCandidates();
    }
  }, [open, tab, isElectronNative, loadExternalCandidates]);

  if (!open) return null;

  const handleScanExternalFolderPath = async (targetPath: string) => {
    const trimmed = targetPath.trim();
    setError(null);
    setFeedback(null);
    if (!trimmed) {
      setError(
        isEn
          ? 'Select or paste the path to a mod folder (e.g. .minecraft\\mods, CurseForge, Prism, MO2, or game folder).'
          : 'Sélectionnez ou collez le chemin d’un dossier de mods (ex : .minecraft\\mods, CurseForge, Prism, MO2 ou dossier du jeu).',
      );
      return;
    }

    if (!window.vortexNative?.scanExternalFolder) {
      setError(
        isEn
          ? 'Direct path scanning works inside the VortexLink extension in Vortex. In a browser, click "Pick folder on my PC".'
          : 'Le scan par chemin direct fonctionne dans l’extension VortexLink (dans Vortex). Dans le navigateur, cliquez sur « Choisir un dossier sur mon PC ».',
      );
      return;
    }

    try {
      setBusy(true);
      const res = await window.vortexNative.scanExternalFolder(trimmed, game.id);
      if (!res.ok) {
        setError(
          res.error ||
            (isEn
              ? `Unable to read "${trimmed}".`
              : `Impossible de lire « ${trimmed} ».`),
        );
        return;
      }

      const resolvedFolder = res.stagingPath || trimmed;
      onLinkExternalFolder?.(resolvedFolder);

      if (!res.mods || res.mods.length === 0) {
        setFeedback(
          isEn
            ? `Folder linked (${resolvedFolder}), but no mod files (.jar, .pak, .esp, .zip...) were detected inside yet.`
            : `Dossier lié (${resolvedFolder}), mais aucun fichier mod (.jar, .pak, .esp, .zip...) n’y est présent pour l’instant.`,
        );
        return;
      }

      const mapped = mapNativeScannedMods(res.mods).map((m) => ({
        ...m,
        source: 'external-folder' as const,
        sourceFolder: m.sourceFolder || resolvedFolder,
      }));
      onImportMods(mapped, importMode, resolvedFolder);
      onClose();
    } catch {
      setError(
        isEn
          ? 'Error while scanning this external folder.'
          : 'Erreur lors du scan de ce dossier hors Vortex.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBrowseExternalFolder = async () => {
    setError(null);
    setFeedback(null);

    if (window.vortexNative?.pickVortexFolder) {
      try {
        setBusy(true);
        const picked = await window.vortexNative.pickVortexFolder();
        if (!picked) return;
        setExternalPathInput(picked);
        await handleScanExternalFolderPath(picked);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!supportsDirectoryPicker) {
      setError(
        isEn
          ? 'Your browser does not support folder picking. Open VortexLink inside Vortex or use "Import File / Script".'
          : 'Votre navigateur ne supporte pas le sélecteur de dossier. Ouvrez VortexLink dans Vortex ou utilisez « Importer fichier / Script ».',
      );
      return;
    }

    try {
      setBusy(true);
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const dirHandle = await picker({ mode: 'read' });
      const mods = (await scanVortexDirectoryHandle(dirHandle, game)).map((m) => ({
        ...m,
        source: 'external-folder' as const,
        sourceFolder: dirHandle.name,
        author: isEn ? 'Outside Vortex' : 'Hors Vortex',
      }));
      if (mods.length === 0) {
        setError(
          isEn
            ? `No mods detected in "${dirHandle.name}".`
            : `Aucun mod détecté dans « ${dirHandle.name} ».`,
        );
        return;
      }
      onImportMods(mods, importMode, `${isEn ? 'External' : 'Hors Vortex'}: ${dirHandle.name}`);
      onClose();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setError(
          isEn
            ? 'Unable to access this folder from the browser. Open VortexLink inside Vortex.'
            : 'Impossible d’accéder à ce dossier depuis le navigateur. Ouvrez VortexLink dans Vortex.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleScanCustomPath = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setFeedback(null);
    const trimmed = customPath.trim();
    if (!trimmed) {
      setError(
        isEn
          ? 'Paste the full path to your Vortex Mod Staging Folder first.'
          : 'Collez d’abord le chemin complet de votre dossier Mod Staging Folder de Vortex.',
      );
      return;
    }
    if (!window.vortexNative) {
      setError(
        isEn
          ? 'In a web browser, click "Select folder on my PC" below to pick this path.'
          : 'Dans un navigateur web, cliquez sur « Sélectionner ce dossier sur mon PC » ci-dessous.',
      );
      return;
    }

    try {
      setBusy(true);
      const res = await window.vortexNative.scanCustomPath(trimmed);
      if (!res.ok || !res.mods || res.mods.length === 0) {
        setError(
          res.error ||
            (isEn
              ? `No mods found in "${trimmed}". Make sure it is your "Mod Staging Folder" (e.g. ${game.defaultVortexPath}).`
              : `Aucun mod trouvé dans "${trimmed}". Vérifiez qu’il s’agit bien du dossier "Mod Staging Folder" (ex: ${game.defaultVortexPath}).`),
        );
        return;
      }
      onImportMods(mapNativeScannedMods(res.mods), importMode, res.stagingPath || trimmed);
      onClose();
    } catch {
      setError(
        isEn
          ? 'Error while reading the provided folder path.'
          : 'Erreur lors de la lecture du chemin indiqué.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBrowseFolder = async () => {
    setError(null);
    setFeedback(null);

    if (window.vortexNative) {
      try {
        setBusy(true);
        const picked = await window.vortexNative.pickVortexFolder();
        if (!picked) return;
        setCustomPath(picked);
        const res = await window.vortexNative.scanCustomPath(picked);
        if (!res.ok || !res.mods || res.mods.length === 0) {
          setError(
            res.error ||
              (isEn
                ? `No mods detected in "${picked}". Select your Vortex Staging folder.`
                : `Aucun mod détecté dans "${picked}". Sélectionnez le dossier Staging de Vortex.`),
          );
          return;
        }
        onImportMods(mapNativeScannedMods(res.mods), importMode, res.stagingPath || picked);
        onClose();
      } catch {
        setError(
          isEn
            ? 'Unable to open Windows folder picker.'
            : 'Impossible d’ouvrir le sélecteur de dossier Windows.',
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!supportsDirectoryPicker) {
      setError(
        isEn
          ? 'Your browser does not support local folder selection. Open VortexLink inside Vortex or use "Import File / Script".'
          : 'Votre navigateur ne supporte pas le sélecteur de dossier local. Ouvrez VortexLink dans Vortex ou utilisez « Importer fichier / Script ».',
      );
      return;
    }

    try {
      setBusy(true);
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const dirHandle = await picker({ mode: 'read' });
      const mods = await scanVortexDirectoryHandle(dirHandle, game);

      if (mods.length === 0) {
        setError(
          isEn
            ? `No mods detected in "${dirHandle.name}". Select your Vortex "Mod Staging Folder" (e.g. ${game.defaultVortexPath}).`
            : `Aucun mod détecté dans "${dirHandle.name}". Sélectionnez le dossier "Mod Staging Folder" de Vortex (ex: ${game.defaultVortexPath}).`,
        );
        return;
      }

      onImportMods(mods, importMode, `Vortex: ${dirHandle.name}`);
      onClose();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setError(
          isEn
            ? 'Your browser blocks direct AppData access. Open VortexLink inside Vortex or use the PowerShell script in "Import File / Script".'
            : 'Votre navigateur bloque l’accès direct à AppData. Ouvrez VortexLink dans Vortex ou utilisez le script PowerShell dans « Importer fichier / Script ».',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setFeedback(null);
    try {
      setBusy(true);
      const mods = await parseImportedVortexFile(file);
      if (mods.length === 0) {
        setError(
          isEn
            ? 'No valid mods found in this file.'
            : 'Aucun mod valide trouvé dans ce fichier.',
        );
        return;
      }
      onImportMods(mods, importMode, `${isEn ? 'Import' : 'Import'} : ${file.name}`);
      onClose();
    } catch {
      setError(
        isEn
          ? 'Unable to parse this file. Accepted formats: vortex.deployment.json, JSON export, CSV, plugins.txt, or loadorder.txt.'
          : 'Impossible d’analyser ce fichier. Formats acceptés : vortex.deployment.json, export JSON, CSV, plugins.txt ou loadorder.txt.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPowerShell = () => {
    const script = generateVortexPowerShellExporter(game);
    triggerTextDownload(`Exporter-Vortex-${game.id}.ps1`, script);
    setFeedback(
      isEn
        ? 'PowerShell script downloaded. Run it on Windows then import the JSON file created on your Desktop.'
        : 'Script PowerShell téléchargé. Exécutez-le sur Windows puis importez le fichier JSON créé sur votre Bureau.',
    );
  };

  const handleAddManualMod = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = manualName.trim();
    if (!trimmed) {
      setError(isEn ? 'Enter at least the mod name.' : 'Indiquez au moins le nom du mod.');
      return;
    }

    const version = manualVersion.trim();
    const mod: VortexMod = {
      id: crypto.randomUUID(),
      name: trimmed,
      normalizedName: normalizeModName(trimmed),
      version,
      versionUnknown: isVersionUnknown({ version }),
      author: manualAuthor.trim() || (isEn ? 'Manual' : 'Manuel'),
      category: manualCategory,
      syncScope: manualScope,
      nexusModId: manualNexusId.trim().replace(/[^0-9]/g, '') || undefined,
      enabled: true,
      installedAt: new Date().toISOString(),
      source: 'manual',
      plugins: manualPlugin.trim() ? [manualPlugin.trim()] : undefined,
    };

    onImportMods([mod], 'merge', isEn ? 'Manual entry' : 'Ajout manuel');
    setManualName('');
    setManualNexusId('');
    setManualPlugin('');
    setFeedback(
      isEn
        ? `"${mod.name}" added to your ${game.shortName} list.`
        : `"${mod.name}" ajouté à votre liste ${game.shortName}.`,
    );
  };

  const handleLoadSample = (variant: 'host' | 'friend') => {
    const sample = getSampleProfileMods(game.id, variant);
    onImportMods(
      sample,
      'replace',
      variant === 'host'
        ? isEn
          ? `Sample PC A (${game.shortName})`
          : `Profil test A (${game.shortName})`
        : isEn
          ? `Sample PC B (${game.shortName})`
          : `Profil test B (${game.shortName})`,
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vortex-modal-title"
    >
      <div className="w-full max-w-2xl bg-[#111827] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 id="vortex-modal-title" className="font-display text-lg font-bold text-slate-100">
              {isEn ? `Mod Sources & Folders — ${game.name}` : `Sources & dossiers de mods — ${game.name}`}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {isEn
                ? 'Connect Vortex Staging and/or detect mods installed directly outside Vortex (.minecraft/mods, CurseForge, Prism, Modrinth, MO2, game folder).'
                : 'Connectez Vortex et/ou détectez des mods installés hors Vortex (.minecraft\\mods, CurseForge, Prism, Modrinth, MO2, dossier du jeu).'}
            </p>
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

        {/* Mode selector tabs */}
        <div className="px-6 pt-4">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setTab('folder');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'folder'
                  ? 'bg-[#1E293B] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isEn ? 'PC Vortex Folder' : 'Dossier Vortex PC'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('external');
                setImportMode('merge');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'external'
                  ? 'bg-[#1E293B] text-sky-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isEn ? 'Outside Vortex / Game Folder' : 'Hors Vortex / Dossier du jeu'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('file');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'file'
                  ? 'bg-[#1E293B] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isEn ? 'Import File / Script' : 'Importer fichier / Script'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('manual');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'manual'
                  ? 'bg-[#1E293B] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isEn ? 'Add a Mod' : 'Ajouter un mod'}
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {tab !== 'manual' && (
            <div className="flex items-center justify-between gap-4 text-xs">
              <span className="text-slate-400">
                {isEn ? 'Import behavior:' : 'Comportement à l’import :'}
              </span>
              <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0B0F17] border border-slate-800">
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    importMode === 'replace'
                      ? 'bg-[#1E293B] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {isEn ? 'Replace list' : 'Remplacer la liste'}
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    importMode === 'merge'
                      ? 'bg-[#1E293B] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {isEn ? 'Merge' : 'Fusionner'}
                </button>
              </div>
            </div>
          )}

          {tab === 'folder' && (
            <div className="space-y-4">
              {/* Step 1: Automatic Detection */}
              <div className="p-5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      {isEn ? '1. Automatic Vortex detection' : '1. Détection automatique de Vortex'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {isEn ? (
                        <>
                          Automatically locates your Vortex Staging folder in{' '}
                          <span className="font-mono text-slate-300">%APPDATA%\Vortex</span> and across
                          drives (<span className="font-mono text-slate-300">C:</span> to{' '}
                          <span className="font-mono text-slate-300">G:</span>).
                        </>
                      ) : (
                        <>
                          Recherche automatiquement votre dossier Staging Vortex dans{' '}
                          <span className="font-mono text-slate-300">%APPDATA%\Vortex</span> et sur vos
                          disques (<span className="font-mono text-slate-300">C:</span> à{' '}
                          <span className="font-mono text-slate-300">G:</span>).
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAutoDetect()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Radar className="w-4 h-4" />
                    {autoDetectState === 'scanning'
                      ? isEn
                        ? 'Scanning...'
                        : 'Recherche en cours...'
                      : isEn
                        ? 'Auto-detect'
                        : 'Détecter automatiquement'}
                  </button>
                </div>
              </div>

              {/* Step 2: Shown ONLY when automatic detection did not succeed */}
              {autoDetectState === 'not-found' && (
                <div className="p-5 rounded-lg bg-[#0E1420] border border-amber-500/35 space-y-3.5">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-amber-300">
                      {isEn
                        ? '2. Auto-detection failed — Enter your Vortex folder path'
                        : '2. Détection automatique impossible — Indiquez l’adresse du dossier Vortex'}
                    </h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {isEn ? (
                        <>
                          Provide your <strong>Mod Staging Folder</strong> for{' '}
                          <strong>{game.name}</strong> (in Vortex: open{' '}
                          <span className="text-slate-100 font-medium">
                            Settings → Mods → Mod Staging Folder
                          </span>{' '}
                          and copy the path).
                        </>
                      ) : (
                        <>
                          Donnez l’adresse de votre <strong>Mod Staging Folder</strong> pour{' '}
                          <strong>{game.name}</strong> (dans Vortex : ouvrez{' '}
                          <span className="text-slate-100 font-medium">
                            Paramètres → Mods → Mod Staging Folder
                          </span>{' '}
                          et copiez le chemin affiché).
                        </>
                      )}
                    </p>
                  </div>

                  <div className="text-[11px] text-slate-400 font-mono bg-[#0B0F17] border border-slate-800 rounded px-3 py-2 space-y-1">
                    <div>
                      {isEn ? 'Default example:' : 'Exemple par défaut :'} {game.defaultVortexPath}
                    </div>
                    <div>
                      {isEn ? 'Or on another drive:' : 'Ou sur un autre disque :'} D:\Vortex Mods\
                      {game.id}
                    </div>
                  </div>

                  {isElectronNative ? (
                    <form onSubmit={handleScanCustomPath} className="space-y-2.5">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={customPath}
                          onChange={(e) => setCustomPath(e.target.value)}
                          placeholder={game.defaultVortexPath}
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0"
                        >
                          {isEn ? 'Scan this path' : 'Scanner cette adresse'}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleBrowseFolder()}
                        className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-amber-400 underline underline-offset-4"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        {isEn
                          ? 'Or browse Windows folders...'
                          : 'Ou parcourir mes dossiers Windows...'}
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleBrowseFolder()}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                      >
                        <FolderOpen className="w-4 h-4" />
                        {isEn ? 'Select folder on my PC' : 'Sélectionner ce dossier sur mon PC'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('file')}
                        className="text-xs text-slate-400 hover:text-slate-200 underline underline-offset-4"
                      >
                        {isEn
                          ? 'Use PowerShell script if AppData is blocked'
                          : 'Utiliser le script PowerShell si AppData est bloqué'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Optional test profiles */}
              <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-400">
                  {isEn
                    ? 'Test P2P comparison & duplicates immediately:'
                    : 'Pour tester la comparaison P2P et les doublons immédiatement :'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleLoadSample('host')}
                    className="px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700/80 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                  >
                    {isEn ? 'Load Sample PC A' : 'Charger exemple PC A'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSample('friend')}
                    className="px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700/80 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                  >
                    {isEn ? 'Load Sample PC B' : 'Charger exemple PC B'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'external' && (
            <div className="space-y-4">
              {/* Auto-detected non-Vortex folders */}
              <div className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      {isEn
                        ? '1. Detected mod folders outside Vortex'
                        : '1. Dossiers de mods détectés hors Vortex'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {isEn
                        ? 'Scans .minecraft\\mods, CurseForge, Prism, Modrinth, MultiMC, ATLauncher, MO2, r2modman, BG3, Sims 4, and direct Steam/GOG game folders. Reads exact versions inside .jar manifests.'
                        : 'Détecte automatiquement .minecraft\\mods, CurseForge, Prism, Modrinth, MultiMC, ATLauncher, MO2, r2modman, BG3, Les Sims 4 et les dossiers Steam/GOG. Lit les vraies versions dans les .jar (Fabric/Forge/NeoForge/Quilt).'}
                    </p>
                  </div>
                  {isElectronNative && (
                    <button
                      type="button"
                      disabled={discoveringExternal}
                      onClick={() => void loadExternalCandidates()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs text-slate-200 shrink-0 whitespace-nowrap"
                    >
                      {discoveringExternal ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      {isEn ? 'Rescan' : 'Rechercher'}
                    </button>
                  )}
                </div>

                {isElectronNative ? (
                  discoveringExternal ? (
                    <div className="py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                      {isEn
                        ? `Searching non-Vortex mod folders for ${game.shortName}...`
                        : `Recherche des dossiers hors Vortex pour ${game.shortName}...`}
                    </div>
                  ) : externalCandidates.length > 0 ? (
                    <div className="divide-y divide-slate-800/80 border border-slate-800/80 rounded-lg overflow-hidden">
                      {externalCandidates.map((cand) => {
                        const isLinked = linkedExternalFolders.some(
                          (f) => f.toLowerCase() === cand.path.toLowerCase(),
                        );
                        return (
                          <div
                            key={cand.path}
                            className="px-3.5 py-2.5 bg-[#0E1420] flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-100 truncate">
                                  {cand.label}
                                </span>
                                <span className="font-mono text-[11px] text-sky-400 tabular-nums shrink-0">
                                  {cand.modCount} mod{cand.modCount > 1 ? 's' : ''}
                                </span>
                                {isLinked && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                                    <Check className="w-3 h-3" />
                                    {isEn ? 'Linked' : 'Lié'}
                                  </span>
                                )}
                              </div>
                              <p
                                className="font-mono text-[11px] text-slate-500 truncate mt-0.5"
                                title={cand.path}
                              >
                                {cand.path}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleScanExternalFolderPath(cand.path)}
                              className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
                            >
                              {isLinked
                                ? isEn
                                  ? 'Rescan'
                                  : 'Re-scanner'
                                : isEn
                                  ? 'Scan & link'
                                  : 'Scanner & lier'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 py-2">
                      {isEn
                        ? `No standard external mod folder was auto-detected for ${game.name}. Pick any folder manually below.`
                        : `Aucun dossier externe standard détecté automatiquement pour ${game.name}. Choisissez n’importe quel dossier manuellement ci-dessous.`}
                    </p>
                  )
                ) : (
                  <p className="text-xs text-slate-400">
                    {isEn
                      ? 'Auto-discovery of Minecraft, CurseForge, Prism, MO2, and game folders runs directly inside the VortexLink extension in Vortex. You can still pick a folder manually below.'
                      : 'La détection automatique (.minecraft, CurseForge, Prism, MO2, dossiers de jeux) fonctionne directement dans l’extension VortexLink (dans Vortex). Vous pouvez tout de même choisir un dossier ci-dessous.'}
                  </p>
                )}
              </div>

              {/* Manual custom external folder */}
              <div className="p-4 rounded-lg bg-[#0E1420] border border-slate-800 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {isEn ? '2. Pick any folder on your PC' : '2. Choisir n’importe quel dossier sur votre PC'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isEn
                      ? 'Works with any game or launcher (Minecraft mods/, CurseForge instances, Modrinth profiles, custom manual installs, etc.).'
                      : 'Fonctionne avec tous les jeux et launchers (Minecraft mods/, instances CurseForge, profils Modrinth, installations manuelles, etc.).'}
                  </p>
                </div>

                {isElectronNative ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleScanExternalFolderPath(externalPathInput);
                    }}
                    className="space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={externalPathInput}
                        onChange={(e) => setExternalPathInput(e.target.value)}
                        placeholder={
                          game.id === 'minecraft'
                            ? 'C:\\Users\\Nom\\AppData\\Roaming\\.minecraft\\mods'
                            : 'C:\\...\\mods'
                        }
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500/70"
                      />
                      <button
                        type="submit"
                        disabled={busy || !externalPathInput.trim()}
                        className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0"
                      >
                        {isEn ? 'Scan & link' : 'Scanner & lier'}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleBrowseExternalFolder()}
                      className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 underline underline-offset-4"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      {isEn
                        ? 'Browse Windows folders...'
                        : 'Parcourir mes dossiers Windows...'}
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleBrowseExternalFolder()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                  >
                    <FolderOpen className="w-4 h-4" />
                    {isEn ? 'Pick folder on my PC' : 'Choisir un dossier sur mon PC'}
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'file' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      {isEn
                        ? '1. Automatic Windows Exporter (PowerShell)'
                        : '1. Exportateur automatique Windows (PowerShell)'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isEn ? (
                        <>
                          Automatically reads{' '}
                          <span className="font-mono text-slate-300">
                            %APPDATA%\Vortex\{game.id}\mods
                          </span>{' '}
                          and creates a ready-to-import file on your Desktop.
                        </>
                      ) : (
                        <>
                          Lit automatiquement{' '}
                          <span className="font-mono text-slate-300">
                            %APPDATA%\Vortex\{game.id}\mods
                          </span>{' '}
                          et crée un fichier prêt à importer sur votre Bureau.
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadPowerShell}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-amber-400 transition-colors shrink-0 whitespace-nowrap"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    {isEn ? 'Download .ps1' : 'Télécharger .ps1'}
                  </button>
                </div>
              </div>

              <div className="p-5 rounded-lg bg-[#0B0F17] border border-dashed border-slate-700 text-center space-y-3">
                <FileJson className="w-7 h-7 text-slate-400 mx-auto" />
                <div>
                  <p className="text-sm font-medium text-slate-200">
                    {isEn ? (
                      <>
                        2. Import a Vortex export,{' '}
                        <span className="font-mono">vortex.deployment.json</span>, CSV, or{' '}
                        <span className="font-mono">plugins.txt</span>
                      </>
                    ) : (
                      <>
                        2. Importer un export Vortex,{' '}
                        <span className="font-mono">vortex.deployment.json</span>, CSV ou{' '}
                        <span className="font-mono">plugins.txt</span>
                      </>
                    )}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {isEn
                      ? 'Also works with JSON files exported from VortexLink.'
                      : 'Fonctionne aussi avec les fichiers exportés depuis VortexLink.'}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,.txt"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  {isEn ? 'Select a file' : 'Sélectionner un fichier'}
                </button>
              </div>
            </div>
          )}

          {tab === 'manual' && (
            <form onSubmit={handleAddManualMod} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Mod name *' : 'Nom du mod *'}
                  </label>
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder={isEn ? 'e.g. SkyUI or ImprovedUI' : 'ex: SkyUI ou ImprovedUI'}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Version</label>
                  <input
                    type="text"
                    value={manualVersion}
                    onChange={(e) => setManualVersion(e.target.value)}
                    placeholder="e.g. 5.2SE"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Nexus Mods ID (optional)' : 'ID Nexus Mods (optionnel)'}
                  </label>
                  <input
                    type="text"
                    value={manualNexusId}
                    onChange={(e) => setManualNexusId(e.target.value)}
                    placeholder="e.g. 12604"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Mod type' : 'Type de mod'}
                  </label>
                  <select
                    value={manualCategory}
                    onChange={(e) => setManualCategory(e.target.value as ModCategory)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                  >
                    {(Object.keys(CATEGORY_LABELS) as ModCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {getCategoryLabel(cat, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Multiplayer scope' : 'Particularité multijoueur'}
                  </label>
                  <select
                    value={manualScope}
                    onChange={(e) => setManualScope(e.target.value as SyncScope)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                  >
                    <option value="coop-required">
                      {isEn ? 'Co-op / Server required' : 'Coop / Serveur requis'}
                    </option>
                    <option value="client-only">
                      {isEn ? 'Client-side only' : 'Client-side uniquement'}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Author' : 'Auteur'}
                  </label>
                  <input
                    type="text"
                    value={manualAuthor}
                    onChange={(e) => setManualAuthor(e.target.value)}
                    placeholder="e.g. Arthmoor"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isEn ? 'Plugin file (duplicate detection)' : 'Fichier plugin (détection doublons)'}
                  </label>
                  <input
                    type="text"
                    value={manualPlugin}
                    onChange={(e) => setManualPlugin(e.target.value)}
                    placeholder="e.g. SkyUI_SE.esp"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {isEn ? 'Add this mod' : 'Ajouter ce mod'}
                </button>
              </div>
            </form>
          )}

          {error && (
            <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}
          {feedback && (
            <div className="px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
              <Download className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

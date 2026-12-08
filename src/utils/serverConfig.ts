export interface VortexDesktopConfig {
  serverUrl?: string;
  isElectron?: boolean;
  isVortexExtension?: boolean;
  initialLanguage?: 'fr' | 'en';
}

export interface NativeScannedMod {
  name: string;
  version: string;
  versionUnknown?: boolean;
  nexusModId?: string;
  nexusFileId?: string;
  downloadUrl?: string;
  fileName: string;
  fileSizeBytes: number;
  downloadedAt?: number;
  enabled: boolean;
  plugins: string[];
  origin?: 'vortex' | 'external';
  sourceFolder?: string;
  loader?: string;
  modInternalId?: string;
  hasManifest?: boolean;
}

export interface NativeScanResult {
  ok: boolean;
  stagingPath?: string;
  checkedPaths?: string[];
  mods?: NativeScannedMod[];
  error?: string;
}

export interface DiscoveredVortexGame {
  gameId: string;
  stagingPath?: string;
  modCount: number;
  origin?: 'vortex' | 'external' | 'both';
  externalFolders?: string[];
}

export interface ExternalModFolderCandidate {
  path: string;
  label: string;
  kind:
    | 'minecraft'
    | 'curseforge'
    | 'prism'
    | 'modrinth'
    | 'mo2'
    | 'game-folder'
    | 'bepinex'
    | 'thunderstore'
    | 'custom';
  gameId: string;
  modCount: number;
}

export interface InGameAuditModEntry {
  key: string;
  name: string;
  version: string;
  fileName: string;
  modInternalId?: string;
  loader?: string;
  inVortexStaging: boolean;
  inGameFolder: boolean;
  inDeploymentManifest: boolean;
  loadedInLog?: boolean;
  disabledInGame?: boolean;
  missingInternalManifest?: boolean;
  status:
    | 'ok-loaded'
    | 'ok-present'
    | 'missing-in-game'
    | 'disabled-in-game'
    | 'external-only'
    | 'broken-manifest'
    | 'not-loaded-in-log';
  stagingPath?: string;
  gameFilePath?: string;
  sizeBytes?: number;
}

export interface InGameAuditResult {
  ok: boolean;
  gameId: string;
  stagingPath?: string | null;
  gameModsFolder?: string | null;
  manifestPath?: string | null;
  manifestStatus: 'ok' | 'empty' | 'missing' | 'corrupt';
  manifestModCount: number;
  logPath?: string | null;
  logLoadedCount: number;
  logModLoader?: string | null;
  summary: {
    total: number;
    activeInGame: number;
    missingInGame: number;
    disabledInGame: number;
    externalOnly: number;
    brokenManifest: number;
    confirmedInLog: number;
  };
  entries: InGameAuditModEntry[];
  warnings: string[];
  error?: string;
}

export interface ModSnapshotInfo {
  id: string;
  gameId: string;
  label: string;
  createdAt: number;
  modCount: number;
  includesFiles: boolean;
  manifestCount: number;
  totalSizeBytes: number;
  gameModsFolder?: string;
  stagingPath?: string;
}

export interface SafeModUpdateResult {
  ok: boolean;
  snapshotId?: string;
  updated: Array<{
    fileName: string;
    modName: string;
    version: string;
    replacedOldFile?: string;
    loader?: string;
    hasManifest: boolean;
  }>;
  errors: string[];
}

export interface GameLaunchTestResult {
  ok: boolean;
  status: 'survived' | 'crashed' | 'spawn-error' | 'stopped';
  pid?: number;
  exitCode?: number | null;
  exitCodeHex?: string;
  exitCodeExplanation?: string;
  elapsedSec: number;
  keptOpen: boolean;
  suspectMods: string[];
  crashLogSnippets: string[];
  error?: string;
}

export interface DeployedModDetail {
  name: string;
  fileCount: number;
  hasCodeOrScript: boolean;
}

export interface BisectPrepareResult {
  ok: boolean;
  mode: 'deployment' | 'none';
  gameRoot: string;
  deployedMods: string[];
  modDetails?: DeployedModDetail[];
  totalDeployedFiles: number;
  manifestCount: number;
  error?: string;
}

export interface AutoDownloadModResult {
  name: string;
  nexusModId?: string;
  status: 'downloaded' | 'queued-vortex' | 'opened-search' | 'failed';
  detail: string;
  savedPath?: string;
}

export interface AutoDownloadPackResult {
  ok: boolean;
  downloadsDir?: string;
  results: AutoDownloadModResult[];
  error?: string;
}

export interface PackageModForP2PResult {
  ok: boolean;
  archiveName?: string;
  sizeBytes?: number;
  downloadedAt?: number;
  source?: 'vortex-download' | 'staging-zip' | 'local-file';
  error?: string;
}

export interface VortexRecentDownload {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
  modName: string;
  version: string;
  nexusModId?: string;
  gameId?: string;
}

export interface UpdateReleaseInfo {
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  notes?: string;
  uploadedAt: number;
  downloadUrl?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latest?: UpdateReleaseInfo | null;
  updateAvailable: boolean;
  error?: string;
}

export interface UpdateProgressInfo {
  phase: 'downloading' | 'verifying' | 'installing' | 'done' | 'error';
  percent: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  detail?: string;
}

export interface VortexNativeBridge {
  discoverVortexGames: () => Promise<{
    ok: boolean;
    vortexRoot?: string;
    activeGameId?: string;
    games: DiscoveredVortexGame[];
  }>;
  discoverExternalModFolders?: (
    gameId: string,
    gameName?: string,
  ) => Promise<{ ok: boolean; folders: ExternalModFolderCandidate[] }>;
  scanVortexGame: (gameId: string, nexusDomain?: string) => Promise<NativeScanResult>;
  scanCustomPath: (folderPath: string) => Promise<NativeScanResult>;
  scanExternalFolder?: (folderPath: string, gameId?: string) => Promise<NativeScanResult>;
  pickVortexFolder: () => Promise<string | null>;
  auditInGameMods?: (opts: {
    gameId: string;
    nexusDomain?: string;
    stagingPath?: string;
    gameModsFolder?: string;
  }) => Promise<InGameAuditResult>;
  createModSnapshot?: (opts: {
    gameId: string;
    label?: string;
    stagingPath?: string;
    gameModsFolder?: string;
    includeModFiles?: boolean;
  }) => Promise<{ ok: boolean; snapshot?: ModSnapshotInfo; error?: string }>;
  listModSnapshots?: (gameId: string) => Promise<{ ok: boolean; snapshots: ModSnapshotInfo[] }>;
  restoreModSnapshot?: (opts: {
    gameId: string;
    snapshotId: string;
    targetGameModsFolder?: string;
  }) => Promise<{
    ok: boolean;
    restoredFiles: number;
    restoredManifests: number;
    targetDir?: string;
    error?: string;
  }>;
  deleteModSnapshot?: (opts: { gameId: string; snapshotId: string }) => Promise<{ ok: boolean }>;
  syncMissingStagingToGame?: (opts: {
    gameId: string;
    stagingPath: string;
    gameModsFolder: string;
    modNames?: string[];
  }) => Promise<{ ok: boolean; copiedCount: number; skippedCount: number; errors: string[] }>;
  pickModFilesForSafeUpdate?: () => Promise<{ ok: boolean; files: string[] }>;
  safeUpdateModsInFolder?: (opts: {
    gameId: string;
    gameModsFolder: string;
    sourceFiles: string[];
    stagingPath?: string;
  }) => Promise<SafeModUpdateResult>;
  toggleExternalModEnabled?: (opts: {
    filePath: string;
    enable: boolean;
  }) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
  deleteModFromDisk?: (opts: {
    gameId: string;
    nexusDomain?: string;
    modName?: string;
    fileName?: string;
    nexusModId?: string;
    modInternalId?: string;
    source?: string;
    sourceFolder?: string;
    stagingPath?: string;
    externalFolders?: string[];
  }) => Promise<{
    ok: boolean;
    alreadyGone?: boolean;
    deletedPaths: string[];
    deployedRemovedCount: number;
    usedTrash: boolean;
    error?: string;
  }>;
  openFolderInExplorer?: (folderPath: string) => Promise<{ ok: boolean }>;
  detectGameExe?: (gameId: string, gameName: string) => Promise<{ ok: boolean; exePath?: string; candidates?: string[] }>;
  pickGameExe?: () => Promise<string | null>;
  runGameLaunchTest?: (opts: {
    exePath: string;
    durationSec: number;
    keepOpen: boolean;
    gameId: string;
    modNames?: string[];
  }) => Promise<GameLaunchTestResult>;
  stopGameProcess?: (pid?: number) => Promise<{ ok: boolean }>;
  bisectPrepare?: (
    stagingPath: string,
    exePath: string,
    gameId: string,
  ) => Promise<BisectPrepareResult>;
  bisectSetActiveMods?: (
    stagingPath: string,
    activeFolderNames: string[],
    exePath?: string,
    gameId?: string,
  ) => Promise<{
    ok: boolean;
    activeCount: number;
    disabledCount: number;
    movedFilesCount?: number;
    mode?: string;
    error?: string;
  }>;
  bisectRestoreAllMods?: (
    stagingPath: string,
    exePath?: string,
  ) => Promise<{ ok: boolean; restoredCount: number; error?: string }>;
  autoDownloadSyncPack?: (opts: {
    gameId: string;
    nexusDomain: string;
    apiKey?: string;
    mode: 'api-or-nxm' | 'nxm-queue' | 'links';
    mods: Array<{
      name: string;
      version: string;
      nexusModId?: string;
      nexusFileId?: string;
      downloadUrl?: string;
    }>;
  }) => Promise<AutoDownloadPackResult>;
  packageModForP2P?: (opts: {
    transferId: string;
    gameId: string;
    nexusDomain: string;
    stagingPath?: string;
    modName: string;
    fileName?: string;
    nexusModId?: string;
    version?: string;
    archiveName?: string;
  }) => Promise<PackageModForP2PResult>;
  pickLocalModArchive?: () => Promise<{
    ok: boolean;
    filePath?: string;
    fileName?: string;
    sizeBytes?: number;
    modName?: string;
    version?: string;
    nexusModId?: string;
  }>;
  copyFileToVortexDownloads?: (opts: {
    filePath: string;
    gameId: string;
    nexusDomain?: string;
  }) => Promise<{ ok: boolean; savedPath?: string; fileName?: string; downloadsDir?: string; error?: string }>;
  packageLocalFileForP2P?: (opts: {
    transferId: string;
    filePath: string;
  }) => Promise<PackageModForP2PResult>;
  listRecentVortexDownloads?: (
    gameId: string,
    nexusDomain?: string,
  ) => Promise<{ ok: boolean; downloadsDir?: string; files: VortexRecentDownload[] }>;
  startWatchVortexDownloads?: (
    gameId: string,
    nexusDomain?: string,
  ) => Promise<{ ok: boolean; downloadsDir?: string; error?: string }>;
  stopWatchVortexDownloads?: () => Promise<{ ok: boolean }>;
  onNewVortexDownload?: (cb: (file: VortexRecentDownload) => void) => () => void;
  readP2PChunk?: (opts: {
    transferId: string;
    offset: number;
    length: number;
  }) => Promise<{ ok: boolean; dataBase64?: string; bytesRead?: number; error?: string }>;
  cleanupP2PPackage?: (transferId: string) => Promise<{ ok: boolean }>;
  receiveModBegin?: (opts: {
    transferId: string;
    gameId: string;
    nexusDomain: string;
    archiveName: string;
  }) => Promise<{ ok: boolean; downloadsDir?: string; finalName?: string; error?: string }>;
  receiveModChunk?: (opts: {
    transferId: string;
    dataBase64: string;
  }) => Promise<{ ok: boolean; bytesWritten?: number; error?: string }>;
  receiveModFinish?: (opts: {
    transferId: string;
    downloadedAt?: number;
  }) => Promise<{ ok: boolean; savedPath?: string; downloadsDir?: string; error?: string }>;
  receiveModAbort?: (transferId: string) => Promise<{ ok: boolean }>;
  openVortexDownloadsFolder?: (gameId: string, nexusDomain?: string) => Promise<{ ok: boolean; path?: string }>;
  showNativeNotification?: (opts: { title: string; body: string }) => Promise<{ ok: boolean }>;
  getAppVersion?: () => Promise<{ version: string; isPortable: boolean; isVortexExtension?: boolean; exePath?: string }>;
  checkAppUpdate?: (serverUrl: string) => Promise<UpdateCheckResult>;
  downloadAndInstallUpdate?: (opts: {
    serverUrl: string;
    expectedSha256?: string;
    fileName?: string;
  }) => Promise<{ ok: boolean; relaunching?: boolean; extensionUpdated?: boolean; error?: string }>;
  onUpdateProgress?: (cb: (progress: UpdateProgressInfo) => void) => () => void;
}

declare global {
  interface Window {
    __VORTEXLINK_CONFIG__?: VortexDesktopConfig;
    __VLEXT_BOOT__?: {
      token?: string;
      lang?: string;
      serverUrl?: string;
    };
    vortexNative?: VortexNativeBridge;
  }
}

export const APP_VERSION = '1.3.2';
export const DEFAULT_DESKTOP_SIGNALING_URL = 'https://vortexlink.wispbyte.app';

export function isVortexExtensionRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.__VORTEXLINK_CONFIG__?.isVortexExtension);
}

export function isDesktopRuntime(): boolean {
  if (import.meta.env.VITE_DESKTOP_BUILD === 'true') return true;
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.__VORTEXLINK_CONFIG__?.isElectron) ||
    Boolean(window.__VORTEXLINK_CONFIG__?.isVortexExtension) ||
    window.location.protocol === 'file:'
  );
}

function isUnreachableInDesktop(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (!lower) return true;
  // Ephemeral preview Cloud Run URLs require auth cookies and drop/isolate WebSocket tunnels
  if ((lower.startsWith('ais-dev-') || lower.startsWith('ais-pre-')) && lower.endsWith('.run.app')) {
    return true;
  }
  return false;
}

export function normalizeServerUrl(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  let withProtocol = trimmed;
  if (/^wss?:\/\//i.test(withProtocol)) {
    withProtocol = withProtocol.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  } else if (!/^https?:\/\//i.test(withProtocol)) {
    withProtocol = withProtocol.includes('.wispbyte.app')
      ? `https://${withProtocol}`
      : `http://${withProtocol}`;
  }

  try {
    const parsed = new URL(withProtocol);
    if (isDesktopRuntime() && isUnreachableInDesktop(parsed.hostname)) {
      return DEFAULT_DESKTOP_SIGNALING_URL;
    }
    // Wispbyte *.wispbyte.app subdomains are proxied by Cloudflare over HTTPS/WSS port 443 (raw container ports timeout)
    if (parsed.hostname.endsWith('.wispbyte.app')) {
      return `https://${parsed.hostname}`;
    }
    return parsed.origin;
  } catch {
    return isDesktopRuntime() ? DEFAULT_DESKTOP_SIGNALING_URL : withProtocol;
  }
}

export function getApiBaseUrl(): string {
  const desktopUrl = normalizeServerUrl(window.__VORTEXLINK_CONFIG__?.serverUrl);
  if (desktopUrl) {
    return desktopUrl;
  }
  const envUrl = normalizeServerUrl(import.meta.env.VITE_SIGNALING_URL as string | undefined);
  if (envUrl) {
    return envUrl;
  }
  if (isDesktopRuntime()) {
    return DEFAULT_DESKTOP_SIGNALING_URL;
  }
  return '';
}

export function getWebSocketUrl(): string {
  const apiBase = getApiBaseUrl();
  if (apiBase) {
    try {
      const parsed = new URL(apiBase);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}/ws`;
    } catch {
      // Fall through
    }
  }
  if (isDesktopRuntime()) {
    return 'wss://vortexlink.wispbyte.app/ws';
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getShareBaseUrl(): string {
  const apiBase = getApiBaseUrl();
  if (apiBase) return apiBase;
  return `${window.location.origin}${window.location.pathname}`.replace(/\/+$/, '');
}

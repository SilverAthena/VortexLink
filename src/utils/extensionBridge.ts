import {
  DEFAULT_DESKTOP_SIGNALING_URL,
  type UpdateProgressInfo,
  type VortexNativeBridge,
  type VortexRecentDownload,
} from './serverConfig';

// Token lives strictly in JS module memory (never written to localStorage/sessionStorage)
let extensionSessionToken = '';
const updateProgressListeners = new Set<(info: UpdateProgressInfo) => void>();
const watchedDownloadListeners = new Set<(file: VortexRecentDownload) => void>();
let downloadsWatcherActive = false;
let downloadsPollTimer: ReturnType<typeof setInterval> | null = null;
let downloadsPollInFlight = false;

// Pending localStorage -> PC disk (%APPDATA%\VortexLink\extension-storage.json) sync queue
let pendingClear = false;
const pendingSet: Record<string, string> = {};
const pendingRemove = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let storageHookInstalled = false;

function emitUpdateProgress(info: UpdateProgressInfo): void {
  for (const listener of updateProgressListeners) {
    try {
      listener(info);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function syncDownloadsPollLoop(): void {
  const shouldRun = downloadsWatcherActive && watchedDownloadListeners.size > 0;
  if (!shouldRun) {
    if (downloadsPollTimer) {
      clearInterval(downloadsPollTimer);
      downloadsPollTimer = null;
    }
    return;
  }
  if (downloadsPollTimer) return;
  downloadsPollTimer = setInterval(() => {
    if (downloadsPollInFlight || !extensionSessionToken) return;
    downloadsPollInFlight = true;
    void callExtensionRpc<{ ok?: boolean; files?: VortexRecentDownload[] }>('pollWatchedDownloads')
      .then((res) => {
        if (!res?.ok || !Array.isArray(res.files) || res.files.length === 0) return;
        for (const file of res.files) {
          for (const listener of watchedDownloadListeners) {
            try {
              listener(file);
            } catch {
              // Ignore subscriber errors
            }
          }
        }
      })
      .catch(() => {
        // Ignore transient loopback errors
      })
      .finally(() => {
        downloadsPollInFlight = false;
      });
  }, 2500);
}

async function callExtensionRpc<T = unknown>(method: string, args: unknown[] = []): Promise<T> {
  const res = await fetch('/vlext-rpc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-VLExt-Token': extensionSessionToken,
    },
    body: JSON.stringify({ method, args }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Extension RPC error (HTTP ${res.status})`);
  }
  return (await res.json()) as T;
}

function flushDiskStorage(keepalive = false): void {
  if (!extensionSessionToken) return;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const hasSet = Object.keys(pendingSet).length > 0;
  const hasRemove = pendingRemove.size > 0;
  if (!pendingClear && !hasSet && !hasRemove) return;

  const payload: {
    clear?: boolean;
    set?: Record<string, string>;
    remove?: string[];
  } = {};
  if (pendingClear) payload.clear = true;
  if (hasSet) {
    payload.set = { ...pendingSet };
    for (const k of Object.keys(pendingSet)) delete pendingSet[k];
  }
  if (hasRemove) {
    payload.remove = Array.from(pendingRemove);
    pendingRemove.clear();
  }
  pendingClear = false;

  void fetch('/vlext-storage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-VLExt-Token': extensionSessionToken,
    },
    body: JSON.stringify(payload),
    keepalive,
  }).catch(() => {
    // Ignore transient errors if Vortex is shutting down
  });
}

function scheduleDiskFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushDiskStorage(false);
  }, 120);
}

async function hydrateAndHookDiskStorage(): Promise<void> {
  if (typeof window === 'undefined' || !window.localStorage) return;

  const origSetItem = Storage.prototype.setItem;
  const origRemoveItem = Storage.prototype.removeItem;
  const origClear = Storage.prototype.clear;

  // 1. Hydrate localStorage from PC disk (%APPDATA%\VortexLink\extension-storage.json)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const res = await fetch('/vlext-storage', {
      method: 'GET',
      headers: { 'X-VLExt-Token': extensionSessionToken },
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const parsed = (await res.json()) as { ok?: boolean; data?: Record<string, string> };
      const diskData = parsed?.data && typeof parsed.data === 'object' ? parsed.data : {};
      const diskKeys = Object.keys(diskData);

      if (diskKeys.length > 0) {
        // Restore saved session from PC disk into browser localStorage
        for (const [k, v] of Object.entries(diskData)) {
          if (typeof v === 'string') {
            try {
              origSetItem.call(window.localStorage, k, v);
            } catch {
              // Ignore storage quota errors
            }
          }
        }
      } else if (window.localStorage.length > 0) {
        // First upgrade: migrate any existing browser localStorage keys to PC disk
        const toSeed: Record<string, string> = {};
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (!k) continue;
          const v = window.localStorage.getItem(k);
          if (typeof v === 'string') toSeed[k] = v;
        }
        if (Object.keys(toSeed).length > 0) {
          Object.assign(pendingSet, toSeed);
          flushDiskStorage(false);
        }
      }
    }
  } catch {
    // Non-fatal: continue with browser localStorage
  }

  // 2. Mirror all future localStorage mutations automatically onto PC disk
  if (!storageHookInstalled) {
    storageHookInstalled = true;

    Storage.prototype.setItem = function (key: string, value: string): void {
      origSetItem.call(this, key, value);
      if (this === window.localStorage) {
        const k = String(key);
        pendingRemove.delete(k);
        pendingSet[k] = String(value);
        scheduleDiskFlush();
      }
    };

    Storage.prototype.removeItem = function (key: string): void {
      origRemoveItem.call(this, key);
      if (this === window.localStorage) {
        const k = String(key);
        delete pendingSet[k];
        pendingRemove.add(k);
        scheduleDiskFlush();
      }
    };

    Storage.prototype.clear = function (): void {
      origClear.call(this);
      if (this === window.localStorage) {
        for (const k of Object.keys(pendingSet)) delete pendingSet[k];
        pendingRemove.clear();
        pendingClear = true;
        scheduleDiskFlush();
      }
    };

    window.addEventListener('pagehide', () => flushDiskStorage(true));
    window.addEventListener('beforeunload', () => flushDiskStorage(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushDiskStorage(true);
      }
    });
  }
}

export async function initVortexExtensionBridge(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.vortexNative && window.__VORTEXLINK_CONFIG__?.isElectron) {
    // Already running inside Electron desktop wrapper
    return false;
  }

  // Only allow the loopback Vortex Extension bridge on 127.0.0.1 / localhost
  const host = window.location.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return false;
  }

  const params = new URLSearchParams(window.location.search);
  const boot = window.__VLEXT_BOOT__;
  // Immediately delete boot object from window once captured into module memory
  if (boot) {
    try {
      delete window.__VLEXT_BOOT__;
    } catch {
      window.__VLEXT_BOOT__ = undefined;
    }
  }

  const rawToken = String(boot?.token || params.get('vlext') || '').trim();
  if (!rawToken || !/^[a-f0-9]{16,128}$/i.test(rawToken)) {
    return false;
  }

  extensionSessionToken = rawToken;
  const rawLang = String(boot?.lang || params.get('vllang') || '').trim().toLowerCase();
  const initialLanguage: 'fr' | 'en' | undefined =
    rawLang === 'en' ? 'en' : rawLang === 'fr' ? 'fr' : undefined;

  // Strip any legacy query token/lang params from the URL bar / history
  if (params.has('vlext') || params.has('vllang')) {
    try {
      params.delete('vlext');
      params.delete('vllang');
      const qs = params.toString();
      const cleanedUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      window.history.replaceState({}, document.title, cleanedUrl);
    } catch {
      // Ignore history API restriction
    }
  }

  const configuredServerUrl =
    String(boot?.serverUrl || '').trim() ||
    (typeof import.meta.env.VITE_SIGNALING_URL === 'string' && import.meta.env.VITE_SIGNALING_URL.trim()) ||
    DEFAULT_DESKTOP_SIGNALING_URL;

  window.__VORTEXLINK_CONFIG__ = {
    isElectron: false,
    isVortexExtension: true,
    serverUrl: configuredServerUrl,
    initialLanguage,
  };

  const bridge: VortexNativeBridge = {
    discoverVortexGames: () => callExtensionRpc('discoverVortexGames'),
    discoverExternalModFolders: (gameId, gameName) =>
      callExtensionRpc('discoverExternalModFolders', [gameId, gameName]),
    scanVortexGame: (gameId, nexusDomain) =>
      callExtensionRpc('scanVortexGame', [gameId, nexusDomain]),
    scanCustomPath: (folderPath) => callExtensionRpc('scanCustomPath', [folderPath]),
    scanExternalFolder: (folderPath, gameId) =>
      callExtensionRpc('scanExternalFolder', [folderPath, gameId]),
    pickVortexFolder: () => callExtensionRpc<string | null>('pickVortexFolder'),
    pickLocalModArchive: () => callExtensionRpc('pickLocalModArchive'),
    copyFileToVortexDownloads: (opts) => callExtensionRpc('copyFileToVortexDownloads', [opts]),
    deleteModFromDisk: (opts) => callExtensionRpc('deleteModFromDisk', [opts]),
    toggleExternalModEnabled: (opts) => callExtensionRpc('toggleExternalModEnabled', [opts]),
    openFolderInExplorer: (folderPath) => callExtensionRpc('openFolderInExplorer', [folderPath]),
    openVortexDownloadsFolder: (gameId, nexusDomain) =>
      callExtensionRpc('openVortexDownloadsFolder', [gameId, nexusDomain]),
    detectGameExe: (gameId, gameName) => callExtensionRpc('detectGameExe', [gameId, gameName]),
    pickGameExe: () => callExtensionRpc<string | null>('pickGameExe'),
    runGameLaunchTest: (opts) => callExtensionRpc('runGameLaunchTest', [opts]),
    stopGameProcess: (pid) => callExtensionRpc('stopGameProcess', [pid]),
    bisectPrepare: (stagingPath, exePath, gameId) =>
      callExtensionRpc('bisectPrepare', [stagingPath, exePath, gameId]),
    bisectSetActiveMods: (stagingPath, activeFolderNames, exePath, gameId) =>
      callExtensionRpc('bisectSetActiveMods', [stagingPath, activeFolderNames, exePath, gameId]),
    bisectRestoreAllMods: (stagingPath, exePath) =>
      callExtensionRpc('bisectRestoreAllMods', [stagingPath, exePath]),
    autoDownloadSyncPack: (opts) => callExtensionRpc('autoDownloadSyncPack', [opts]),
    auditInGameMods: (opts) => callExtensionRpc('auditInGameMods', [opts]),
    createModSnapshot: (opts) => callExtensionRpc('createModSnapshot', [opts]),
    listModSnapshots: (gameId) => callExtensionRpc('listModSnapshots', [gameId]),
    restoreModSnapshot: (opts) => callExtensionRpc('restoreModSnapshot', [opts]),
    deleteModSnapshot: (opts) => callExtensionRpc('deleteModSnapshot', [opts]),
    syncMissingStagingToGame: (opts) => callExtensionRpc('syncMissingStagingToGame', [opts]),
    pickModFilesForSafeUpdate: () => callExtensionRpc('pickModFilesForSafeUpdate'),
    safeUpdateModsInFolder: (opts) => callExtensionRpc('safeUpdateModsInFolder', [opts]),
    receiveModBegin: (opts) => callExtensionRpc('receiveModBegin', [opts]),
    receiveModChunk: (opts) => callExtensionRpc('receiveModChunk', [opts]),
    receiveModFinish: (opts) => callExtensionRpc('receiveModFinish', [opts]),
    receiveModAbort: (transferId) => callExtensionRpc('receiveModAbort', [transferId]),
    listRecentVortexDownloads: (gameId, nexusDomain) =>
      callExtensionRpc('listRecentVortexDownloads', [gameId, nexusDomain]),
    startWatchVortexDownloads: async (gameId, nexusDomain) => {
      const res = await callExtensionRpc<{ ok: boolean; downloadsDir?: string; error?: string }>(
        'startWatchVortexDownloads',
        [gameId, nexusDomain],
      );
      if (res?.ok) {
        downloadsWatcherActive = true;
        syncDownloadsPollLoop();
      }
      return res;
    },
    stopWatchVortexDownloads: async () => {
      downloadsWatcherActive = false;
      syncDownloadsPollLoop();
      return callExtensionRpc<{ ok: boolean }>('stopWatchVortexDownloads');
    },
    onNewVortexDownload: (cb) => {
      watchedDownloadListeners.add(cb);
      syncDownloadsPollLoop();
      return () => {
        watchedDownloadListeners.delete(cb);
        syncDownloadsPollLoop();
      };
    },
    packageModForP2P: (opts) => callExtensionRpc('packageModForP2P', [opts]),
    packageLocalFileForP2P: (opts) => callExtensionRpc('packageLocalFileForP2P', [opts]),
    readP2PChunk: (opts) => callExtensionRpc('readP2PChunk', [opts]),
    cleanupP2PPackage: (transferId) => callExtensionRpc('cleanupP2PPackage', [transferId]),
    showNativeNotification: (opts) => callExtensionRpc('showNativeNotification', [opts]),
    getAppVersion: () => callExtensionRpc('getAppVersion'),
    checkAppUpdate: (serverUrl) => callExtensionRpc('checkAppUpdate', [serverUrl]),
    downloadAndInstallUpdate: async (opts) => {
      emitUpdateProgress({ phase: 'downloading', percent: 25 });
      try {
        const result = await callExtensionRpc<{
          ok: boolean;
          relaunching?: boolean;
          extensionUpdated?: boolean;
          error?: string;
        }>('downloadAndInstallUpdate', [opts]);
        if (result.ok) {
          emitUpdateProgress({ phase: 'done', percent: 100 });
        } else {
          emitUpdateProgress({ phase: 'error', percent: 0, detail: result.error });
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erreur de mise à jour';
        emitUpdateProgress({ phase: 'error', percent: 0, detail: message });
        return { ok: false, error: message };
      }
    },
    onUpdateProgress: (cb) => {
      updateProgressListeners.add(cb);
      return () => {
        updateProgressListeners.delete(cb);
      };
    },
  };

  window.vortexNative = bridge;

  // Hydrate persisted PC storage BEFORE React reads initial state from localStorage
  await hydrateAndHookDiskStorage();
  return true;
}

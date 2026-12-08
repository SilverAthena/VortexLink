import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bug,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Puzzle,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  generateExtensionBuildScript,
  generateWindowsBuildScript,
  generateWispbytePackageJson,
  generateWispbyteServerJs,
} from '../utils/desktopPackGenerator';
import {
  APP_VERSION,
  DEFAULT_DESKTOP_SIGNALING_URL,
  getApiBaseUrl,
  isDesktopRuntime,
  normalizeServerUrl,
  type UpdateReleaseInfo,
} from '../utils/serverConfig';
import { formatFileSize, triggerTextDownload } from '../utils/vortexParser';

interface BugReportItem {
  id: string;
  createdAt: number;
  reporter: string;
  category: string;
  description: string;
  context?: string;
}

interface AdminServerStatus {
  authConfigured: boolean;
  envConfigured: boolean;
  claimed: boolean;
  authenticated?: boolean;
  latest: UpdateReleaseInfo | null;
  latestExtension: UpdateReleaseInfo | null;
}

interface OwnerBuildPackModalProps {
  open: boolean;
  adminToken: string | null;
  onAdminAuthenticated: (token: string) => void;
  onAdminLogout: () => void;
  onClose: () => void;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function getDefaultAuthServerUrl(): string {
  const apiBase = getApiBaseUrl();
  if (apiBase) return apiBase;
  if (typeof window !== 'undefined' && window.location.protocol !== 'file:') {
    return window.location.origin;
  }
  return DEFAULT_DESKTOP_SIGNALING_URL;
}

async function adminFetch(base: string, apiPath: string, init?: RequestInit): Promise<Response> {
  const canUseBridge =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    base === DEFAULT_DESKTOP_SIGNALING_URL &&
    window.location.origin !== DEFAULT_DESKTOP_SIGNALING_URL;

  try {
    const directRes = await fetch(`${base}${apiPath}`, init);
    if (canUseBridge && (directRes.status === 403 || directRes.status >= 500)) {
      return await fetch(`${window.location.origin}/api/wispbyte-bridge${apiPath}`, init);
    }
    return directRes;
  } catch (directErr) {
    if (!canUseBridge) {
      throw directErr;
    }
    return await fetch(`${window.location.origin}/api/wispbyte-bridge${apiPath}`, init);
  }
}

export function OwnerBuildPackModal({
  open,
  adminToken,
  onAdminAuthenticated,
  onAdminLogout,
  onClose,
}: OwnerBuildPackModalProps) {
  const isDesktop = isDesktopRuntime();
  const [authServerUrl, setAuthServerUrl] = useState<string>(() => getDefaultAuthServerUrl());
  const [buildTargetUrl, setBuildTargetUrl] = useState<string>(DEFAULT_DESKTOP_SIGNALING_URL);

  // Server status & login gate state (strictly in memory — never persisted)
  const [serverStatus, setServerStatus] = useState<AdminServerStatus | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [serverReachError, setServerReachError] = useState<string | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Unlocked panel state
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [bugReports, setBugReports] = useState<BugReportItem[]>([]);
  const [loadingBugs, setLoadingBugs] = useState(false);
  const [releaseVersion, setReleaseVersion] = useState(APP_VERSION);
  const [releaseNotes, setReleaseNotes] = useState('');
  const [publishTarget, setPublishTarget] = useState<'exe' | 'extension'>('exe');
  const [selectedExeFile, setSelectedExeFile] = useState<File | null>(null);
  const [uploadingRelease, setUploadingRelease] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [releaseFeedback, setReleaseFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [downloadingExtZip, setDownloadingExtZip] = useState(false);
  const [downloadingSourceZip, setDownloadingSourceZip] = useState(false);
  const [extDownloadFeedback, setExtDownloadFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const resolvedAuthBase = normalizeServerUrl(authServerUrl) || getDefaultAuthServerUrl();

  const fetchServerStatus = useCallback(async () => {
    setCheckingServer(true);
    setServerReachError(null);
    const base = normalizeServerUrl(authServerUrl) || getDefaultAuthServerUrl();
    try {
      const headers: Record<string, string> = {};
      if (adminToken) {
        headers.Authorization = `Bearer ${adminToken}`;
      }
      let lastErrMsg = '';
      let res = await adminFetch(base, '/api/admin/status', { headers }).catch((e) => {
        lastErrMsg = e instanceof Error ? e.message : String(e);
        return null;
      });
      if (!res || res.status === 404) {
        res = await adminFetch(base, '/api/updates/status', { headers }).catch((e) => {
          if (!lastErrMsg) lastErrMsg = e instanceof Error ? e.message : String(e);
          return null;
        });
      }
      if (!res || !res.ok) {
        setServerStatus(null);
        const detail = res ? ` (HTTP ${res.status})` : lastErrMsg ? ` (${lastErrMsg})` : '';
        setServerReachError(
          `Impossible de joindre le serveur (${base})${detail}. Vérifiez que votre serveur est en ligne.`,
        );
        return null;
      }
      const data = (await res.json()) as {
        authConfigured?: boolean;
        envConfigured?: boolean;
        claimed?: boolean;
        authenticated?: boolean;
        latest?: UpdateReleaseInfo | null;
        latestExtension?: UpdateReleaseInfo | null;
      };
      const status: AdminServerStatus = {
        authConfigured: Boolean(data.authConfigured),
        envConfigured: Boolean(data.envConfigured),
        claimed: Boolean(data.claimed),
        authenticated: data.authenticated,
        latest: data.latest || null,
        latestExtension: data.latestExtension || null,
      };
      setServerStatus(status);
      if (adminToken && data.authenticated === false) {
        onAdminLogout();
      }
      return status;
    } catch {
      setServerStatus(null);
      setServerReachError(`Serveur injoignable (${base}).`);
      return null;
    } finally {
      setCheckingServer(false);
    }
  }, [adminToken, authServerUrl, onAdminLogout]);

  const loadProtectedAdminData = useCallback(async () => {
    if (!adminToken) return;
    setLoadingBugs(true);
    const base = normalizeServerUrl(authServerUrl) || getDefaultAuthServerUrl();
    const authHeaders = { Authorization: `Bearer ${adminToken}` };
    try {
      const [bugRes] = await Promise.all([
        adminFetch(base, '/api/bug-reports', { headers: authHeaders }).catch(() => null),
        fetchServerStatus(),
      ]);
      if (bugRes) {
        if (bugRes.status === 401) {
          onAdminLogout();
          setAuthError('Votre session administrateur a expiré. Veuillez saisir à nouveau votre code.');
          return;
        }
        if (bugRes.ok) {
          const data = (await bugRes.json()) as { reports?: BugReportItem[] };
          setBugReports(Array.isArray(data.reports) ? data.reports : []);
        }
      }
    } finally {
      setLoadingBugs(false);
    }
  }, [adminToken, authServerUrl, fetchServerStatus, onAdminLogout]);

  useEffect(() => {
    if (!open) return;
    setAuthError(null);
    if (adminToken) {
      void loadProtectedAdminData();
    } else {
      void fetchServerStatus();
    }
  }, [open, adminToken, fetchServerStatus, loadProtectedAdminData]);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = passcodeInput.trim();
    if (!code) {
      setAuthError('Veuillez saisir votre code administrateur.');
      return;
    }
    setSubmittingAuth(true);
    setAuthError(null);
    const base = resolvedAuthBase;
    try {
      const res = await adminFetch(base, '/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: code }),
      });

      if (res.status === 404) {
        setAuthError(
          'Votre serveur Wispbyte utilise encore une ancienne version de server.js. Mettez à jour server.js sur Wispbyte puis réessayez.',
        );
        return;
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        needsSetup?: boolean;
        error?: string;
      };

      if (data.needsSetup) {
        await fetchServerStatus();
        setAuthError(data.error || 'Aucun code n’est encore défini sur ce serveur.');
        return;
      }

      if (!res.ok || !data.token) {
        setAuthError(data.error || `Accès refusé (HTTP ${res.status}).`);
        return;
      }

      setPasscodeInput('');
      setConfirmPasscodeInput('');
      setShowPasscode(false);
      onAdminAuthenticated(data.token);
    } catch {
      setAuthError(`Erreur réseau : impossible de contacter ${base}.`);
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleFirstRunClaimSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = passcodeInput.trim();
    if (code.length < 8) {
      setAuthError('Le code administrateur doit contenir au moins 8 caractères.');
      return;
    }
    if (code !== confirmPasscodeInput.trim()) {
      setAuthError('Les deux codes ne correspondent pas.');
      return;
    }
    setSubmittingAuth(true);
    setAuthError(null);
    const base = resolvedAuthBase;
    try {
      let res = await adminFetch(base, '/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: code }),
      });
      if (res.status === 404) {
        res = await adminFetch(base, '/api/updates/claim-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passphrase: code }),
        });
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setAuthError(data.error || `Impossible d’enregistrer le code (HTTP ${res.status}).`);
        return;
      }

      if (data.token) {
        setPasscodeInput('');
        setConfirmPasscodeInput('');
        setShowPasscode(false);
        onAdminAuthenticated(data.token);
        return;
      }

      // If older server.js didn't return a session token on claim, refresh status
      await fetchServerStatus();
      setAuthError(
        'Code enregistré sur le serveur ! Mettez à jour server.js sur Wispbyte pour activer la connexion par session.',
      );
    } catch {
      setAuthError(`Erreur réseau : impossible de contacter ${base}.`);
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleLockAdmin = async () => {
    const tokenToRevoke = adminToken;
    onAdminLogout();
    setBugReports([]);
    setReleaseFeedback(null);
    setPasscodeInput('');
    setConfirmPasscodeInput('');
    if (tokenToRevoke) {
      try {
        await adminFetch(resolvedAuthBase, '/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenToRevoke}` },
        });
      } catch {
        // Ignore network errors during logout
      }
    }
  };

  const handleDeleteBugReport = async (id: string) => {
    if (!adminToken) return;
    setBugReports((prev) => prev.filter((r) => r.id !== id));
    try {
      const res = await adminFetch(resolvedAuthBase, `/api/bug-reports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        onAdminLogout();
      }
    } catch {
      // Ignore
    }
  };

  const handlePublishRelease = async () => {
    if (!adminToken) {
      onAdminLogout();
      return;
    }
    if (!selectedExeFile) {
      setReleaseFeedback({
        ok: false,
        text:
          publishTarget === 'extension'
            ? 'Sélectionnez d’abord votre archive d’extension Vortex (.zip).'
            : 'Sélectionnez d’abord votre fichier VortexLink (.exe).',
      });
      return;
    }
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(releaseVersion.trim())) {
      setReleaseFeedback({ ok: false, text: 'Version invalide (exemple : 1.3.2).' });
      return;
    }

    setUploadingRelease(true);
    setUploadPercent(2);
    setReleaseFeedback(null);
    const base = resolvedAuthBase;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    try {
      const initRes = await adminFetch(base, '/api/updates/upload-init', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          target: publishTarget,
          version: releaseVersion.trim(),
          fileName: selectedExeFile.name,
          notes: releaseNotes.trim(),
          totalBytes: selectedExeFile.size,
        }),
      });
      if (initRes.status === 401) {
        onAdminLogout();
        setAuthError('Session administrateur expirée. Veuillez saisir votre code à nouveau.');
        return;
      }
      const initData = (await initRes.json().catch(() => ({}))) as {
        uploadId?: string;
        chunkSize?: number;
        error?: string;
      };
      if (!initRes.ok || !initData.uploadId) {
        throw new Error(initData.error || `HTTP ${initRes.status}`);
      }

      const chunkSize = initData.chunkSize || 4 * 1024 * 1024;
      const totalChunks = Math.ceil(selectedExeFile.size / chunkSize);
      for (let i = 0; i < totalChunks; i++) {
        const slice = selectedExeFile.slice(i * chunkSize, (i + 1) * chunkSize);
        const buf = await slice.arrayBuffer();
        const dataBase64 = arrayBufferToBase64(buf);
        const chunkRes = await adminFetch(base, '/api/updates/upload-chunk', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            uploadId: initData.uploadId,
            chunkIndex: i,
            dataBase64,
          }),
        });
        if (chunkRes.status === 401) {
          onAdminLogout();
          throw new Error('Session administrateur expirée.');
        }
        if (!chunkRes.ok) {
          const errData = (await chunkRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `Erreur morceau ${i + 1}/${totalChunks}`);
        }
        setUploadPercent(Math.min(96, Math.round(((i + 1) / totalChunks) * 95)));
      }

      const finishRes = await adminFetch(base, '/api/updates/upload-finish', {
        method: 'POST',
        headers,
        body: JSON.stringify({ uploadId: initData.uploadId }),
      });
      if (finishRes.status === 401) {
        onAdminLogout();
        throw new Error('Session administrateur expirée.');
      }
      const finishData = (await finishRes.json().catch(() => ({}))) as {
        latest?: UpdateReleaseInfo;
        error?: string;
      };
      if (!finishRes.ok) {
        throw new Error(finishData.error || `HTTP ${finishRes.status}`);
      }

      setUploadPercent(100);
      setSelectedExeFile(null);
      setReleaseNotes('');
      setReleaseFeedback({
        ok: true,
        text:
          publishTarget === 'extension'
            ? `Extension Vortex v${finishData.latest?.version || releaseVersion} publiée ! Tous les utilisateurs de l’extension recevront automatiquement la mise à jour dans Vortex.`
            : `Logiciel PC v${finishData.latest?.version || releaseVersion} publié ! Le bouton « Mise à jour » le proposera automatiquement à vos amis.`,
      });
      await loadProtectedAdminData();
    } catch (err) {
      setReleaseFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur lors de la publication.',
      });
    } finally {
      setUploadingRelease(false);
    }
  };

  if (!open) return null;

  const handleDownloadWispbyteServer = () => {
    triggerTextDownload('server.js', generateWispbyteServerJs(), 'application/javascript');
  };

  const handleDownloadWispbytePackage = () => {
    triggerTextDownload('package.json', generateWispbytePackageJson(), 'application/json');
  };

  const handleDownloadWindowsBuilder = () => {
    const targetUrl = buildTargetUrl.trim() || DEFAULT_DESKTOP_SIGNALING_URL;
    triggerTextDownload('Build-VortexLink-PC.ps1', generateWindowsBuildScript(targetUrl));
  };

  const handleDownloadExtensionBuilder = () => {
    const targetUrl = buildTargetUrl.trim() || DEFAULT_DESKTOP_SIGNALING_URL;
    triggerTextDownload('Build-VortexLink-Extension.ps1', generateExtensionBuildScript(targetUrl));
  };

  const handleDownloadExtensionZipDirect = async () => {
    setDownloadingExtZip(true);
    setExtDownloadFeedback(null);
    const targetUrl = normalizeServerUrl(buildTargetUrl) || DEFAULT_DESKTOP_SIGNALING_URL;
    const query = `serverUrl=${encodeURIComponent(targetUrl)}`;

    const candidates: Array<{ url: string; withAuth: boolean }> = [];
    if (
      typeof window !== 'undefined' &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:')
    ) {
      candidates.push({ url: `${window.location.origin}/api/extension/build-zip?${query}`, withAuth: false });
    }
    if (resolvedAuthBase && (!candidates[0] || !candidates[0].url.startsWith(resolvedAuthBase))) {
      candidates.push({ url: `${resolvedAuthBase}/api/extension/build-zip?${query}`, withAuth: true });
    }
    if (resolvedAuthBase) {
      candidates.push({ url: `${resolvedAuthBase}/api/updates/extension/download`, withAuth: false });
    }

    try {
      let successRes: Response | null = null;
      for (const candidate of candidates) {
        try {
          const headers: Record<string, string> = {};
          if (candidate.withAuth && adminToken) {
            headers.Authorization = `Bearer ${adminToken}`;
          }
          const res = await fetch(candidate.url, { headers });
          if (res.ok) {
            successRes = res;
            break;
          }
        } catch {
          // Try next candidate
        }
      }

      if (!successRes) {
        setExtDownloadFeedback({
          ok: false,
          text: 'Archive non disponible depuis ce serveur. Utilisez « Télécharger Build-VortexLink-Extension.ps1 » juste à côté pour générer le .zip en 5 secondes sur votre PC.',
        });
        return;
      }

      const blob = await successRes.blob();
      const ver = successRes.headers.get('X-VortexLink-Version') || APP_VERSION;
      const fileName = `VortexLink-Vortex-Extension-${ver}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 15000);

      setExtDownloadFeedback({
        ok: true,
        text: `${fileName} téléchargé (${formatFileSize(blob.size)}) — glissez-déposez ce fichier dans Vortex → Extensions !`,
      });
    } catch (err) {
      setExtDownloadFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur lors du téléchargement de l’extension.',
      });
    } finally {
      setDownloadingExtZip(false);
    }
  };

  const handleDownloadGitHubSourceZip = async () => {
    setDownloadingSourceZip(true);
    setExtDownloadFeedback(null);

    const candidates: string[] = [];
    if (
      typeof window !== 'undefined' &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:')
    ) {
      candidates.push(`${window.location.origin}/api/github/source-zip`);
    }
    if (resolvedAuthBase && (!candidates[0] || !candidates[0].startsWith(resolvedAuthBase))) {
      candidates.push(`${resolvedAuthBase}/api/github/source-zip`);
    }

    try {
      let successRes: Response | null = null;
      for (const url of candidates) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            successRes = res;
            break;
          }
        } catch {
          // Try next candidate
        }
      }

      if (!successRes) {
        setExtDownloadFeedback({
          ok: false,
          text: 'Archive source indisponible depuis ce serveur. Lancez cette action depuis l’application web locale.',
        });
        return;
      }

      const blob = await successRes.blob();
      const ver = successRes.headers.get('X-VortexLink-Version') || APP_VERSION;
      const fileName = `VortexLink-Source-${ver}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 15000);

      setExtDownloadFeedback({
        ok: true,
        text: `${fileName} téléchargé (${formatFileSize(blob.size)}) — extrayez le ZIP et uploadez son contenu sur votre dépôt GitHub public pour Nexus Mods.`,
      });
    } catch (err) {
      setExtDownloadFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur lors du téléchargement du code source GitHub.',
      });
    } finally {
      setDownloadingSourceZip(false);
    }
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(
        'powershell -ExecutionPolicy Bypass -File .\\Build-VortexLink-PC.ps1',
      );
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  // ── LOCKED GATE VIEW (Requires Server-Verified Passcode) ──────────────────
  if (!adminToken) {
    const needsSetup = Boolean(serverStatus && !serverStatus.authConfigured);
    const localWebOrigin =
      !isDesktop && typeof window !== 'undefined' && window.location.protocol !== 'file:'
        ? window.location.origin
        : null;

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-[2px] p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-gate-title"
      >
        <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h2 id="admin-gate-title" className="font-display text-base font-bold text-slate-100">
                  Mode Administrateur
                </h2>
                <p className="text-[11px] text-slate-400">
                  Accès protégé par vérification serveur
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            {/* Target server selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="admin-server-url" className="text-[11px] font-medium text-slate-400">
                  Serveur à administrer
                </label>
                <div className="flex items-center gap-2">
                  {localWebOrigin && authServerUrl !== localWebOrigin && (
                    <button
                      type="button"
                      onClick={() => setAuthServerUrl(localWebOrigin)}
                      className="text-[11px] text-slate-400 hover:text-amber-300 underline underline-offset-2"
                    >
                      Serveur actuel
                    </button>
                  )}
                  {authServerUrl !== DEFAULT_DESKTOP_SIGNALING_URL && (
                    <button
                      type="button"
                      onClick={() => setAuthServerUrl(DEFAULT_DESKTOP_SIGNALING_URL)}
                      className="text-[11px] text-amber-400 hover:text-amber-300 underline underline-offset-2"
                    >
                      Wispbyte
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="admin-server-url"
                  type="text"
                  value={authServerUrl}
                  onChange={(e) => setAuthServerUrl(e.target.value)}
                  placeholder={DEFAULT_DESKTOP_SIGNALING_URL}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-xs text-slate-200 focus:outline-none focus:border-amber-500/70"
                />
                <button
                  type="button"
                  onClick={() => void fetchServerStatus()}
                  disabled={checkingServer}
                  title="Vérifier la connexion au serveur"
                  className="px-2.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-slate-300 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingServer ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {checkingServer && !serverStatus ? (
              <div className="py-6 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                <span>Connexion sécurisée au serveur...</span>
              </div>
            ) : serverReachError ? (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{serverReachError}</span>
              </div>
            ) : needsSetup ? (
              <form onSubmit={(e) => void handleFirstRunClaimSubmit(e)} className="space-y-3.5">
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
                  <strong>Première configuration :</strong> aucun code admin n’est encore enregistré sur ce serveur. Définissez votre code secret ci-dessous (il sera chiffré côté serveur et jamais stocké dans le .exe).
                </div>

                <div>
                  <label htmlFor="admin-claim-code" className="block text-xs text-slate-300 mb-1.5">
                    Nouveau code administrateur
                  </label>
                  <div className="relative">
                    <input
                      id="admin-claim-code"
                      type={showPasscode ? 'text' : 'password'}
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      autoFocus
                      autoComplete="new-password"
                      placeholder="Minimum 8 caractères"
                      className="w-full pl-3 pr-10 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                      aria-label={showPasscode ? 'Masquer le code' : 'Afficher le code'}
                    >
                      {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="admin-claim-confirm" className="block text-xs text-slate-300 mb-1.5">
                    Confirmer le code
                  </label>
                  <input
                    id="admin-claim-confirm"
                    type={showPasscode ? 'text' : 'password'}
                    value={confirmPasscodeInput}
                    onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Retapez votre code"
                    className="w-full px-3 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                  />
                </div>

                {authError && (
                  <p className="text-xs text-red-400 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submittingAuth || passcodeInput.trim().length < 8}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40"
                >
                  {submittingAuth ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {submittingAuth ? 'Enregistrement...' : 'Enregistrer et ouvrir le Mode Admin'}
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3.5">
                <div>
                  <label htmlFor="admin-passcode" className="flex items-center gap-1.5 text-xs text-slate-300 mb-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    Code d’accès administrateur
                  </label>
                  <div className="relative">
                    <input
                      id="admin-passcode"
                      type={showPasscode ? 'text' : 'password'}
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      autoFocus
                      autoComplete="off"
                      placeholder="Saisissez votre code secret"
                      className="w-full pl-3 pr-10 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-amber-500/70"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                      aria-label={showPasscode ? 'Masquer le code' : 'Afficher le code'}
                    >
                      {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {authError && (
                  <p className="text-xs text-red-400 flex items-start gap-1.5 leading-relaxed">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submittingAuth || !passcodeInput.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40"
                >
                  {submittingAuth ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {submittingAuth ? 'Vérification...' : 'Déverrouiller le Mode Admin'}
                </button>
              </form>
            )}
          </div>

          <div className="px-5 py-3 border-t border-slate-800 bg-[#0E1420] text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>Raccourci : Ctrl + Shift + A (ou 5 clics sur VortexLink)</span>
          </div>
        </div>
      </div>
    );
  }

  // ── UNLOCKED ADMIN PANEL ──────────────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-pack-title"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-[#111827] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Mode Administrateur déverrouillé ({resolvedAuthBase})</span>
            </div>
            <h2 id="owner-pack-title" className="font-display text-lg font-bold text-slate-100 mt-0.5">
              Panneau Admin — Mises à jour, Bugs & Build PC
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLockAdmin()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-red-500/15 border border-slate-700 hover:border-red-500/40 text-xs font-medium text-slate-300 hover:text-red-300 transition-colors"
              title="Verrouiller immédiatement le Mode Admin"
            >
              <LogOut className="w-3.5 h-3.5" />
              Verrouiller
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Step 1: Publish a new .exe or Vortex Extension (.zip) release directly onto Wispbyte */}
          <section className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Upload className="w-4 h-4 text-amber-400" />
                <span>1. Publier une mise à jour sur Wispbyte (.exe & Extension Vortex)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                {serverStatus?.latest && (
                  <span className="text-emerald-400">
                    PC : v{serverStatus.latest.version} ({formatFileSize(serverStatus.latest.sizeBytes)})
                  </span>
                )}
                {serverStatus?.latestExtension && (
                  <span className="text-cyan-400">
                    Ext : v{serverStatus.latestExtension.version} ({formatFileSize(serverStatus.latestExtension.sizeBytes)})
                  </span>
                )}
              </div>
            </div>

            {/* Dual target switcher: PC (.exe) vs Vortex Extension (.zip) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPublishTarget('exe');
                  setSelectedExeFile(null);
                  setReleaseFeedback(null);
                }}
                className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                  publishTarget === 'exe'
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                    : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                Logiciel PC (.exe)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPublishTarget('extension');
                  setSelectedExeFile(null);
                  setReleaseFeedback(null);
                }}
                className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                  publishTarget === 'extension'
                    ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300'
                    : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Puzzle className="w-3.5 h-3.5" />
                Extension Vortex (.zip)
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {publishTarget === 'extension' ? (
                <>
                  Sélectionnez votre archive <span className="font-mono text-slate-300">VortexLink-Vortex-Extension-*.zip</span> (sans aucun .exe). Les utilisateurs de l’extension recevront automatiquement une notification de mise à jour directement dans Vortex !
                </>
              ) : (
                <>
                  Sélectionnez votre <span className="font-mono text-slate-300">.exe portable</span> généré dans <span className="font-mono text-slate-300">release-pc</span> (envoi découpé en morceaux de 4 Mo pour passer Cloudflare sans limite). Vos amis n’auront plus qu’à cliquer sur <strong>Mise à jour</strong> !
                </>
              )}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Numéro de version (ex. 1.3.2)
                </label>
                <input
                  type="text"
                  value={releaseVersion}
                  onChange={(e) => setReleaseVersion(e.target.value)}
                  placeholder="1.3.2"
                  className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 font-mono text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {publishTarget === 'extension' ? 'Archive Extension Vortex (.zip)' : 'Fichier exécutable (.exe)'}
                </label>
                <input
                  key={publishTarget}
                  type="file"
                  accept={publishTarget === 'extension' ? '.zip' : '.exe'}
                  onChange={(e) => setSelectedExeFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-[#161F30] file:text-amber-300 file:font-medium hover:file:bg-[#1E293B]"
                />
              </div>
            </div>

            <textarea
              rows={2}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder="Notes de version (optionnel) : ex. Correction de bugs, nouvelles fonctionnalités..."
              className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70 resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                {selectedExeFile
                  ? `${selectedExeFile.name} (${formatFileSize(selectedExeFile.size)})`
                  : publishTarget === 'extension'
                    ? 'Aucune archive .zip sélectionnée'
                    : 'Aucun fichier .exe sélectionné'}
              </span>
              <button
                type="button"
                disabled={uploadingRelease || !selectedExeFile}
                onClick={() => void handlePublishRelease()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-40"
              >
                {uploadingRelease ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {uploadingRelease
                  ? `Envoi ${uploadPercent}%...`
                  : publishTarget === 'extension'
                    ? 'Publier l’Extension (.zip)'
                    : 'Publier le Logiciel PC (.exe)'}
              </button>
            </div>

            {uploadingRelease && (
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-200"
                  style={{ width: `${uploadPercent}%` }}
                />
              </div>
            )}

            {releaseFeedback && (
              <p className={`text-xs ${releaseFeedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {releaseFeedback.text}
              </p>
            )}
          </section>

          {/* Step 2: Protected Owner-Only Bug Reports Inbox */}
          <section className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Bug className="w-4 h-4 text-amber-400" />
                <span>2. Signalements de bugs reçus ({bugReports.length})</span>
              </div>
              <button
                type="button"
                onClick={() => void loadProtectedAdminData()}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-amber-400"
              >
                <RefreshCw className={`w-3 h-3 ${loadingBugs ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>
            {bugReports.length === 0 ? (
              <p className="text-xs text-slate-500">
                Aucun signalement en attente (les signalements envoyés depuis Paramètres arrivent ici de façon privée).
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {bugReports.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-lg bg-[#111827] border border-slate-800 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-semibold text-slate-200">
                        {r.reporter}{' '}
                        <span className="font-mono text-[11px] text-amber-400">[{r.category}]</span>
                      </p>
                      <p className="text-slate-300 break-words">{r.description}</p>
                      {r.context && (
                        <p className="font-mono text-[10px] text-slate-500 break-all">{r.context}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBugReport(r.id)}
                      className="p-1.5 rounded text-slate-500 hover:text-red-400 shrink-0"
                      title="Supprimer ce signalement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Step 3: Signaling server files (Wispbyte) */}
          <section className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Server className="w-4 h-4 text-amber-400" />
              <span>3. Fichiers serveur Wispbyte (server.js & package.json)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Sur Wispbyte, les sous-domaines <span className="font-mono text-slate-300">*.wispbyte.app</span> passent par Cloudflare en <strong>HTTPS sans numéro de port</strong> (ex. <span className="font-mono text-amber-300">https://vortexlink.wispbyte.app</span>).
            </p>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                URL du serveur à intégrer dans votre prochain .exe
              </label>
              <input
                type="text"
                value={buildTargetUrl}
                onChange={(e) => setBuildTargetUrl(e.target.value)}
                placeholder="https://vortexlink.wispbyte.app"
                className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 font-mono text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleDownloadWispbyteServer}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                Télécharger server.js (Wispbyte)
              </button>
              <button
                type="button"
                onClick={handleDownloadWispbytePackage}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-400" />
                Télécharger package.json (Wispbyte)
              </button>
            </div>
          </section>

          {/* Step 4: Windows Electron .exe compiler & Vortex Extension (.zip — Zero .exe) */}
          <section className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <HardDrive className="w-4 h-4 text-amber-400" />
              <span>4. Compiler VortexLink — Logiciel PC (.exe) & Extension Vortex (.zip)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              <span className="font-mono text-slate-300">Build-VortexLink-PC.ps1</span> génère à la fois le logiciel Windows (<span className="font-mono text-slate-300">.exe</span>) et l’<span className="font-mono text-cyan-300">Extension Vortex (.zip, sans aucun .exe)</span> prête pour Nexus Mods sans quarantaine antivirus. Vous pouvez aussi télécharger l’extension directement ci-dessous :
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadWindowsBuilder}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Télécharger Build-VortexLink-PC.ps1
              </button>
              <button
                type="button"
                disabled={downloadingExtZip}
                onClick={() => void handleDownloadExtensionZipDirect()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {downloadingExtZip ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Puzzle className="w-4 h-4" />
                )}
                {downloadingExtZip ? 'Création du .zip...' : 'Télécharger l’Extension Vortex (.zip)'}
              </button>
              <button
                type="button"
                disabled={downloadingSourceZip}
                onClick={() => void handleDownloadGitHubSourceZip()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {downloadingSourceZip ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Code2 className="w-4 h-4" />
                )}
                {downloadingSourceZip ? 'Export source...' : 'Télécharger le code source GitHub (.zip)'}
              </button>
              <button
                type="button"
                onClick={handleDownloadExtensionBuilder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                Télécharger Build-VortexLink-Extension.ps1
              </button>
            </div>

            {extDownloadFeedback && (
              <p className={`text-xs leading-relaxed ${extDownloadFeedback.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                {extDownloadFeedback.text}
              </p>
            )}

            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#111827] border border-slate-800">
                <code className="font-mono text-[11px] text-slate-300 truncate">
                  powershell -ExecutionPolicy Bypass -File .\Build-VortexLink-PC.ps1
                </code>
                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 shrink-0"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCmd ? 'Copié' : 'Copier'}
                </button>
              </div>
            </div>
          </section>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-800 bg-[#0E1420] flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-500">
            Raccourci : <span className="font-mono text-slate-300">Ctrl + Shift + A</span> ou 5 clics rapides sur « VortexLink »
          </span>
          <span className="text-[11px] text-slate-500">
            Session conservée en mémoire uniquement (verrouillée à la fermeture)
          </span>
        </div>
      </div>
    </div>
  );
}

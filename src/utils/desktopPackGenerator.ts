export function generateWispbytePackageJson(): string {
  return JSON.stringify(
    {
      name: 'vortexlink-signaling-server',
      version: '1.0.0',
      private: true,
      type: 'module',
      main: 'server.js',
      scripts: {
        start: 'node server.js',
      },
      dependencies: {
        express: '^4.21.2',
        ws: '^8.18.0',
      },
    },
    null,
    2,
  );
}

export function generateWispbyteServerJs(): string {
  return `// VortexLink — Serveur de signalisation P2P prive (pret pour Wispbyte / Pterodactyl / Node.js 18+)
// Zero annuaire public : seuls les Peer ID mutuellement ajoutes peuvent se voir et communiquer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.SERVER_PORT || process.env.PORT || 3000);
const PEER_ID_REGEX = /^VTX-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

// Dossier des mises a jour automatiques (.exe et Extension Vortex .zip) sur Wispbyte
const RELEASES_DIR = path.resolve(__dirname, 'releases');
const RELEASES_TMP_DIR = path.join(RELEASES_DIR, '.tmp');
const LATEST_META_PATH = path.join(RELEASES_DIR, 'latest.json');
const EXTENSION_RELEASES_DIR = path.join(RELEASES_DIR, 'extension');
const LATEST_EXT_META_PATH = path.join(EXTENSION_RELEASES_DIR, 'latest.json');
const ADMIN_AUTH_PATH = path.join(RELEASES_DIR, '.admin-auth.json');
const activeUpdateUploads = new Map();

// Sessions admin en memoire (jamais stockees sur disque, TTL 12h) + limite anti-force brute
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_MAX_FAILED_ATTEMPTS = 5;
const adminSessions = new Map();
const adminAuthFailures = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function checkAdminRateLimit(ip) {
  const now = Date.now();
  const entry = adminAuthFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    if (entry) adminAuthFailures.delete(ip);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= ADMIN_MAX_FAILED_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordAdminAuthFailure(ip) {
  const now = Date.now();
  const entry = adminAuthFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    adminAuthFailures.set(ip, { count: 1, resetAt: now + ADMIN_RATE_WINDOW_MS });
    return ADMIN_MAX_FAILED_ATTEMPTS - 1;
  }
  entry.count += 1;
  return Math.max(0, ADMIN_MAX_FAILED_ATTEMPTS - entry.count);
}

function createAdminSession() {
  const now = Date.now();
  if (adminSessions.size >= 20) {
    const oldest = adminSessions.keys().next().value;
    if (oldest) adminSessions.delete(oldest);
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + ADMIN_SESSION_TTL_MS;
  adminSessions.set(token, { createdAt: now, expiresAt });
  return { token, expiresAt };
}

function verifyAdminSessionToken(providedToken) {
  const token = String(providedToken || '').trim();
  if (token.length < 32) return false;
  const now = Date.now();
  const providedDigest = crypto.createHash('sha256').update(token).digest();
  let matched = false;
  for (const [storedToken, session] of adminSessions.entries()) {
    if (now >= session.expiresAt) {
      adminSessions.delete(storedToken);
      continue;
    }
    const storedDigest = crypto.createHash('sha256').update(storedToken).digest();
    if (crypto.timingSafeEqual(providedDigest, storedDigest)) {
      matched = true;
    }
  }
  return matched;
}

function revokeAdminSessionToken(providedToken) {
  const token = String(providedToken || '').trim();
  if (!token) return;
  const providedDigest = crypto.createHash('sha256').update(token).digest();
  for (const storedToken of Array.from(adminSessions.keys())) {
    const storedDigest = crypto.createHash('sha256').update(storedToken).digest();
    if (crypto.timingSafeEqual(providedDigest, storedDigest)) {
      adminSessions.delete(storedToken);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [tok, sess] of adminSessions.entries()) {
    if (now >= sess.expiresAt) adminSessions.delete(tok);
  }
  for (const [ip, entry] of adminAuthFailures.entries()) {
    if (now >= entry.resetAt) adminAuthFailures.delete(ip);
  }
}, 15 * 60 * 1000).unref();

function ensureReleasesDirs() {
  if (!fs.existsSync(RELEASES_DIR)) fs.mkdirSync(RELEASES_DIR, { recursive: true });
  if (!fs.existsSync(RELEASES_TMP_DIR)) fs.mkdirSync(RELEASES_TMP_DIR, { recursive: true });
  if (!fs.existsSync(EXTENSION_RELEASES_DIR)) fs.mkdirSync(EXTENSION_RELEASES_DIR, { recursive: true });
}

function safeReleasePath(fileName) {
  const base = path.basename(String(fileName || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || !/\\.exe$/i.test(base)) return null;
  const resolved = path.resolve(RELEASES_DIR, base);
  if (!resolved.startsWith(RELEASES_DIR + path.sep)) return null;
  return resolved;
}

function safeExtensionReleasePath(fileName) {
  const base = path.basename(String(fileName || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || !/\\.zip$/i.test(base)) return null;
  const resolved = path.resolve(EXTENSION_RELEASES_DIR, base);
  if (!resolved.startsWith(EXTENSION_RELEASES_DIR + path.sep)) return null;
  return resolved;
}

function isAdminAuthConfigured() {
  const envKey = String(process.env.UPDATE_ADMIN_KEY || '').trim();
  return { envConfigured: envKey.length >= 6, claimed: fs.existsSync(ADMIN_AUTH_PATH) };
}

function verifyUpdateAdminKey(providedKey) {
  const key = String(providedKey || '').trim();
  if (!key) return false;
  const envKey = String(process.env.UPDATE_ADMIN_KEY || '').trim();
  if (envKey.length >= 6) {
    const a = crypto.createHash('sha256').update(key).digest();
    const b = crypto.createHash('sha256').update(envKey).digest();
    return crypto.timingSafeEqual(a, b);
  }
  try {
    if (!fs.existsSync(ADMIN_AUTH_PATH)) return false;
    const stored = JSON.parse(fs.readFileSync(ADMIN_AUTH_PATH, 'utf8'));
    if (!stored.salt || !stored.hash) return false;
    const derived = crypto.scryptSync(key, stored.salt, 32);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function extractAdminKeyFromReq(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers['x-admin-key'];
  return typeof headerKey === 'string' ? headerKey.trim() : '';
}

function verifyAdminRequest(req) {
  const credential = extractAdminKeyFromReq(req);
  if (!credential) return false;
  return verifyAdminSessionToken(credential) || verifyUpdateAdminKey(credential);
}

function computeFileSha256Sync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function readLatestRelease() {
  try {
    ensureReleasesDirs();
    if (fs.existsSync(LATEST_META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LATEST_META_PATH, 'utf8'));
      const target = parsed.fileName ? safeReleasePath(parsed.fileName) : null;
      if (target && fs.existsSync(target) && parsed.version) {
        return { ...parsed, sizeBytes: fs.statSync(target).size };
      }
    }
    const exeFiles = fs
      .readdirSync(RELEASES_DIR)
      .filter((f) => /\\.exe$/i.test(f) && !f.startsWith('.'))
      .map((f) => ({ name: f, full: path.join(RELEASES_DIR, f), stat: fs.statSync(path.join(RELEASES_DIR, f)) }))
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    if (exeFiles.length === 0) return null;
    const newest = exeFiles[0];
    const verMatch = newest.name.match(/(\\d+\\.\\d+\\.\\d+)/);
    return {
      version: verMatch ? verMatch[1] : '1.3.2',
      fileName: newest.name,
      sizeBytes: newest.stat.size,
      sha256: computeFileSha256Sync(newest.full),
      notes: '',
      uploadedAt: Math.round(newest.stat.mtimeMs),
    };
  } catch {
    return null;
  }
}

function readLatestExtensionRelease() {
  try {
    ensureReleasesDirs();
    if (fs.existsSync(LATEST_EXT_META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LATEST_EXT_META_PATH, 'utf8'));
      const target = parsed.fileName ? safeExtensionReleasePath(parsed.fileName) : null;
      if (target && fs.existsSync(target) && parsed.version) {
        return { ...parsed, sizeBytes: fs.statSync(target).size };
      }
    }
    const zipFiles = fs
      .readdirSync(EXTENSION_RELEASES_DIR)
      .filter((f) => /\\.zip$/i.test(f) && !f.startsWith('.'))
      .map((f) => ({
        name: f,
        full: path.join(EXTENSION_RELEASES_DIR, f),
        stat: fs.statSync(path.join(EXTENSION_RELEASES_DIR, f)),
      }))
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    if (zipFiles.length === 0) return null;
    const newest = zipFiles[0];
    const verMatch = newest.name.match(/(\\d+\\.\\d+\\.\\d+)/);
    return {
      version: verMatch ? verMatch[1] : '1.3.2',
      fileName: newest.name,
      sizeBytes: newest.stat.size,
      sha256: computeFileSha256Sync(newest.full),
      notes: '',
      uploadedAt: Math.round(newest.stat.mtimeMs),
    };
  } catch {
    return null;
  }
}

const connectedPeers = new Map();
const pendingInvitesByTarget = new Map();
const syncPacks = new Map();

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isValidPeerId(v) {
  return typeof v === 'string' && PEER_ID_REGEX.test(v.trim());
}

function sanitizeText(v, maxLen) {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function notifyMutualFriends(peerId, online, displayName) {
  const self = connectedPeers.get(peerId);
  for (const [otherId, other] of connectedPeers.entries()) {
    if (otherId === peerId) continue;
    const otherKnowsSelf = other.acceptedFriends.has(peerId);
    const selfKnowsOther = self ? self.acceptedFriends.has(otherId) : true;
    if (otherKnowsSelf && selfKnowsOther) {
      sendJson(other.ws, {
        type: 'friend:presence',
        peerId,
        online,
        displayName: displayName || self?.displayName,
      });
    }
  }
}

const app = express();
app.use(express.json({ limit: '12mb' }));

// CORS pour le logiciel PC Electron (.exe) et le navigateur
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

app.get('/', (req, res) => {
  const token = sanitizeText(req.query?.sync, 64);
  if (token && /^[a-f0-9]{48}$/.test(token)) {
    const pack = syncPacks.get(token);
    if (!pack) {
      res.status(404).send('<h1>Lien de synchronisation expire ou introuvable.</h1>');
      return;
    }
    const rows = pack.mods
      .map((m) => {
        const nexusUrl =
          m.downloadUrl ||
          (m.nexusModId
            ? \`https://www.nexusmods.com/\${encodeURIComponent(pack.nexusDomain)}/mods/\${encodeURIComponent(m.nexusModId)}?tab=files\`
            : \`https://www.nexusmods.com/games/\${encodeURIComponent(pack.nexusDomain)}/mods?keyword=\${encodeURIComponent(m.name)}\`);
        const nxmLink = m.nexusModId
          ? \`<a href="nxm://\${encodeURIComponent(pack.nexusDomain)}/mods/\${encodeURIComponent(m.nexusModId)}" style="color:#f59e0b;margin-right:12px;text-decoration:none;font-weight:600">Vortex</a>\`
          : '';
        return \`<tr style="border-bottom:1px solid #1e293b"><td style="padding:10px">\${escapeHtml(m.name)}</td><td style="padding:10px;font-family:monospace">v\${escapeHtml(m.version)}</td><td style="padding:10px;text-align:right">\${nxmLink}<a href="\${escapeHtml(nexusUrl)}" target="_blank" rel="noopener noreferrer" style="color:#e2e8f0;text-decoration:none">Nexus</a></td></tr>\`;
      })
      .join('');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(\`<!doctype html><html lang="fr"><head><meta charset="utf-8"/><title>VortexLink — \${escapeHtml(pack.gameName)}</title></head><body style="background:#0b0f17;color:#e6ecf5;font-family:system-ui,sans-serif;max-width:860px;margin:40px auto;padding:0 20px"><h1>Pack de synchronisation — \${escapeHtml(pack.gameName)}</h1><p style="color:#94a3b8">\${escapeHtml(pack.directionLabel)} · Par \${escapeHtml(pack.createdBy)} (\${pack.mods.length} mods)</p><table style="width:100%;border-collapse:collapse;background:#111827;border:1px solid #1e293b">\${rows}</table></body></html>\`);
    return;
  }
  res.json({ service: 'VortexLink P2P Signaling', status: 'ok' });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Authentification Mode Admin (verifiee strictement cote serveur)
function handleAdminStatus(req, res) {
  const auth = isAdminAuthConfigured();
  res.json({
    ok: true,
    authConfigured: auth.envConfigured || auth.claimed,
    envConfigured: auth.envConfigured,
    claimed: auth.claimed,
    authenticated: verifyAdminRequest(req),
    latest: readLatestRelease(),
    latestExtension: readLatestExtensionRelease(),
  });
}
app.get('/api/admin/status', handleAdminStatus);
app.get('/api/updates/status', handleAdminStatus);

app.post('/api/admin/login', (req, res) => {
  const ip = getClientIp(req);
  const limit = checkAdminRateLimit(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: \`Trop de tentatives. Reessayez dans \${Math.ceil(limit.retryAfterSec / 60)} min.\`,
      retryAfterSec: limit.retryAfterSec,
    });
    return;
  }
  const auth = isAdminAuthConfigured();
  if (!auth.envConfigured && !auth.claimed) {
    res.status(409).json({ error: 'Aucun code admin configure sur ce serveur.', needsSetup: true });
    return;
  }
  const passphrase = sanitizeText(req.body?.passphrase, 128);
  if (!passphrase || !verifyUpdateAdminKey(passphrase)) {
    const remaining = recordAdminAuthFailure(ip);
    res.status(401).json({
      error:
        remaining > 0
          ? \`Code administrateur incorrect (\${remaining} tentative\${remaining > 1 ? 's' : ''} restante\${remaining > 1 ? 's' : ''}).\`
          : 'Code administrateur incorrect. Acces temporairement bloque (15 min).',
      attemptsRemaining: remaining,
    });
    return;
  }
  adminAuthFailures.delete(ip);
  const session = createAdminSession();
  res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/admin/logout', (req, res) => {
  revokeAdminSessionToken(extractAdminKeyFromReq(req));
  res.json({ ok: true });
});

function handleClaimAdmin(req, res) {
  const ip = getClientIp(req);
  const limit = checkAdminRateLimit(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: \`Trop de tentatives. Reessayez dans \${Math.ceil(limit.retryAfterSec / 60)} min.\`,
    });
    return;
  }
  const auth = isAdminAuthConfigured();
  if (auth.envConfigured || auth.claimed) {
    res.status(409).json({ error: 'Code admin deja configure.' });
    return;
  }
  const passphrase = sanitizeText(req.body?.passphrase, 128);
  if (passphrase.length < 8) {
    res.status(400).json({ error: 'Le code admin doit faire au moins 8 caracteres.' });
    return;
  }
  try {
    ensureReleasesDirs();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(passphrase, salt, 32).toString('hex');
    fs.writeFileSync(ADMIN_AUTH_PATH, JSON.stringify({ salt, hash, createdAt: Date.now() }, null, 2), { flag: 'wx', mode: 0o600 });
    adminAuthFailures.delete(ip);
    const session = createAdminSession();
    res.status(201).json({ ok: true, token: session.token, expiresAt: session.expiresAt });
  } catch {
    res.status(409).json({ error: 'Code admin deja revendique.' });
  }
}
app.post('/api/admin/claim', handleClaimAdmin);
app.post('/api/updates/claim-admin', handleClaimAdmin);

app.get('/api/updates/latest', (_req, res) => {
  const latest = readLatestRelease();
  res.json({ ok: true, latest: latest ? { ...latest, downloadUrl: '/api/updates/download' } : null });
});

app.get('/api/updates/download', (_req, res) => {
  const latest = readLatestRelease();
  if (!latest) {
    res.status(404).json({ error: 'Aucune mise a jour publiee.' });
    return;
  }
  const target = safeReleasePath(latest.fileName);
  if (!target || !fs.existsSync(target)) {
    res.status(404).json({ error: 'Fichier introuvable.' });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', \`attachment; filename="\${latest.fileName}"\`);
  res.setHeader('Content-Length', String(latest.sizeBytes));
  res.setHeader('X-Checksum-SHA256', latest.sha256);
  res.setHeader('X-VortexLink-Version', latest.version);
  fs.createReadStream(target).pipe(res);
});

app.get('/api/updates/extension/latest', (_req, res) => {
  const latest = readLatestExtensionRelease();
  res.json({
    ok: true,
    latest: latest ? { ...latest, downloadUrl: '/api/updates/extension/download' } : null,
  });
});

app.get('/api/updates/extension/download', (_req, res) => {
  const latest = readLatestExtensionRelease();
  if (!latest) {
    res.status(404).json({ error: 'Aucune mise a jour d extension publiee.' });
    return;
  }
  const target = safeExtensionReleasePath(latest.fileName);
  if (!target || !fs.existsSync(target)) {
    res.status(404).json({ error: 'Archive d extension introuvable.' });
    return;
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', \`attachment; filename="\${latest.fileName}"\`);
  res.setHeader('Content-Length', String(latest.sizeBytes));
  res.setHeader('X-Checksum-SHA256', latest.sha256);
  res.setHeader('X-VortexLink-Version', latest.version);
  fs.createReadStream(target).pipe(res);
});

app.post('/api/updates/upload-init', (req, res) => {
  if (!verifyAdminRequest(req)) {
    res.status(401).json({ error: 'Session administrateur invalide ou expiree.' });
    return;
  }
  const targetKind = req.body?.target === 'extension' ? 'extension' : 'exe';
  const version = sanitizeText(req.body?.version, 32);
  const defaultName =
    targetKind === 'extension'
      ? \`VortexLink-Vortex-Extension-\${version}.zip\`
      : \`VortexLink-\${version}.exe\`;
  const rawFileName = sanitizeText(req.body?.fileName, 120) || defaultName;
  const notes = sanitizeText(req.body?.notes, 2000);
  const totalBytes = Number(req.body?.totalBytes) || 0;
  if (!/^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    res.status(400).json({ error: 'Version invalide (ex: 1.3.2).' });
    return;
  }
  const safeTarget =
    targetKind === 'extension'
      ? safeExtensionReleasePath(rawFileName)
      : safeReleasePath(rawFileName);
  if (!safeTarget || totalBytes <= 0 || totalBytes > 350 * 1024 * 1024) {
    res.status(400).json({
      error:
        targetKind === 'extension'
          ? 'Archive .zip ou taille invalide.'
          : 'Fichier .exe ou taille invalide.',
    });
    return;
  }
  ensureReleasesDirs();
  const uploadId = crypto.randomBytes(16).toString('hex');
  const tempPath = path.join(RELEASES_TMP_DIR, \`\${uploadId}.part\`);
  fs.writeFileSync(tempPath, Buffer.alloc(0));
  activeUpdateUploads.set(uploadId, {
    uploadId,
    target: targetKind,
    version,
    fileName: path.basename(safeTarget),
    notes,
    tempPath,
    totalBytes,
    bytesWritten: 0,
    nextChunkIndex: 0,
    hash: crypto.createHash('sha256'),
    createdAt: Date.now(),
  });
  res.status(201).json({ ok: true, uploadId, chunkSize: 4 * 1024 * 1024 });
});

app.post('/api/updates/upload-chunk', (req, res) => {
  if (!verifyAdminRequest(req)) {
    res.status(401).json({ error: 'Non autorise.' });
    return;
  }
  const uploadId = sanitizeText(req.body?.uploadId, 64);
  const chunkIndex = Number(req.body?.chunkIndex);
  const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
  const session = activeUpdateUploads.get(uploadId);
  if (!session || chunkIndex !== session.nextChunkIndex || !dataBase64) {
    res.status(400).json({ error: 'Chunk invalide.' });
    return;
  }
  const buf = Buffer.from(dataBase64, 'base64');
  if (session.bytesWritten + buf.length > 350 * 1024 * 1024) {
    res.status(413).json({ error: 'Trop volumineux.' });
    return;
  }
  fs.appendFileSync(session.tempPath, buf);
  session.hash.update(buf);
  session.bytesWritten += buf.length;
  session.nextChunkIndex += 1;
  res.json({ ok: true, bytesWritten: session.bytesWritten });
});

app.post('/api/updates/upload-finish', (req, res) => {
  if (!verifyAdminRequest(req)) {
    res.status(401).json({ error: 'Non autorise.' });
    return;
  }
  const uploadId = sanitizeText(req.body?.uploadId, 64);
  const session = activeUpdateUploads.get(uploadId);
  if (!session) {
    res.status(404).json({ error: 'Session introuvable.' });
    return;
  }
  activeUpdateUploads.delete(uploadId);
  const isExtension = session.target === 'extension';
  const target = isExtension
    ? safeExtensionReleasePath(session.fileName)
    : safeReleasePath(session.fileName);
  if (!target) {
    res.status(400).json({ error: 'Nom de fichier invalide.' });
    return;
  }
  const sha256 = session.hash.digest('hex');
  const targetDir = isExtension ? EXTENSION_RELEASES_DIR : RELEASES_DIR;
  const extPattern = isExtension ? /\\.zip$/i : /\\.exe$/i;
  for (const existing of fs.readdirSync(targetDir)) {
    if (extPattern.test(existing) && existing !== session.fileName) {
      const oldPath = isExtension
        ? safeExtensionReleasePath(existing)
        : safeReleasePath(existing);
      if (oldPath) {
        try { fs.unlinkSync(oldPath); } catch {}
      }
    }
  }
  fs.renameSync(session.tempPath, target);
  const metadata = {
    version: session.version,
    fileName: session.fileName,
    sizeBytes: session.bytesWritten,
    sha256,
    notes: session.notes,
    uploadedAt: Date.now(),
  };
  fs.writeFileSync(isExtension ? LATEST_EXT_META_PATH : LATEST_META_PATH, JSON.stringify(metadata, null, 2), 'utf8');
  console.log(\`[Updates] Nouvelle version \${isExtension ? 'Extension' : 'PC'} publiee : v\${metadata.version} (\${metadata.fileName})\`);
  res.status(201).json({ ok: true, target: session.target, latest: metadata });
});

const bugReports = [];
app.post('/api/bug-reports', (req, res) => {
  const body = req.body || {};
  const description = sanitizeText(body.description, 2000);
  if (!description || description.length < 4) {
    res.status(400).json({ error: 'Description trop courte.' });
    return;
  }
  const record = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    reporter: sanitizeText(body.reporter, 64) || 'Anonyme',
    category: sanitizeText(body.category, 48) || 'general',
    description,
    context: sanitizeText(body.context, 800) || undefined,
  };
  bugReports.unshift(record);
  if (bugReports.length > 100) bugReports.pop();
  console.log(\`[BugReport] (\${record.category}) \${record.reporter}: \${record.description.slice(0, 120)}\`);
  res.status(201).json({ ok: true, id: record.id });
});

app.get('/api/bug-reports', (req, res) => {
  if (!verifyAdminRequest(req)) {
    res.status(401).json({ error: 'Authentification administrateur requise.' });
    return;
  }
  res.json({ reports: bugReports });
});

app.delete('/api/bug-reports/:id', (req, res) => {
  if (!verifyAdminRequest(req)) {
    res.status(401).json({ error: 'Authentification administrateur requise.' });
    return;
  }
  const idx = bugReports.findIndex((r) => r.id === req.params.id);
  if (idx !== -1) bugReports.splice(idx, 1);
  res.json({ ok: true });
});

app.post('/api/sync-packs', (req, res) => {
  const body = req.body || {};
  const gameId = sanitizeText(body.gameId, 64);
  const gameName = sanitizeText(body.gameName, 120);
  const nexusDomain = sanitizeText(body.nexusDomain, 64);
  const createdBy = sanitizeText(body.createdBy, 64) || 'Utilisateur';
  const directionLabel = sanitizeText(body.directionLabel, 140) || 'Synchronisation Vortex';
  const rawMods = Array.isArray(body.mods) ? body.mods : [];

  if (!gameId || !gameName || rawMods.length === 0 || rawMods.length > 500) {
    res.status(400).json({ error: 'Donnees invalides.' });
    return;
  }

  if (syncPacks.size >= 500) {
    const oldest = syncPacks.keys().next().value;
    if (oldest) syncPacks.delete(oldest);
  }

  const token = crypto.randomBytes(24).toString('hex');
  const mods = rawMods.map((m) => ({
    name: sanitizeText(m.name, 160) || 'Mod',
    version: sanitizeText(m.version, 40) || '1.0',
    author: sanitizeText(m.author, 80) || undefined,
    category: sanitizeText(m.category, 40) || 'other',
    syncScope: m.syncScope === 'client-only' ? 'client-only' : 'coop-required',
    nexusModId: sanitizeText(m.nexusModId, 24) || undefined,
    nexusFileId: sanitizeText(m.nexusFileId, 24) || undefined,
    downloadUrl:
      typeof m.downloadUrl === 'string' && /^https?:\\/\\//.test(m.downloadUrl)
        ? m.downloadUrl.slice(0, 500)
        : undefined,
    reason: m.reason === 'version-mismatch' ? 'version-mismatch' : 'missing',
    currentVersion: sanitizeText(m.currentVersion, 40) || undefined,
  }));

  const record = {
    token,
    createdAt: Date.now(),
    createdBy,
    gameId,
    gameName,
    nexusDomain,
    directionLabel,
    mods,
  };
  syncPacks.set(token, record);
  res.status(201).json({ token, createdAt: record.createdAt, modCount: mods.length });
});

app.get('/api/sync-packs/:token', (req, res) => {
  const token = sanitizeText(req.params.token, 64);
  const pack = /^[a-f0-9]{48}$/.test(token) ? syncPacks.get(token) : null;
  if (!pack) {
    res.status(404).json({ error: 'Pack introuvable ou expire.' });
    return;
  }
  res.json(pack);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  let registeredPeerId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'register') {
      if (!isValidPeerId(msg.peerId)) return;
      const peerId = msg.peerId.trim();
      const displayName = sanitizeText(msg.displayName, 48) || 'Joueur';
      const acceptedFriends = new Set(
        (Array.isArray(msg.acceptedFriends) ? msg.acceptedFriends : []).filter(
          (id) => isValidPeerId(id) && id !== peerId,
        ),
      );

      const prev = connectedPeers.get(peerId);
      if (prev && prev.ws !== ws && prev.ws.readyState === WebSocket.OPEN) {
        prev.ws.close(4000, 'Replaced');
      }

      registeredPeerId = peerId;
      connectedPeers.set(peerId, { peerId, displayName, ws, acceptedFriends });

      const onlineFriends = [];
      for (const fid of acceptedFriends) {
        const f = connectedPeers.get(fid);
        if (f && f.acceptedFriends.has(peerId)) {
          onlineFriends.push({ peerId: f.peerId, displayName: f.displayName });
        }
      }
      sendJson(ws, { type: 'registered', peerId, onlineFriends });

      const queued = pendingInvitesByTarget.get(peerId);
      if (queued?.length) {
        for (const invite of queued) sendJson(ws, { type: 'friend:invite-received', invite });
        pendingInvitesByTarget.delete(peerId);
      }
      notifyMutualFriends(peerId, true, displayName);
      return;
    }

    if (!registeredPeerId) return;
    const sender = connectedPeers.get(registeredPeerId);
    if (!sender) return;

    if (msg.type === 'profile:update') {
      const name = sanitizeText(msg.displayName, 48);
      if (name) {
        sender.displayName = name;
        notifyMutualFriends(registeredPeerId, true, name);
      }
    } else if (msg.type === 'friends:sync') {
      sender.acceptedFriends = new Set(
        (Array.isArray(msg.acceptedFriends) ? msg.acceptedFriends : []).filter(
          (id) => isValidPeerId(id) && id !== registeredPeerId,
        ),
      );
      for (const fid of sender.acceptedFriends) {
        const f = connectedPeers.get(fid);
        if (f && f.acceptedFriends.has(registeredPeerId)) {
          sendJson(ws, { type: 'friend:presence', peerId: f.peerId, online: true, displayName: f.displayName });
          sendJson(f.ws, { type: 'friend:presence', peerId: registeredPeerId, online: true, displayName: sender.displayName });
        }
      }
    } else if (msg.type === 'friend:invite') {
      const targetId = msg.targetPeerId;
      if (!isValidPeerId(targetId) || targetId === registeredPeerId) {
        sendJson(ws, { type: 'friend:invite-ack', targetPeerId: targetId, status: 'invalid' });
        return;
      }
      sender.acceptedFriends.add(targetId);
      const target = connectedPeers.get(targetId);
      if (target && target.acceptedFriends.has(registeredPeerId)) {
        sendJson(ws, { type: 'friend:accepted', peerId: target.peerId, displayName: target.displayName, online: true });
        sendJson(target.ws, { type: 'friend:accepted', peerId: registeredPeerId, displayName: sender.displayName, online: true });
        return;
      }
      const invite = {
        id: crypto.randomUUID(),
        fromPeerId: registeredPeerId,
        fromDisplayName: sender.displayName,
        toPeerId: targetId,
        createdAt: Date.now(),
      };
      if (target) {
        sendJson(target.ws, { type: 'friend:invite-received', invite });
        sendJson(ws, { type: 'friend:invite-ack', targetPeerId: targetId, status: 'delivered' });
      } else {
        const list = pendingInvitesByTarget.get(targetId) || [];
        if (!list.some((i) => i.fromPeerId === registeredPeerId)) {
          list.push(invite);
          pendingInvitesByTarget.set(targetId, list.slice(-20));
        }
        sendJson(ws, { type: 'friend:invite-ack', targetPeerId: targetId, status: 'queued' });
      }
    } else if (msg.type === 'friend:accept') {
      const targetId = msg.targetPeerId;
      if (!isValidPeerId(targetId)) return;
      sender.acceptedFriends.add(targetId);
      const target = connectedPeers.get(targetId);
      if (target) {
        target.acceptedFriends.add(registeredPeerId);
        sendJson(target.ws, { type: 'friend:accepted', peerId: registeredPeerId, displayName: sender.displayName, online: true });
        sendJson(ws, { type: 'friend:presence', peerId: target.peerId, online: true, displayName: target.displayName });
      }
    } else if (msg.type === 'friend:decline') {
      const target = connectedPeers.get(msg.targetPeerId);
      if (target) sendJson(target.ws, { type: 'friend:declined', peerId: registeredPeerId });
    } else if (msg.type === 'friend:remove') {
      sender.acceptedFriends.delete(msg.targetPeerId);
      const target = connectedPeers.get(msg.targetPeerId);
      if (target) sendJson(target.ws, { type: 'friend:presence', peerId: registeredPeerId, online: false });
    } else if (msg.type === 'p2p:signal') {
      const target = connectedPeers.get(msg.targetPeerId);
      if (target && sender.acceptedFriends.has(msg.targetPeerId) && target.acceptedFriends.has(registeredPeerId)) {
        sendJson(target.ws, { type: 'p2p:signal', fromPeerId: registeredPeerId, signalType: msg.signalType, payload: msg.payload });
      }
    } else if (msg.type === 'p2p:relay') {
      if (msg.packet && typeof msg.packet === 'object' && msg.packet.kind === 'mod-transfer:chunk') {
        sendJson(ws, { type: 'p2p:delivery-failed', targetPeerId: msg.targetPeerId, reason: 'direct-p2p-required' });
        return;
      }
      const serializedRelay = JSON.stringify({ type: 'p2p:relay', fromPeerId: registeredPeerId, fromDisplayName: sender.displayName, packet: msg.packet });
      if (Buffer.byteLength(serializedRelay, 'utf8') > 256 * 1024) {
        sendJson(ws, { type: 'p2p:delivery-failed', targetPeerId: msg.targetPeerId, reason: 'relay-payload-too-large' });
        return;
      }
      const target = connectedPeers.get(msg.targetPeerId);
      if (target && sender.acceptedFriends.has(msg.targetPeerId) && target.acceptedFriends.has(registeredPeerId)) {
        if (target.ws.readyState === 1) target.ws.send(serializedRelay);
      } else {
        sendJson(ws, { type: 'p2p:delivery-failed', targetPeerId: msg.targetPeerId, reason: 'offline' });
      }
    }
  });

  ws.on('close', () => {
    if (registeredPeerId) {
      const cur = connectedPeers.get(registeredPeerId);
      if (cur && cur.ws === ws) {
        notifyMutualFriends(registeredPeerId, false);
        connectedPeers.delete(registeredPeerId);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(\`VortexLink Signaling Server actif sur le port \${PORT}\`);
});
`;
}

export function generateWindowsBuildScript(signalingServerUrl: string): string {
  const DEFAULT_URL = 'https://vortexlink.wispbyte.app';
  const trimmed = signalingServerUrl.trim().replace(/\/+$/, '');
  let cleanUrl = trimmed || DEFAULT_URL;
  const withProto = /^https?:\/\//i.test(cleanUrl)
    ? cleanUrl
    : cleanUrl.includes('.wispbyte.app')
      ? `https://${cleanUrl}`
      : `http://${cleanUrl}`;
  try {
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase();
    if ((host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) && host.endsWith('.run.app')) {
      cleanUrl = DEFAULT_URL;
    } else if (host.endsWith('.wispbyte.app')) {
      cleanUrl = `https://${parsed.hostname}`;
    } else {
      cleanUrl = parsed.origin;
    }
  } catch {
    cleanUrl = DEFAULT_URL;
  }

  return `# VortexLink — Script de compilation Windows (.exe) via Electron
# Placez ce script a la racine du dossier du projet puis lancez-le avec PowerShell.
$ErrorActionPreference = "Stop"

$SignalingUrl = "${cleanUrl}"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Utf8File($RelativePath, $Content) {
  $FullPath = Join-Path (Get-Location).Path $RelativePath
  $ParentDir = Split-Path -Parent $FullPath
  if (-not (Test-Path $ParentDir)) {
    New-Item -ItemType Directory -Path $ParentDir -Force | Out-Null
  }
  [System.IO.File]::WriteAllText($FullPath, $Content, $Utf8NoBom)
}

Write-Host "=== Compilation du logiciel PC VortexLink (.exe) ===" -ForegroundColor Yellow
Write-Host "Serveur de signalisation configure : $SignalingUrl" -ForegroundColor Cyan

if (-not (Test-Path "index.html") -or -not (Test-Path "src") -or -not (Test-Path "package.json")) {
  Write-Host ""
  Write-Host "ERREUR : Ce dossier ne contient pas le code source complet de VortexLink (index.html + dossier src)." -ForegroundColor Red
  Write-Host "1. Dans AI Studio, cliquez sur l'icone Telecharger (Download App) en haut a droite pour recuperer le ZIP du projet." -ForegroundColor Yellow
  Write-Host "2. Dezippez le ZIP dans un dossier neuf (ex: C:\\VortexLink-Build)." -ForegroundColor Yellow
  Write-Host "3. NE mettez PAS le package.json de Wispbyte dans ce dossier (il sert uniquement sur Wispbyte)." -ForegroundColor Yellow
  Write-Host "4. Placez Build-VortexLink-PC.ps1 dans C:\\VortexLink-Build puis relancez-le." -ForegroundColor Yellow
  Write-Host ""
  Pause
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Erreur : Node.js 20+ est requis (https://nodejs.org)" -ForegroundColor Red
  Pause
  exit 1
}

# 1. Verifier desktop/electron-main.cjs et mettre a jour l'URL Wispbyte dans desktop/electron-preload.cjs (sans effacer les nouvelles fonctions natives du ZIP)
if (-not (Test-Path "desktop\\electron-main.cjs")) {
  Write-Host "Erreur : desktop\\electron-main.cjs introuvable. Dezippez bien le ZIP complet du projet." -ForegroundColor Red
  Pause
  exit 1
}

if (Test-Path "desktop\\electron-preload.cjs") {
  $ExistingPreload = [System.IO.File]::ReadAllText((Join-Path (Get-Location) "desktop\\electron-preload.cjs"))
  $PatchedPreload = [regex]::Replace($ExistingPreload, "serverUrl:\\s*'[^']*'", "serverUrl: '${cleanUrl}'")
  Write-Utf8File "desktop\\electron-preload.cjs" $PatchedPreload
} else {
$ElectronPreload = @'
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__VORTEXLINK_CONFIG__', {
  isElectron: true,
  serverUrl: '${cleanUrl}',
});

contextBridge.exposeInMainWorld('vortexNative', {
  discoverVortexGames: () => ipcRenderer.invoke('vortex:discover-games'),
  discoverExternalModFolders: (gameId, gameName) => ipcRenderer.invoke('vortex:discover-external-folders', gameId, gameName),
  scanVortexGame: (gameId, nexusDomain) => ipcRenderer.invoke('vortex:scan-game', gameId, nexusDomain),
  scanCustomPath: (folderPath) => ipcRenderer.invoke('vortex:scan-path', folderPath),
  scanExternalFolder: (folderPath, gameId) => ipcRenderer.invoke('vortex:scan-external-folder', folderPath, gameId),
  pickVortexFolder: () => ipcRenderer.invoke('vortex:pick-folder'),
  auditInGameMods: (opts) => ipcRenderer.invoke('vortex:audit-ingame-mods', opts),
  createModSnapshot: (opts) => ipcRenderer.invoke('vortex:create-mod-snapshot', opts),
  listModSnapshots: (gameId) => ipcRenderer.invoke('vortex:list-mod-snapshots', gameId),
  restoreModSnapshot: (opts) => ipcRenderer.invoke('vortex:restore-mod-snapshot', opts),
  deleteModSnapshot: (opts) => ipcRenderer.invoke('vortex:delete-mod-snapshot', opts),
  syncMissingStagingToGame: (opts) => ipcRenderer.invoke('vortex:sync-staging-to-game', opts),
  pickModFilesForSafeUpdate: () => ipcRenderer.invoke('vortex:pick-mod-files-safe-update'),
  safeUpdateModsInFolder: (opts) => ipcRenderer.invoke('vortex:safe-update-mods', opts),
  toggleExternalModEnabled: (opts) => ipcRenderer.invoke('vortex:toggle-external-mod', opts),
  deleteModFromDisk: (opts) => ipcRenderer.invoke('vortex:delete-mod', opts),
  openFolderInExplorer: (folderPath) => ipcRenderer.invoke('vortex:open-folder', folderPath),
  detectGameExe: (gameId, gameName) => ipcRenderer.invoke('vortex:detect-game-exe', gameId, gameName),
  pickGameExe: () => ipcRenderer.invoke('vortex:pick-game-exe'),
  runGameLaunchTest: (opts) => ipcRenderer.invoke('vortex:launch-test', opts),
  stopGameProcess: (pid) => ipcRenderer.invoke('vortex:stop-game', pid),
  bisectPrepare: (stagingPath, exePath, gameId) => ipcRenderer.invoke('vortex:bisect-prepare', stagingPath, exePath, gameId),
  bisectSetActiveMods: (stagingPath, activeFolderNames, exePath, gameId) => ipcRenderer.invoke('vortex:bisect-set-active', stagingPath, activeFolderNames, exePath, gameId),
  bisectRestoreAllMods: (stagingPath, exePath) => ipcRenderer.invoke('vortex:bisect-restore-all', stagingPath, exePath),
  autoDownloadSyncPack: (opts) => ipcRenderer.invoke('vortex:auto-download-pack', opts),
  packageModForP2P: (opts) => ipcRenderer.invoke('vortex:package-mod-for-p2p', opts),
  readP2PChunk: (opts) => ipcRenderer.invoke('vortex:read-p2p-chunk', opts),
  cleanupP2PPackage: (transferId) => ipcRenderer.invoke('vortex:cleanup-p2p-package', transferId),
  receiveModBegin: (opts) => ipcRenderer.invoke('vortex:receive-mod-begin', opts),
  receiveModChunk: (opts) => ipcRenderer.invoke('vortex:receive-mod-chunk', opts),
  receiveModFinish: (opts) => ipcRenderer.invoke('vortex:receive-mod-finish', opts),
  receiveModAbort: (transferId) => ipcRenderer.invoke('vortex:receive-mod-abort', transferId),
  openVortexDownloadsFolder: (gameId, nexusDomain) => ipcRenderer.invoke('vortex:open-downloads-folder', gameId, nexusDomain),
  pickLocalModArchive: () => ipcRenderer.invoke('vortex:pick-local-mod-archive'),
  copyFileToVortexDownloads: (opts) => ipcRenderer.invoke('vortex:copy-to-downloads', opts),
  packageLocalFileForP2P: (opts) => ipcRenderer.invoke('vortex:package-local-file-for-p2p', opts),
  listRecentVortexDownloads: (gameId, nexusDomain) => ipcRenderer.invoke('vortex:list-recent-downloads', gameId, nexusDomain),
  startWatchVortexDownloads: (gameId, nexusDomain) => ipcRenderer.invoke('vortex:watch-downloads-start', gameId, nexusDomain),
  stopWatchVortexDownloads: () => ipcRenderer.invoke('vortex:watch-downloads-stop'),
  onNewVortexDownload: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('vortex:new-download-detected', handler);
    return () => ipcRenderer.removeListener('vortex:new-download-detected', handler);
  },
  showNativeNotification: (opts) => ipcRenderer.invoke('vortex:show-notification', opts),
  getAppVersion: () => ipcRenderer.invoke('vortex:get-app-version'),
  checkAppUpdate: (serverUrl) => ipcRenderer.invoke('vortex:check-update', serverUrl),
  downloadAndInstallUpdate: (opts) => ipcRenderer.invoke('vortex:download-and-install-update', opts),
  onUpdateProgress: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('vortex:update-progress', handler);
    return () => ipcRenderer.removeListener('vortex:update-progress', handler);
  },
});
'@
  Write-Utf8File "desktop\\electron-preload.cjs" $ElectronPreload
}

# 2. Installer les dependances du projet + Electron Builder (--legacy-peer-deps evite le conflit esbuild/vite)
npm install --legacy-peer-deps
if ($LASTEXITCODE -ne 0) { Write-Host "Erreur lors de npm install." -ForegroundColor Red; Pause; exit 1 }

npm install --save-dev --legacy-peer-deps electron electron-builder
if ($LASTEXITCODE -ne 0) { Write-Host "Erreur lors de l'installation d'Electron." -ForegroundColor Red; Pause; exit 1 }

# 3. Compiler le frontend React avec votre URL Wispbyte (mode bureau, chemins relatifs ./ pour Electron)
$env:VITE_SIGNALING_URL = $SignalingUrl
$env:VITE_DESKTOP_BUILD = "true"
npx vite build --base=./
if ($LASTEXITCODE -ne 0 -or -not (Test-Path "dist\\index.html")) {
  Write-Host "Erreur : la compilation Vite a echoue (dist\\index.html manquant)." -ForegroundColor Red
  Pause
  exit 1
}

# 4. Verifier l'icone personnalisee VortexLink (remplace le logo Electron)
$IconLine = ""
$NsisIconLines = ""
if (Test-Path "desktop\\icon.ico") {
  $IconLine = '    "icon": "desktop/icon.ico",'
  $NsisIconLines = '    "installerIcon": "desktop/icon.ico",
    "uninstallerIcon": "desktop/icon.ico",
    "installerHeaderIcon": "desktop/icon.ico",'
} elseif (Test-Path "desktop\\icon.png") {
  $IconLine = '    "icon": "desktop/icon.png",'
} elseif (Test-Path "public\\icon.png") {
  Copy-Item "public\\icon.png" "desktop\\icon.png" -Force
  $IconLine = '    "icon": "desktop/icon.png",'
}

# 5. Detecter automatiquement la version depuis desktop/electron-main.cjs et ecrire electron-builder.json en UTF-8 SANS BOM
$AppVersion = "1.3.2"
$MainJsText = [System.IO.File]::ReadAllText((Join-Path (Get-Location) "desktop\\electron-main.cjs"))
if ($MainJsText -match "APP_VERSION\\s*=\\s*'([^']+)'") {
  $AppVersion = $Matches[1]
}
Write-Host "Version detectee : v$AppVersion" -ForegroundColor Cyan

$BuilderJson = @"
{
  "appId": "com.vortexlink.desktop",
  "productName": "VortexLink",
  "asar": true,
  "directories": {
    "output": "release-pc"
  },
  "files": [
    "dist/**/*",
    "desktop/**/*",
    "package.json",
    "!node_modules/**/*"
  ],
  "extraMetadata": {
    "name": "vortexlink",
    "version": "$AppVersion",
    "author": "VortexLink",
    "main": "desktop/electron-main.cjs"
  },
  "win": {
$IconLine
    "target": [
      { "target": "nsis", "arch": ["x64"] },
      { "target": "portable", "arch": ["x64"] }
    ]
  },
  "nsis": {
$NsisIconLines
    "oneClick": false,
    "allowToChangeInstallationDirectory": true
  }
}
"@

Write-Utf8File "electron-builder.json" $BuilderJson

# 6. Nettoyer l'ancien build puis compiler les .exe
if (Test-Path "release-pc") {
  Remove-Item -Recurse -Force "release-pc"
}
npx electron-builder --config electron-builder.json --win
if ($LASTEXITCODE -ne 0) { Write-Host "Erreur lors de la generation des .exe." -ForegroundColor Red; Pause; exit 1 }

# 7. Empaqueter aussi automatiquement l'Extension Vortex officielle (.zip, sans aucun .exe)
if ((Test-Path "extension\\info.json") -and (Test-Path "extension\\index.js")) {
  Write-Host "Creation de l'archive Extension Vortex (.zip sans .exe)..." -ForegroundColor Cyan
  $ExtStage = Join-Path (Get-Location).Path "release-pc\\_ext_stage"
  if (Test-Path $ExtStage) { Remove-Item -Recurse -Force $ExtStage }
  New-Item -ItemType Directory -Path (Join-Path $ExtStage "ui") -Force | Out-Null

  Copy-Item "extension\\info.json" (Join-Path $ExtStage "info.json") -Force
  if (Test-Path "extension\\README.txt") {
    Copy-Item "extension\\README.txt" (Join-Path $ExtStage "README.txt") -Force
  }
  $ExtIndex = [System.IO.File]::ReadAllText((Join-Path (Get-Location) "extension\\index.js"))
  $ExtIndex = [regex]::Replace($ExtIndex, "const DEFAULT_SERVER_URL = '[^']*';", "const DEFAULT_SERVER_URL = '${cleanUrl}';")
  [System.IO.File]::WriteAllText((Join-Path $ExtStage "index.js"), $ExtIndex, $Utf8NoBom)
  Copy-Item "dist\\*" (Join-Path $ExtStage "ui") -Recurse -Force

  $ExtZip = Join-Path (Get-Location).Path "release-pc\\VortexLink-Vortex-Extension-$AppVersion.zip"
  if (Test-Path $ExtZip) { Remove-Item -Force $ExtZip }
  Compress-Archive -Path (Join-Path $ExtStage "*") -DestinationPath $ExtZip -Force
  Remove-Item -Recurse -Force $ExtStage
  Write-Host "Extension Vortex prete : .\\release-pc\\VortexLink-Vortex-Extension-$AppVersion.zip" -ForegroundColor Green
}

Write-Host ""
Write-Host "Termine ! Vos fichiers .exe et l'Extension Vortex (.zip) sont dans : .\\release-pc\\" -ForegroundColor Green
Write-Host "Vous pouvez envoyer le .exe portable ou publier le .zip sur Nexus Mods sans quarantaine antivirus !" -ForegroundColor Green
Pause
`;
}

export function generateExtensionBuildScript(signalingServerUrl: string): string {
  const DEFAULT_URL = 'https://vortexlink.wispbyte.app';
  const trimmed = signalingServerUrl.trim().replace(/\/+$/, '');
  let cleanUrl = trimmed || DEFAULT_URL;
  const withProto = /^https?:\/\//i.test(cleanUrl)
    ? cleanUrl
    : cleanUrl.includes('.wispbyte.app')
      ? `https://${cleanUrl}`
      : `http://${cleanUrl}`;
  try {
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase();
    if ((host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) && host.endsWith('.run.app')) {
      cleanUrl = DEFAULT_URL;
    } else if (host.endsWith('.wispbyte.app')) {
      cleanUrl = `https://${parsed.hostname}`;
    } else {
      cleanUrl = parsed.origin;
    }
  } catch {
    cleanUrl = DEFAULT_URL;
  }

  return `# VortexLink — Script de creation de l'Extension Vortex (.zip — 0 .exe, 100% JavaScript)
# Placez ce script a la racine du projet dezippe (a cote de index.html) puis lancez-le avec PowerShell.
$ErrorActionPreference = "Stop"

$SignalingUrl = "${cleanUrl}"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

Write-Host "=== Generation de l'Extension VortexLink pour Vortex (.zip sans .exe) ===" -ForegroundColor Yellow
Write-Host "Serveur configure : $SignalingUrl" -ForegroundColor Cyan

if (-not (Test-Path "index.html") -or -not (Test-Path "extension\\index.js") -or -not (Test-Path "extension\\info.json")) {
  Write-Host ""
  Write-Host "ERREUR : Fichiers du projet ou dossier extension\\ introuvables." -ForegroundColor Red
  Write-Host "Dezippez bien le ZIP complet du projet et placez Build-VortexLink-Extension.ps1 a cote de index.html." -ForegroundColor Yellow
  Pause
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Erreur : Node.js 20+ est requis (https://nodejs.org)" -ForegroundColor Red
  Pause
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Write-Host "Installation rapide des dependances frontend..." -ForegroundColor Cyan
  npm install --legacy-peer-deps
  if ($LASTEXITCODE -ne 0) { Write-Host "Erreur lors de npm install." -ForegroundColor Red; Pause; exit 1 }
}

# 1. Compiler l'interface web (aucun Electron requis, prend ~5 secondes)
$env:VITE_SIGNALING_URL = $SignalingUrl
$env:VITE_DESKTOP_BUILD = "true"
npx vite build --base=./
if ($LASTEXITCODE -ne 0 -or -not (Test-Path "dist\\index.html")) {
  Write-Host "Erreur : la compilation Vite a echoue." -ForegroundColor Red
  Pause
  exit 1
}

# 2. Detecter automatiquement la version depuis extension\\info.json
$AppVersion = "1.3.2"
try {
  $InfoObj = Get-Content "extension\\info.json" -Raw | ConvertFrom-Json
  if ($InfoObj.version) { $AppVersion = $InfoObj.version }
} catch {}
Write-Host "Version de l'extension : v$AppVersion" -ForegroundColor Cyan

# 3. Preparer le dossier de l'extension et creer le ZIP pret pour Vortex / Nexus Mods
$OutDir = Join-Path (Get-Location).Path "release-extension"
$StageDir = Join-Path $OutDir "_stage"
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Path (Join-Path $StageDir "ui") -Force | Out-Null

Copy-Item "extension\\info.json" (Join-Path $StageDir "info.json") -Force
if (Test-Path "extension\\README.txt") {
  Copy-Item "extension\\README.txt" (Join-Path $StageDir "README.txt") -Force
}

$ExtIndex = [System.IO.File]::ReadAllText((Join-Path (Get-Location) "extension\\index.js"))
$ExtIndex = [regex]::Replace($ExtIndex, "const DEFAULT_SERVER_URL = '[^']*';", "const DEFAULT_SERVER_URL = '${cleanUrl}';")
[System.IO.File]::WriteAllText((Join-Path $StageDir "index.js"), $ExtIndex, $Utf8NoBom)

Copy-Item "dist\\*" (Join-Path $StageDir "ui") -Recurse -Force

$ZipPath = Join-Path $OutDir "VortexLink-Vortex-Extension-$AppVersion.zip"
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $ZipPath -Force
Remove-Item -Recurse -Force $StageDir

Write-Host ""
Write-Host "Termine ! Extension Vortex generee : .\\release-extension\\VortexLink-Vortex-Extension-$AppVersion.zip" -ForegroundColor Green
Write-Host "-> Glissez-deposez ce .zip dans Vortex > Extensions, ou uploadez-le sur Nexus Mods (aucun .exe, zero quarantaine)." -ForegroundColor Green
Write-Host "-> Vous pouvez aussi le publier dans Mode Admin > Etape 1 (Extension Vortex .zip) pour synchroniser les mises a jour automatiques !" -ForegroundColor Cyan
Pause
`;
}



import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Persistent releases directory for VortexLink auto-updates (Wispbyte / self-hosted)
const RELEASES_DIR = path.resolve(__dirname, 'releases');
const RELEASES_TMP_DIR = path.join(RELEASES_DIR, '.tmp');
const LATEST_META_PATH = path.join(RELEASES_DIR, 'latest.json');
const EXTENSION_RELEASES_DIR = path.join(RELEASES_DIR, 'extension');
const LATEST_EXT_META_PATH = path.join(EXTENSION_RELEASES_DIR, 'latest.json');
const ADMIN_AUTH_PATH = path.join(RELEASES_DIR, '.admin-auth.json');

interface ReleaseMetadata {
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  notes?: string;
  uploadedAt: number;
}

interface ActiveUpdateUpload {
  uploadId: string;
  target: 'exe' | 'extension';
  version: string;
  fileName: string;
  notes: string;
  tempPath: string;
  totalBytes: number;
  bytesWritten: number;
  nextChunkIndex: number;
  hash: crypto.Hash;
  createdAt: number;
}

const activeUpdateUploads = new Map<string, ActiveUpdateUpload>();

// Ephemeral in-memory admin sessions (never persisted to disk; 12h TTL)
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_MAX_FAILED_ATTEMPTS = 5;
const adminSessions = new Map<string, { createdAt: number; expiresAt: number }>();
const adminAuthFailures = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkAdminRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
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

function recordAdminAuthFailure(ip: string): number {
  const now = Date.now();
  const entry = adminAuthFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    adminAuthFailures.set(ip, { count: 1, resetAt: now + ADMIN_RATE_WINDOW_MS });
    return ADMIN_MAX_FAILED_ATTEMPTS - 1;
  }
  entry.count += 1;
  return Math.max(0, ADMIN_MAX_FAILED_ATTEMPTS - entry.count);
}

function clearAdminAuthFailures(ip: string): void {
  adminAuthFailures.delete(ip);
}

function createAdminSession(): { token: string; expiresAt: number } {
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

function verifyAdminSessionToken(providedToken: string): boolean {
  const token = (providedToken || '').trim();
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

function revokeAdminSessionToken(providedToken: string): void {
  const token = (providedToken || '').trim();
  if (!token) return;
  const providedDigest = crypto.createHash('sha256').update(token).digest();
  for (const storedToken of Array.from(adminSessions.keys())) {
    const storedDigest = crypto.createHash('sha256').update(storedToken).digest();
    if (crypto.timingSafeEqual(providedDigest, storedDigest)) {
      adminSessions.delete(storedToken);
    }
  }
}

function ensureReleasesDirs(): void {
  if (!fs.existsSync(RELEASES_DIR)) fs.mkdirSync(RELEASES_DIR, { recursive: true });
  if (!fs.existsSync(RELEASES_TMP_DIR)) fs.mkdirSync(RELEASES_TMP_DIR, { recursive: true });
  if (!fs.existsSync(EXTENSION_RELEASES_DIR)) fs.mkdirSync(EXTENSION_RELEASES_DIR, { recursive: true });
}

function safeReleasePath(fileName: string): string | null {
  const base = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || !/\.exe$/i.test(base)) return null;
  const resolved = path.resolve(RELEASES_DIR, base);
  if (!resolved.startsWith(RELEASES_DIR + path.sep)) return null;
  return resolved;
}

function safeExtensionReleasePath(fileName: string): string | null {
  const base = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || !/\.zip$/i.test(base)) return null;
  const resolved = path.resolve(EXTENSION_RELEASES_DIR, base);
  if (!resolved.startsWith(EXTENSION_RELEASES_DIR + path.sep)) return null;
  return resolved;
}

function hashSecretScrypt(secret: string, saltHex: string): Buffer {
  return crypto.scryptSync(secret, saltHex, 32);
}

function isAdminAuthConfigured(): { envConfigured: boolean; claimed: boolean } {
  const envKey = (process.env.UPDATE_ADMIN_KEY || '').trim();
  const claimed = fs.existsSync(ADMIN_AUTH_PATH);
  return { envConfigured: envKey.length >= 6, claimed };
}

function verifyUpdateAdminKey(providedKey: string): boolean {
  const key = (providedKey || '').trim();
  if (!key) return false;

  const envKey = (process.env.UPDATE_ADMIN_KEY || '').trim();
  if (envKey.length >= 6) {
    const a = crypto.createHash('sha256').update(key).digest();
    const b = crypto.createHash('sha256').update(envKey).digest();
    return crypto.timingSafeEqual(a, b);
  }

  try {
    if (!fs.existsSync(ADMIN_AUTH_PATH)) return false;
    const stored = JSON.parse(fs.readFileSync(ADMIN_AUTH_PATH, 'utf8')) as {
      salt?: string;
      hash?: string;
    };
    if (!stored.salt || !stored.hash) return false;
    const derived = hashSecretScrypt(key, stored.salt);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function extractAdminKeyFromReq(req: express.Request): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers['x-admin-key'];
  if (typeof headerKey === 'string') return headerKey.trim();
  return '';
}

function verifyAdminRequest(req: express.Request): boolean {
  const credential = extractAdminKeyFromReq(req);
  if (!credential) return false;
  return verifyAdminSessionToken(credential) || verifyUpdateAdminKey(credential);
}

function computeFileSha256Sync(filePath: string): string {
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

function readLatestRelease(): ReleaseMetadata | null {
  try {
    ensureReleasesDirs();
    if (fs.existsSync(LATEST_META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LATEST_META_PATH, 'utf8')) as ReleaseMetadata;
      const target = parsed.fileName ? safeReleasePath(parsed.fileName) : null;
      if (target && fs.existsSync(target) && parsed.version) {
        const stat = fs.statSync(target);
        return {
          ...parsed,
          sizeBytes: stat.size,
        };
      }
    }
    // Fallback: auto-discover any .exe manually uploaded into Wispbyte's /releases folder
    const exeFiles = fs
      .readdirSync(RELEASES_DIR)
      .filter((f) => /\.exe$/i.test(f) && !f.startsWith('.'))
      .map((f) => {
        const full = path.join(RELEASES_DIR, f);
        return { name: f, full, stat: fs.statSync(full) };
      })
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    if (exeFiles.length === 0) return null;
    const newest = exeFiles[0];
    const verMatch = newest.name.match(/(\d+\.\d+\.\d+)/);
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

function readLatestExtensionRelease(): ReleaseMetadata | null {
  try {
    ensureReleasesDirs();
    if (fs.existsSync(LATEST_EXT_META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LATEST_EXT_META_PATH, 'utf8')) as ReleaseMetadata;
      const target = parsed.fileName ? safeExtensionReleasePath(parsed.fileName) : null;
      if (target && fs.existsSync(target) && parsed.version) {
        const stat = fs.statSync(target);
        return {
          ...parsed,
          sizeBytes: stat.size,
        };
      }
    }
    const zipFiles = fs
      .readdirSync(EXTENSION_RELEASES_DIR)
      .filter((f) => /\.zip$/i.test(f) && !f.startsWith('.'))
      .map((f) => {
        const full = path.join(EXTENSION_RELEASES_DIR, f);
        return { name: f, full, stat: fs.statSync(full) };
      })
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    if (zipFiles.length === 0) return null;
    const newest = zipFiles[0];
    const verMatch = newest.name.match(/(\d+\.\d+\.\d+)/);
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

// Pure-Node ZIP archive builder (CRC32 + Deflate, zero external dependencies)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const useDeflate = compressed.length < uncompressed.length;
    const payload = useDeflate ? compressed : uncompressed;
    const method = useDeflate ? 8 : 0;
    const crc = computeCrc32(uncompressed);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDirSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function collectFilesRecursive(dirPath: string, zipPrefix: string, out: Array<{ name: string; data: Buffer }>): void {
  if (!fs.existsSync(dirPath)) return;
  const items = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const item of items) {
    if (item.name.startsWith('.')) continue;
    const full = path.join(dirPath, item.name);
    const zipName = zipPrefix ? `${zipPrefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      collectFilesRecursive(full, zipName, out);
    } else if (item.isFile()) {
      out.push({ name: zipName, data: fs.readFileSync(full) });
    }
  }
}

interface ConnectedPeer {
  peerId: string;
  displayName: string;
  ws: WebSocket;
  acceptedFriends: Set<string>;
}

interface PendingInvite {
  id: string;
  fromPeerId: string;
  fromDisplayName: string;
  toPeerId: string;
  createdAt: number;
}

interface SyncPackRecord {
  token: string;
  createdAt: number;
  createdBy: string;
  gameId: string;
  gameName: string;
  nexusDomain: string;
  directionLabel: string;
  mods: Array<{
    name: string;
    version: string;
    author?: string;
    category: string;
    syncScope: string;
    nexusModId?: string;
    nexusFileId?: string;
    downloadUrl?: string;
    reason: 'missing' | 'version-mismatch';
    currentVersion?: string;
  }>;
}

const PEER_ID_REGEX = /^VTX-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

// In-memory state (zero-discovery: peers are ONLY ever indexed by exact Peer ID)
const connectedPeers = new Map<string, ConnectedPeer>();
const pendingInvitesByTarget = new Map<string, PendingInvite[]>();
const syncPacks = new Map<string, SyncPackRecord>();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isValidPeerId(value: unknown): value is string {
  return typeof value === 'string' && PEER_ID_REGEX.test(value.trim());
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function notifyMutualFriendsOfPresence(peerId: string, online: boolean, displayName?: string): void {
  const self = connectedPeers.get(peerId);
  for (const [otherPeerId, otherPeer] of connectedPeers.entries()) {
    if (otherPeerId === peerId) continue;
    // STRICT PRIVACY: only inform peers who have explicitly added this exact peerId
    // AND (when coming online) where this peer also has them in acceptedFriends.
    const otherKnowsSelf = otherPeer.acceptedFriends.has(peerId);
    const selfKnowsOther = self ? self.acceptedFriends.has(otherPeerId) : true;
    if (otherKnowsSelf && selfKnowsOther) {
      sendJson(otherPeer.ws, {
        type: 'friend:presence',
        peerId,
        online,
        displayName: displayName || self?.displayName,
      });
    }
  }
}

function cleanupExpiredState(): void {
  const now = Date.now();
  const ttlMs = 24 * 60 * 60 * 1000;
  for (const [token, pack] of syncPacks.entries()) {
    if (now - pack.createdAt > ttlMs) {
      syncPacks.delete(token);
    }
  }
  for (const [targetId, invites] of pendingInvitesByTarget.entries()) {
    const fresh = invites.filter((inv) => now - inv.createdAt <= ttlMs);
    if (fresh.length === 0) {
      pendingInvitesByTarget.delete(targetId);
    } else {
      pendingInvitesByTarget.set(targetId, fresh);
    }
  }
  // Clean abandoned release uploads older than 30 minutes
  for (const [uid, session] of activeUpdateUploads.entries()) {
    if (now - session.createdAt > 30 * 60 * 1000) {
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {
        // ignore
      }
      activeUpdateUploads.delete(uid);
    }
  }
  // Clean expired admin sessions & rate-limit records
  for (const [tok, sess] of adminSessions.entries()) {
    if (now >= sess.expiresAt) adminSessions.delete(tok);
  }
  for (const [ip, entry] of adminAuthFailures.entries()) {
    if (now >= entry.resetAt) adminAuthFailures.delete(ip);
  }
}

setInterval(cleanupExpiredState, 30 * 60 * 1000).unref();

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  // Allow requests from compiled Electron desktop app (.exe)
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ── Admin Authentication (passcode verified strictly server-side) ────────
  const handleAdminStatus = (req: express.Request, res: express.Response) => {
    const auth = isAdminAuthConfigured();
    const latest = readLatestRelease();
    const latestExtension = readLatestExtensionRelease();
    res.json({
      ok: true,
      authConfigured: auth.envConfigured || auth.claimed,
      envConfigured: auth.envConfigured,
      claimed: auth.claimed,
      authenticated: verifyAdminRequest(req),
      latest,
      latestExtension,
    });
  };

  app.get('/api/admin/status', handleAdminStatus);
  app.get('/api/updates/status', handleAdminStatus);

  app.post('/api/admin/login', (req, res) => {
    const ip = getClientIp(req);
    const limit = checkAdminRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Trop de tentatives. Réessayez dans ${Math.ceil(limit.retryAfterSec / 60)} min.`,
        retryAfterSec: limit.retryAfterSec,
      });
      return;
    }

    const auth = isAdminAuthConfigured();
    if (!auth.envConfigured && !auth.claimed) {
      res.status(409).json({
        error: 'Aucun code administrateur n’est encore configuré sur ce serveur.',
        needsSetup: true,
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const passphrase = sanitizeText(body.passphrase, 128);
    if (!passphrase || !verifyUpdateAdminKey(passphrase)) {
      const remaining = recordAdminAuthFailure(ip);
      res.status(401).json({
        error:
          remaining > 0
            ? `Code administrateur incorrect (${remaining} tentative${remaining > 1 ? 's' : ''} restante${remaining > 1 ? 's' : ''}).`
            : 'Code administrateur incorrect. Accès temporairement bloqué (15 min).',
        attemptsRemaining: remaining,
      });
      return;
    }

    clearAdminAuthFailures(ip);
    const session = createAdminSession();
    res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/admin/logout', (req, res) => {
    revokeAdminSessionToken(extractAdminKeyFromReq(req));
    res.json({ ok: true });
  });

  const handleClaimAdmin = (req: express.Request, res: express.Response) => {
    const ip = getClientIp(req);
    const limit = checkAdminRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Trop de tentatives. Réessayez dans ${Math.ceil(limit.retryAfterSec / 60)} min.`,
      });
      return;
    }
    const auth = isAdminAuthConfigured();
    if (auth.envConfigured || auth.claimed) {
      res.status(409).json({ error: 'Code administrateur déjà configuré sur ce serveur.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const passphrase = sanitizeText(body.passphrase, 128);
    if (passphrase.length < 8) {
      res.status(400).json({ error: 'Le code administrateur doit contenir au moins 8 caractères.' });
      return;
    }
    try {
      ensureReleasesDirs();
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashSecretScrypt(passphrase, salt).toString('hex');
      // Atomic exclusive create ('wx') so only the first caller succeeds
      fs.writeFileSync(
        ADMIN_AUTH_PATH,
        JSON.stringify({ salt, hash, createdAt: Date.now() }, null, 2),
        { flag: 'wx', mode: 0o600 },
      );
      clearAdminAuthFailures(ip);
      const session = createAdminSession();
      res.status(201).json({ ok: true, token: session.token, expiresAt: session.expiresAt });
    } catch {
      res.status(409).json({ error: 'Code administrateur déjà revendiqué.' });
    }
  };

  app.post('/api/admin/claim', handleClaimAdmin);
  app.post('/api/updates/claim-admin', handleClaimAdmin);

  app.get('/api/updates/latest', (_req, res) => {
    const latest = readLatestRelease();
    res.json({
      ok: true,
      latest: latest
        ? {
            ...latest,
            downloadUrl: '/api/updates/download',
          }
        : null,
    });
  });

  app.get('/api/updates/download', (_req, res) => {
    const latest = readLatestRelease();
    if (!latest) {
      res.status(404).json({ error: 'Aucune mise à jour publiée pour le moment.' });
      return;
    }
    const target = safeReleasePath(latest.fileName);
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Fichier de mise à jour introuvable.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${latest.fileName}"`);
    res.setHeader('Content-Length', String(latest.sizeBytes));
    res.setHeader('X-Checksum-SHA256', latest.sha256);
    res.setHeader('X-VortexLink-Version', latest.version);
    fs.createReadStream(target).pipe(res);
  });

  // Vortex Extension (.zip) auto-update endpoints
  app.get('/api/updates/extension/latest', (_req, res) => {
    const latest = readLatestExtensionRelease();
    res.json({
      ok: true,
      latest: latest
        ? {
            ...latest,
            downloadUrl: '/api/updates/extension/download',
          }
        : null,
    });
  });

  app.get('/api/updates/extension/download', (_req, res) => {
    const latest = readLatestExtensionRelease();
    if (!latest) {
      res.status(404).json({ error: 'Aucune mise à jour d’extension publiée pour le moment.' });
      return;
    }
    const target = safeExtensionReleasePath(latest.fileName);
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Archive d’extension introuvable.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${latest.fileName}"`);
    res.setHeader('Content-Length', String(latest.sizeBytes));
    res.setHeader('X-Checksum-SHA256', latest.sha256);
    res.setHeader('X-VortexLink-Version', latest.version);
    fs.createReadStream(target).pipe(res);
  });

  // 1-click Vortex Extension (.zip) packager (zero .exe — packages public extension JS + compiled public UI)
  app.get('/api/extension/build-zip', (req, res) => {
    const extDir = path.resolve(__dirname, 'extension');
    const distDir = path.resolve(__dirname, 'dist');
    const infoPath = path.join(extDir, 'info.json');
    const indexJsPath = path.join(extDir, 'index.js');
    const readmePath = path.join(extDir, 'README.txt');
    const distIndexPath = path.join(distDir, 'index.html');

    if (!fs.existsSync(infoPath) || !fs.existsSync(indexJsPath)) {
      res.status(404).json({ error: 'Fichiers source de l’extension introuvables sur ce serveur.' });
      return;
    }
    if (!fs.existsSync(distIndexPath)) {
      res.status(409).json({
        error: 'Interface web compilée (dist/) absente sur ce serveur. Utilisez Build-VortexLink-Extension.ps1 en local.',
      });
      return;
    }

    try {
      const infoRaw = fs.readFileSync(infoPath, 'utf8');
      const infoParsed = JSON.parse(infoRaw) as { version?: string };
      const version = sanitizeText(infoParsed.version, 32) || '1.3.2';

      let indexJsContent = fs.readFileSync(indexJsPath, 'utf8');
      const requestedServerUrl = sanitizeText(req.query?.serverUrl, 200);
      if (requestedServerUrl && /^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/i.test(requestedServerUrl)) {
        const cleanUrl = requestedServerUrl.replace(/\/+$/, '');
        indexJsContent = indexJsContent.replace(
          /const DEFAULT_SERVER_URL = '[^']*';/,
          `const DEFAULT_SERVER_URL = '${cleanUrl}';`,
        );
      }

      const entries: Array<{ name: string; data: Buffer }> = [
        { name: 'info.json', data: Buffer.from(infoRaw, 'utf8') },
        { name: 'index.js', data: Buffer.from(indexJsContent, 'utf8') },
      ];
      if (fs.existsSync(readmePath)) {
        entries.push({ name: 'README.txt', data: fs.readFileSync(readmePath) });
      }
      collectFilesRecursive(distDir, 'ui', entries);

      const zipBuf = buildZipBuffer(entries);
      const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
      const fileName = `VortexLink-Vortex-Extension-${version}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Checksum-SHA256', sha256);
      res.setHeader('X-VortexLink-Version', version);
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la création du ZIP d’extension.',
      });
    }
  });

  // 1-click clean GitHub source archive (.zip) for Nexus Mods code review (excludes build outputs, secrets & internal files)
  app.get('/api/github/source-zip', (_req, res) => {
    try {
      const extDir = path.resolve(__dirname, 'extension');
      const infoPath = path.join(extDir, 'info.json');
      let version = '1.3.2';
      if (fs.existsSync(infoPath)) {
        const infoParsed = JSON.parse(fs.readFileSync(infoPath, 'utf8')) as { version?: string };
        version = sanitizeText(infoParsed.version, 32) || version;
      }

      const entries: Array<{ name: string; data: Buffer }> = [];
      const addIfExists = (relPath: string) => {
        const absPath = path.resolve(__dirname, relPath);
        if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
          entries.push({ name: relPath.replace(/\\/g, '/'), data: fs.readFileSync(absPath) });
        }
      };

      // Strictly allow-listed root repository files
      for (const rootFile of [
        'README.md',
        'LICENSE',
        '.gitignore',
        '.env.example',
        'package.json',
        'tsconfig.json',
        'vite.config.ts',
        'index.html',
        'server.ts',
      ]) {
        addIfExists(rootFile);
      }

      // Vortex extension sources
      for (const extFile of ['extension/info.json', 'extension/index.js', 'extension/README.txt']) {
        addIfExists(extFile);
      }

      // Public icon only (excludes any non-project assets)
      addIfExists('public/icon.png');

      // Unminified TypeScript / React UI source
      const srcDir = path.resolve(__dirname, 'src');
      if (fs.existsSync(srcDir)) {
        collectFilesRecursive(srcDir, 'src', entries);
      }

      const zipBuf = buildZipBuffer(entries);
      const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
      const fileName = `VortexLink-Source-${version}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Checksum-SHA256', sha256);
      res.setHeader('X-VortexLink-Version', version);
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la création de l’archive source GitHub.',
      });
    }
  });

  // Same-origin fallback bridge strictly scoped to the official Wispbyte admin/update endpoints
  // (bypasses browser/iframe/adblock restrictions on cross-origin requests to *.wispbyte.app)
  const WISPBYTE_UPSTREAM_ORIGIN = 'https://vortexlink.wispbyte.app';
  const WISPBYTE_BRIDGE_ALLOWLIST =
    /^\/api\/(admin\/(status|login|claim|logout)|bug-reports(\/[a-zA-Z0-9_-]{1,64})?|updates\/(status|claim-admin|upload-init|upload-chunk|upload-finish|extension\/download))$/;

  app.all('/api/wispbyte-bridge/*', async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'DELETE'].includes(method)) {
      res.status(405).json({ error: 'Méthode non autorisée.' });
      return;
    }
    const targetPath = req.path.replace(/^\/api\/wispbyte-bridge/, '');
    if (!WISPBYTE_BRIDGE_ALLOWLIST.test(targetPath)) {
      res.status(403).json({ error: 'Chemin non autorisé sur le relais Wispbyte.' });
      return;
    }

    try {
      const fwdHeaders: Record<string, string> = {};
      if (typeof req.headers.authorization === 'string' && req.headers.authorization.trim()) {
        fwdHeaders.Authorization = req.headers.authorization;
      }
      if (typeof req.headers['x-admin-key'] === 'string' && req.headers['x-admin-key'].trim()) {
        fwdHeaders['X-Admin-Key'] = req.headers['x-admin-key'];
      }
      const init: RequestInit = {
        method,
        headers: fwdHeaders,
        signal: AbortSignal.timeout(25000),
      };
      if (method === 'POST') {
        fwdHeaders['Content-Type'] = 'application/json';
        init.body = JSON.stringify(req.body ?? {});
      }

      const upstreamRes = await fetch(`${WISPBYTE_UPSTREAM_ORIGIN}${targetPath}`, init);
      const ct = upstreamRes.headers.get('content-type');
      const disp = upstreamRes.headers.get('content-disposition');
      const ver = upstreamRes.headers.get('x-vortexlink-version');
      if (ct) res.setHeader('Content-Type', ct);
      if (disp) res.setHeader('Content-Disposition', disp);
      if (ver) res.setHeader('X-VortexLink-Version', ver);
      res.setHeader('Cache-Control', 'no-store');

      const buf = Buffer.from(await upstreamRes.arrayBuffer());
      res.status(upstreamRes.status).send(buf);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Relais Wispbyte indisponible : ${err.message}`
            : 'Relais Wispbyte indisponible.',
      });
    }
  });

  app.post('/api/updates/upload-init', (req, res) => {
    if (!verifyAdminRequest(req)) {
      res.status(401).json({ error: 'Session administrateur invalide ou expirée.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const targetKind: 'exe' | 'extension' = body.target === 'extension' ? 'extension' : 'exe';
    const version = sanitizeText(body.version, 32);
    const defaultName =
      targetKind === 'extension'
        ? `VortexLink-Vortex-Extension-${version}.zip`
        : `VortexLink-${version}.exe`;
    const rawFileName = sanitizeText(body.fileName, 120) || defaultName;
    const notes = sanitizeText(body.notes, 2000);
    const totalBytes = Number(body.totalBytes) || 0;

    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
      res.status(400).json({ error: 'Version invalide (exemple attendu : 1.3.2).' });
      return;
    }
    const safeTarget =
      targetKind === 'extension'
        ? safeExtensionReleasePath(rawFileName)
        : safeReleasePath(rawFileName);
    if (!safeTarget) {
      res.status(400).json({
        error:
          targetKind === 'extension'
            ? 'Le fichier doit être une archive ZIP (.zip) pour l’extension Vortex.'
            : 'Le fichier doit être un exécutable Windows (.exe).',
      });
      return;
    }
    if (totalBytes <= 0 || totalBytes > 350 * 1024 * 1024) {
      res.status(400).json({ error: 'Taille de fichier invalide (max 350 Mo).' });
      return;
    }

    ensureReleasesDirs();
    const uploadId = crypto.randomBytes(16).toString('hex');
    const tempPath = path.join(RELEASES_TMP_DIR, `${uploadId}.part`);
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
      res.status(401).json({ error: 'Non autorisé.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const uploadId = sanitizeText(body.uploadId, 64);
    const chunkIndex = Number(body.chunkIndex);
    const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';

    const session = activeUpdateUploads.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Session d’envoi introuvable ou expirée.' });
      return;
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex !== session.nextChunkIndex) {
      res.status(400).json({ error: `Chunk hors séquence (attendu ${session.nextChunkIndex}).` });
      return;
    }
    if (!dataBase64) {
      res.status(400).json({ error: 'Chunk vide.' });
      return;
    }

    const buf = Buffer.from(dataBase64, 'base64');
    if (session.bytesWritten + buf.length > 350 * 1024 * 1024) {
      res.status(413).json({ error: 'Fichier trop volumineux.' });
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
      res.status(401).json({ error: 'Non autorisé.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const uploadId = sanitizeText(body.uploadId, 64);
    const session = activeUpdateUploads.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Session d’envoi introuvable.' });
      return;
    }
    activeUpdateUploads.delete(uploadId);

    const isExtension = session.target === 'extension';
    const target = isExtension
      ? safeExtensionReleasePath(session.fileName)
      : safeReleasePath(session.fileName);
    if (!target) {
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {
        // ignore
      }
      res.status(400).json({ error: 'Nom de fichier invalide.' });
      return;
    }

    try {
      const sha256 = session.hash.digest('hex');
      const targetDir = isExtension ? EXTENSION_RELEASES_DIR : RELEASES_DIR;
      const extPattern = isExtension ? /\.zip$/i : /\.exe$/i;
      // Remove older release files in target directory to keep Wispbyte disk usage small
      for (const existing of fs.readdirSync(targetDir)) {
        if (extPattern.test(existing) && existing !== session.fileName) {
          const oldPath = isExtension
            ? safeExtensionReleasePath(existing)
            : safeReleasePath(existing);
          if (oldPath) {
            try {
              fs.unlinkSync(oldPath);
            } catch {
              // ignore
            }
          }
        }
      }
      fs.renameSync(session.tempPath, target);
      const metadata: ReleaseMetadata = {
        version: session.version,
        fileName: session.fileName,
        sizeBytes: session.bytesWritten,
        sha256,
        notes: session.notes,
        uploadedAt: Date.now(),
      };
      const metaPath = isExtension ? LATEST_EXT_META_PATH : LATEST_META_PATH;
      fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2), 'utf8');
      console.log(
        `[Updates] Published VortexLink ${isExtension ? 'Extension' : 'Desktop'} v${metadata.version} (${metadata.fileName}, ${metadata.sizeBytes} bytes)`,
      );
      res.status(201).json({ ok: true, target: session.target, latest: metadata });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur d’enregistrement.' });
    }
  });

  // Quiet bug reports inbox (never clutters normal users; accessible in Owner Panel or server logs)
  const bugReports: Array<{
    id: string;
    createdAt: number;
    reporter: string;
    category: string;
    description: string;
    context?: string;
  }> = [];

  app.post('/api/bug-reports', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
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
    console.log(`[BugReport] (${record.category}) ${record.reporter}: ${record.description.slice(0, 120)}`);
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

  // Create rapid sync download pack (unguessable 48-char hex token)
  app.post('/api/sync-packs', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const gameId = sanitizeText(body.gameId, 64);
    const gameName = sanitizeText(body.gameName, 120);
    const nexusDomain = sanitizeText(body.nexusDomain, 64);
    const createdBy = sanitizeText(body.createdBy, 64) || 'Utilisateur';
    const directionLabel = sanitizeText(body.directionLabel, 140) || 'Synchronisation Vortex';
    const rawMods = Array.isArray(body.mods) ? body.mods : [];

    if (!gameId || !gameName || rawMods.length === 0 || rawMods.length > 500) {
      res.status(400).json({ error: 'Données du pack de synchronisation invalides.' });
      return;
    }

    // Cap stored packs to prevent memory exhaustion
    if (syncPacks.size >= 500) {
      const oldestKey = syncPacks.keys().next().value;
      if (oldestKey) syncPacks.delete(oldestKey);
    }

    const token = crypto.randomBytes(24).toString('hex');
    const mods = rawMods.map((item) => {
      const m = item as Record<string, unknown>;
      const rawUrl = sanitizeText(m.downloadUrl, 500);
      const safeUrl =
        rawUrl.startsWith('https://') || rawUrl.startsWith('http://') ? rawUrl : undefined;
      return {
        name: sanitizeText(m.name, 160) || 'Mod sans nom',
        version: sanitizeText(m.version, 40) || '1.0',
        author: sanitizeText(m.author, 80) || undefined,
        category: sanitizeText(m.category, 40) || 'other',
        syncScope: m.syncScope === 'client-only' ? 'client-only' : 'coop-required',
        nexusModId: sanitizeText(m.nexusModId, 24) || undefined,
        nexusFileId: sanitizeText(m.nexusFileId, 24) || undefined,
        downloadUrl: safeUrl,
        reason: (m.reason === 'version-mismatch' ? 'version-mismatch' : 'missing') as
          | 'missing'
          | 'version-mismatch',
        currentVersion: sanitizeText(m.currentVersion, 40) || undefined,
      };
    });

    const record: SyncPackRecord = {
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
    res.status(201).json({
      token,
      createdAt: record.createdAt,
      modCount: mods.length,
    });
  });

  // Retrieve rapid sync download pack by exact secret token
  app.get('/api/sync-packs/:token', (req, res) => {
    const token = sanitizeText(req.params.token, 64);
    if (!/^[a-f0-9]{48}$/.test(token)) {
      res.status(404).json({ error: 'Lien de synchronisation introuvable ou expiré.' });
      return;
    }
    const pack = syncPacks.get(token);
    if (!pack) {
      res.status(404).json({ error: 'Lien de synchronisation introuvable ou expiré.' });
      return;
    }
    res.json(pack);
  });

  const server = http.createServer(app);

  // Private P2P Signaling & Targeted Relay WebSocket Server
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let registeredPeerId: string | null = null;

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;

      if (type === 'register') {
        const peerId = msg.peerId;
        if (!isValidPeerId(peerId)) {
          sendJson(ws, { type: 'error', message: 'Peer ID invalide.' });
          return;
        }
        const displayName = sanitizeText(msg.displayName, 48) || 'Joueur';
        const rawFriends = Array.isArray(msg.acceptedFriends) ? msg.acceptedFriends : [];
        const acceptedFriends = new Set<string>(
          rawFriends.filter((id): id is string => isValidPeerId(id) && id !== peerId),
        );

        // Replace previous socket if same peerId reconnected
        const previous = connectedPeers.get(peerId);
        if (previous && previous.ws !== ws && previous.ws.readyState === WebSocket.OPEN) {
          previous.ws.close(4000, 'Replaced by new session');
        }

        registeredPeerId = peerId;
        connectedPeers.set(peerId, {
          peerId,
          displayName,
          ws,
          acceptedFriends,
        });

        // Send presence ONLY for mutually-accepted friends currently online
        const onlineFriends: Array<{ peerId: string; displayName: string }> = [];
        for (const friendId of acceptedFriends) {
          const friend = connectedPeers.get(friendId);
          if (friend && friend.acceptedFriends.has(peerId)) {
            onlineFriends.push({
              peerId: friend.peerId,
              displayName: friend.displayName,
            });
          }
        }

        sendJson(ws, {
          type: 'registered',
          peerId,
          onlineFriends,
        });

        // Deliver any queued incoming invites addressed strictly to this exact peerId
        const queued = pendingInvitesByTarget.get(peerId);
        if (queued && queued.length > 0) {
          for (const invite of queued) {
            sendJson(ws, {
              type: 'friend:invite-received',
              invite,
            });
          }
          pendingInvitesByTarget.delete(peerId);
        }

        // Notify mutual friends that this peer is now online
        notifyMutualFriendsOfPresence(peerId, true, displayName);
        return;
      }

      if (!registeredPeerId) {
        return;
      }
      const sender = connectedPeers.get(registeredPeerId);
      if (!sender) return;

      if (type === 'profile:update') {
        const newName = sanitizeText(msg.displayName, 48);
        if (newName) {
          sender.displayName = newName;
          notifyMutualFriendsOfPresence(registeredPeerId, true, newName);
        }
        return;
      }

      if (type === 'friends:sync') {
        const rawFriends = Array.isArray(msg.acceptedFriends) ? msg.acceptedFriends : [];
        sender.acceptedFriends = new Set<string>(
          rawFriends.filter((id): id is string => isValidPeerId(id) && id !== registeredPeerId),
        );
        // Report back currently online mutual friends
        for (const friendId of sender.acceptedFriends) {
          const friend = connectedPeers.get(friendId);
          if (friend && friend.acceptedFriends.has(registeredPeerId)) {
            sendJson(ws, {
              type: 'friend:presence',
              peerId: friend.peerId,
              online: true,
              displayName: friend.displayName,
            });
            sendJson(friend.ws, {
              type: 'friend:presence',
              peerId: registeredPeerId,
              online: true,
              displayName: sender.displayName,
            });
          }
        }
        return;
      }

      if (type === 'friend:invite') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId) || targetPeerId === registeredPeerId) {
          sendJson(ws, { type: 'friend:invite-ack', targetPeerId, status: 'invalid' });
          return;
        }

        // Remember that sender trusts targetPeerId
        sender.acceptedFriends.add(targetPeerId);

        const target = connectedPeers.get(targetPeerId);
        // If target ALREADY has sender in acceptedFriends, link immediately!
        if (target && target.acceptedFriends.has(registeredPeerId)) {
          sendJson(ws, {
            type: 'friend:accepted',
            peerId: target.peerId,
            displayName: target.displayName,
            online: true,
          });
          sendJson(target.ws, {
            type: 'friend:accepted',
            peerId: registeredPeerId,
            displayName: sender.displayName,
            online: true,
          });
          return;
        }

        const invite: PendingInvite = {
          id: crypto.randomUUID(),
          fromPeerId: registeredPeerId,
          fromDisplayName: sender.displayName,
          toPeerId: targetPeerId,
          createdAt: Date.now(),
        };

        if (target) {
          sendJson(target.ws, {
            type: 'friend:invite-received',
            invite,
          });
          sendJson(ws, {
            type: 'friend:invite-ack',
            targetPeerId,
            status: 'delivered',
          });
        } else {
          // Queue silently — do NOT leak whether targetPeerId exists or is offline!
          const list = pendingInvitesByTarget.get(targetPeerId) || [];
          if (!list.some((i) => i.fromPeerId === registeredPeerId)) {
            list.push(invite);
            pendingInvitesByTarget.set(targetPeerId, list.slice(-20));
          }
          sendJson(ws, {
            type: 'friend:invite-ack',
            targetPeerId,
            status: 'queued',
          });
        }
        return;
      }

      if (type === 'friend:accept') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId) || targetPeerId === registeredPeerId) return;

        sender.acceptedFriends.add(targetPeerId);
        const target = connectedPeers.get(targetPeerId);
        if (target) {
          target.acceptedFriends.add(registeredPeerId);
          sendJson(target.ws, {
            type: 'friend:accepted',
            peerId: registeredPeerId,
            displayName: sender.displayName,
            online: true,
          });
          sendJson(ws, {
            type: 'friend:presence',
            peerId: target.peerId,
            online: true,
            displayName: target.displayName,
          });
        }
        return;
      }

      if (type === 'friend:decline') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId)) return;
        const target = connectedPeers.get(targetPeerId);
        if (target) {
          sendJson(target.ws, {
            type: 'friend:declined',
            peerId: registeredPeerId,
          });
        }
        return;
      }

      if (type === 'friend:remove') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId)) return;
        sender.acceptedFriends.delete(targetPeerId);
        const target = connectedPeers.get(targetPeerId);
        if (target) {
          sendJson(target.ws, {
            type: 'friend:presence',
            peerId: registeredPeerId,
            online: false,
          });
        }
        return;
      }

      // WebRTC signaling (SDP Offer/Answer & ICE candidates) — strictly mutual friends only
      if (type === 'p2p:signal') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId)) return;
        const target = connectedPeers.get(targetPeerId);
        if (
          !target ||
          !sender.acceptedFriends.has(targetPeerId) ||
          !target.acceptedFriends.has(registeredPeerId)
        ) {
          return;
        }
        sendJson(target.ws, {
          type: 'p2p:signal',
          fromPeerId: registeredPeerId,
          signalType: msg.signalType,
          payload: msg.payload,
        });
        return;
      }

      // Lightweight private relay fallback (strictly for small signaling/chat/metadata; NEVER mod file chunks)
      if (type === 'p2p:relay') {
        const targetPeerId = msg.targetPeerId;
        if (!isValidPeerId(targetPeerId)) return;
        const packetObj =
          msg.packet && typeof msg.packet === 'object' ? (msg.packet as Record<string, unknown>) : null;
        if (packetObj?.kind === 'mod-transfer:chunk') {
          sendJson(ws, {
            type: 'p2p:delivery-failed',
            targetPeerId,
            reason: 'direct-p2p-required',
          });
          return;
        }
        const serializedRelay = JSON.stringify({
          type: 'p2p:relay',
          fromPeerId: registeredPeerId,
          fromDisplayName: sender.displayName,
          packet: msg.packet,
        });
        if (Buffer.byteLength(serializedRelay, 'utf8') > 256 * 1024) {
          sendJson(ws, {
            type: 'p2p:delivery-failed',
            targetPeerId,
            reason: 'relay-payload-too-large',
          });
          return;
        }
        const target = connectedPeers.get(targetPeerId);
        if (
          !target ||
          !sender.acceptedFriends.has(targetPeerId) ||
          !target.acceptedFriends.has(registeredPeerId)
        ) {
          sendJson(ws, {
            type: 'p2p:delivery-failed',
            targetPeerId,
            reason: 'offline-or-unauthorized',
          });
          return;
        }
        if (target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(serializedRelay);
        }
        return;
      }
    });

    ws.on('close', () => {
      if (registeredPeerId) {
        const current = connectedPeers.get(registeredPeerId);
        if (current && current.ws === ws) {
          notifyMutualFriendsOfPresence(registeredPeerId, false);
          connectedPeers.delete(registeredPeerId);
        }
      }
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VortexLink server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

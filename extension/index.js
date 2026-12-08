'use strict';

// VortexLink — Official Vortex Mod Manager Extension (Zero .exe, Pure JavaScript)
// Works across ALL games managed by Vortex + Outside-Vortex folders (Stardew Valley, Minecraft, etc.)

const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const APP_VERSION = '1.3.2';
const DEFAULT_SERVER_URL = 'https://vortexlink.wispbyte.app';
const UI_DIR = path.join(__dirname, 'ui');

const VORTEX_INTERNAL_DIRS = new Set([
  'downloads',
  'temp',
  'plugins',
  'state.v2',
  'metadb',
  'dictionaries',
  'cache',
  'logs',
  'backup',
  'backups',
  'updates',
  'extensions',
  'themes',
  'assets',
  'vortex',
  '_vortexlink_bisect_disabled',
]);

const GENERIC_SUBFOLDER_NAMES = new Set([
  'data', 'content', 'contents', 'mods', 'mod', 'assets', 'textures', 'meshes',
  'scripts', 'sound', 'sounds', 'music', 'interface', 'menus', 'bepinex',
  'plugins', 'patchers', 'config', 'configs', 'bin', 'x64', 'r6', 'archive',
  'red4ext', 'skse', 'f4se', 'obse', 'nvse', 'fomod', 'docs', 'readme', 'optional',
]);

const VANILLA_MASTER_FILES = new Set([
  'skyrim.esm', 'update.esm', 'dawnguard.esm', 'hearthfires.esm', 'dragonborn.esm',
  'fallout4.esm', 'dlcrobot.esm', 'dlcworkshop01.esm', 'dlccoast.esm',
  'dlcworkshop02.esm', 'dlcworkshop03.esm', 'dlcnukaworld.esm',
  'starfield.esm', 'oblivion.esm', 'falloutnv.esm', 'gustav.pak', 'gustavdev.pak', 'shared.pak',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webp': 'image/webp',
};

let vortexContextRef = null;
let bridgeServer = null;
let bridgePort = 0;
const bridgeSessionToken = crypto.randomBytes(24).toString('hex');
const activeP2PPackages = new Map();
const activeP2PReceives = new Map();
let activeTestProcess = null;
let downloadsWatchTimer = null;
const downloadsWatchKnown = new Map();
const downloadsWatchPendingSize = new Map();
const pendingWatchedDownloads = [];

function getVortexApiHelpers() {
  try {
    return require('vortex-api');
  } catch {
    return null;
  }
}

function getLiveVortexState() {
  try {
    return vortexContextRef?.api?.getState?.() || null;
  } catch {
    return null;
  }
}

function getVortexDocumentsDir() {
  try {
    const vortexApi = getVortexApiHelpers();
    const p = vortexApi?.util?.getVortexPath?.('documents');
    if (p && typeof p === 'string') return p;
  } catch {
    // Ignore
  }
  return path.join(os.homedir(), 'Documents');
}

function getSnapshotsBaseDir(gameId) {
  const safe = String(gameId || 'general').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'general';
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'VortexLink', 'snapshots', safe);
}

// ── Metadata & Version Parsers ────────────────────────────────────────────────
function stripJsonCommentsAndBom(raw) {
  let text = String(raw || '').replace(/^\uFEFF/, '');
  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJsonLenient(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(stripJsonCommentsAndBom(raw));
    } catch {
      return null;
    }
  }
}

function formatManifestVersion(v) {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object') {
    const maj = v.MajorVersion ?? v.majorVersion ?? v.major;
    const min = v.MinorVersion ?? v.minorVersion ?? v.minor;
    const pat = v.PatchVersion ?? v.patchVersion ?? v.patch;
    if (maj !== undefined && min !== undefined) {
      return pat !== undefined ? `${maj}.${min}.${pat}` : `${maj}.${min}.0`;
    }
  }
  return '';
}

function findSmapiManifestsInDir(dirPath, maxDepth = 2, depth = 0, out = []) {
  if (depth > maxDepth || !dirPath || !fs.existsSync(dirPath)) return out;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === 'manifest.json') {
        const full = path.join(dirPath, entry.name);
        const parsed = parseJsonLenient(fs.readFileSync(full, 'utf8'));
        const uid = parsed?.UniqueID || parsed?.uniqueId || parsed?.id || '';
        const name = parsed?.Name || parsed?.name || '';
        const ver = formatManifestVersion(parsed?.Version ?? parsed?.version);
        let nexusModId;
        const keys = Array.isArray(parsed?.UpdateKeys) ? parsed.UpdateKeys : [];
        for (const k of keys) {
          const m = String(k || '').match(/Nexus\s*:\s*(\d+)/i);
          if (m) {
            nexusModId = m[1];
            break;
          }
        }
        out.push({
          filePath: full,
          valid: Boolean(parsed && (uid || name)),
          meta: {
            modInternalId: uid ? String(uid).trim() : undefined,
            name: name ? String(name).trim() : undefined,
            version: ver || undefined,
            nexusModId,
          },
        });
      } else if (entry.isDirectory() && depth < maxDepth && !entry.name.startsWith('.')) {
        findSmapiManifestsInDir(path.join(dirPath, entry.name), maxDepth, depth + 1, out);
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return out;
}

function parseFolderName(rawName) {
  const cleaned = String(rawName || '')
    .replace(/^\.+/, '')
    .replace(/\.disabled$/i, '')
    .replace(/\.(zip|7z|rar|jar|pak|esp|esm|esl)$/i, '')
    .trim();
  const nexusPattern = cleaned.match(/^(.+?)-(\d{2,9})-(\d+(?:[-._]\d+){0,3})(?:-(\d{9,13}))?$/);
  if (nexusPattern) {
    return {
      name: nexusPattern[1].replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(),
      nexusModId: nexusPattern[2],
      version: nexusPattern[3].replace(/-/g, '.'),
      versionUnknown: false,
      timestampMs: nexusPattern[4]
        ? Number(nexusPattern[4].length === 10 ? `${nexusPattern[4]}000` : nexusPattern[4])
        : undefined,
    };
  }
  const verMatch = cleaned.match(/(?:^|[\s_-])v?(\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.]+)?)$/i);
  if (verMatch) {
    return {
      name: cleaned.slice(0, verMatch.index).replace(/[_-]+/g, ' ').trim() || cleaned,
      version: verMatch[1],
      versionUnknown: false,
    };
  }
  return {
    name: cleaned.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || rawName,
    version: '',
    versionUnknown: true,
  };
}

function collectFolderStats(dirPath, depth = 0) {
  let totalSize = 0;
  const plugins = [];
  if (depth > 3) return { totalSize, plugins };
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        try {
          totalSize += fs.statSync(full).size;
        } catch {
          // Ignore
        }
        if (/\.(esp|esm|esl|pak|jar|ts4script|package|archive|tmod|dll|asi)$/i.test(entry.name)) {
          if (plugins.length < 12) plugins.push(entry.name);
        }
      } else if (entry.isDirectory() && depth < 3 && !entry.name.startsWith('.')) {
        const sub = collectFolderStats(full, depth + 1);
        totalSize += sub.totalSize;
        for (const p of sub.plugins) {
          if (plugins.length < 12) plugins.push(p);
        }
      }
    }
  } catch {
    // Ignore
  }
  return { totalSize, plugins };
}

function readZipEntryBuffer(zipBuf, targetMatcher) {
  let eocd = -1;
  const minPos = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const totalEntries = zipBuf.readUInt16LE(eocd + 10);
  const cdOffset = zipBuf.readUInt32LE(eocd + 16);
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= zipBuf.length; i++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOff = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (targetMatcher(name)) {
      if (localHeaderOff + 30 > zipBuf.length) return null;
      const lNameLen = zipBuf.readUInt16LE(localHeaderOff + 26);
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOff + 28);
      const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
      const comp = zipBuf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return comp;
      if (method === 8) return zlib.inflateRawSync(comp);
      return null;
    }
  }
  return null;
}

function readJarModManifest(jarPath) {
  try {
    const stat = fs.statSync(jarPath);
    if (stat.size > 40 * 1024 * 1024) return { hasManifest: true, isZipValid: true };
    const buf = fs.readFileSync(jarPath);
    let hasEocd = false;
    const minPos = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        hasEocd = true;
        break;
      }
    }
    if (!hasEocd) return { hasManifest: false, isZipValid: false };

    const fabricBuf = readZipEntryBuffer(buf, (n) => n === 'fabric.mod.json');
    if (fabricBuf) {
      const parsed = parseJsonLenient(fabricBuf.toString('utf8'));
      if (parsed) {
        return {
          name: parsed.name || parsed.id,
          version: parsed.version,
          modInternalId: parsed.id,
          loader: 'fabric',
          hasManifest: true,
          isZipValid: true,
        };
      }
    }
    const quiltBuf = readZipEntryBuffer(buf, (n) => n === 'quilt.mod.json');
    if (quiltBuf) {
      const parsed = parseJsonLenient(quiltBuf.toString('utf8'));
      const ql = parsed?.quilt_loader;
      if (ql) {
        return {
          name: ql.metadata?.name || ql.id,
          version: ql.version,
          modInternalId: ql.id,
          loader: 'quilt',
          hasManifest: true,
          isZipValid: true,
        };
      }
    }
    const tomlBuf = readZipEntryBuffer(
      buf,
      (n) => n === 'META-INF/neoforge.mods.toml' || n === 'META-INF/mods.toml',
    );
    if (tomlBuf) {
      const txt = tomlBuf.toString('utf8');
      const idM = txt.match(/modId\s*=\s*"([^"]+)"/);
      const nameM = txt.match(/displayName\s*=\s*"([^"]+)"/);
      const verM = txt.match(/version\s*=\s*"([^"]+)"/);
      const ver = verM && !verM[1].includes('${') ? verM[1] : undefined;
      return {
        name: nameM?.[1] || idM?.[1],
        version: ver,
        modInternalId: idM?.[1],
        loader: 'forge',
        hasManifest: true,
        isZipValid: true,
      };
    }
    return { hasManifest: false, isZipValid: true };
  } catch {
    return { hasManifest: false, isZipValid: false };
  }
}

function readModMetadataFiles(dirPath) {
  const meta = {};
  try {
    const metaIni = path.join(dirPath, 'meta.ini');
    if (fs.existsSync(metaIni)) {
      const txt = fs.readFileSync(metaIni, 'utf8');
      const idM = txt.match(/modid\s*=\s*(\d+)/i);
      const verM = txt.match(/version\s*=\s*([^\r\n]+)/i);
      if (idM) meta.nexusModId = idM[1].trim();
      if (verM && !verM[1].trim().startsWith('d')) meta.version = verM[1].trim();
    }
    const manifestJson = path.join(dirPath, 'manifest.json');
    if (fs.existsSync(manifestJson)) {
      const parsed = parseJsonLenient(fs.readFileSync(manifestJson, 'utf8'));
      if (parsed) {
        if (parsed.Name || parsed.name) meta.name = String(parsed.Name || parsed.name).trim();
        const ver = formatManifestVersion(parsed.Version ?? parsed.version);
        if (ver) meta.version = ver;
        if (parsed.UniqueID || parsed.uniqueId) {
          meta.modInternalId = String(parsed.UniqueID || parsed.uniqueId).trim();
          meta.loader = 'smapi';
        }
        const keys = Array.isArray(parsed.UpdateKeys) ? parsed.UpdateKeys : [];
        for (const k of keys) {
          const m = String(k || '').match(/Nexus\s*:\s*(\d+)/i);
          if (m) {
            meta.nexusModId = m[1];
            break;
          }
        }
      }
    }
  } catch {
    // Ignore
  }
  return meta;
}

// ── Vortex Staging, Live Redux State & External Folders Discovery ────────────
const GAME_ALIAS_GROUPS = [
  ['skyrimse', 'skyrimspecialedition'],
  ['falloutnv', 'newvegas'],
  ['thesims4', 'sims4'],
  ['mountandblade2bannerlord', 'bannerlord'],
  ['monsterhunterworld', 'mhw'],
];

function getGameIdCandidates(gameId, nexusDomain) {
  const out = [];
  const seen = new Set();
  const push = (val) => {
    const clean = String(val || '').trim().toLowerCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  push(gameId);
  push(nexusDomain);
  for (const group of GAME_ALIAS_GROUPS) {
    if (group.some((alias) => seen.has(alias))) {
      for (const alias of group) push(alias);
    }
  }
  return out;
}

function findMatchingObjectKey(obj, candidates) {
  if (!obj || typeof obj !== 'object') return null;
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    if (Object.prototype.hasOwnProperty.call(obj, cand)) return cand;
    const match = keys.find((k) => k.toLowerCase() === cand);
    if (match) return match;
  }
  return null;
}

function getVortexUserDataDir() {
  try {
    const vortexApi = getVortexApiHelpers();
    const p = vortexApi?.util?.getVortexPath?.('userData');
    if (p && typeof p === 'string') return p;
  } catch {
    // Fall back to APPDATA
  }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Vortex');
}

function expandVortexPathTags(rawPath, gameId) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  const userData = getVortexUserDataDir();
  const gid = String(gameId || '').trim();
  const expanded = rawPath
    .replace(/\{USERDATA\}/gi, userData)
    .replace(/\{BASE\}/gi, userData)
    .replace(/\{GAME\}/gi, gid)
    .replace(/\{GAME_ID\}/gi, gid);
  try {
    return path.normalize(expanded);
  } catch {
    return expanded;
  }
}

function getActiveVortexGameId(state) {
  try {
    const vortexApi = getVortexApiHelpers();
    const fromSelector = vortexApi?.selectors?.activeGameId?.(state);
    if (fromSelector && typeof fromSelector === 'string') return fromSelector.toLowerCase();
  } catch {
    // Fallback to raw Redux state
  }
  try {
    const activeProfileId = state?.settings?.profiles?.activeProfileId;
    const profile = activeProfileId ? state?.persistent?.profiles?.[activeProfileId] : null;
    if (profile?.gameId) return String(profile.gameId).toLowerCase();
  } catch {
    // Ignore
  }
  return null;
}

function isExistingDir(p) {
  if (!p || typeof p !== 'string') return false;
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function findStagingFolderForGame(gameId, nexusDomain, preferredPath) {
  if (preferredPath && isExistingDir(preferredPath)) {
    return preferredPath;
  }

  const candidates = getGameIdCandidates(gameId, nexusDomain);
  const state = getLiveVortexState();
  const vortexApi = getVortexApiHelpers();

  // 1. Ask live Vortex Redux state first (handles custom drives + {USERDATA}/{GAME} tags!)
  if (state) {
    if (vortexApi?.selectors?.installPathForGame) {
      for (const candidateId of candidates) {
        try {
          const raw = vortexApi.selectors.installPathForGame(state, candidateId);
          const resolved = expandVortexPathTags(raw, candidateId);
          if (isExistingDir(resolved)) return resolved;
        } catch {
          // Ignore selector mismatch
        }
      }
    }

    const modPaths = state?.settings?.mods?.paths || {};
    const matchedPathKey = findMatchingObjectKey(modPaths, candidates);
    if (matchedPathKey) {
      const entry = modPaths[matchedPathKey];
      const raw = typeof entry === 'string' ? entry : entry?.path;
      const resolved = expandVortexPathTags(raw, matchedPathKey);
      if (isExistingDir(resolved)) return resolved;
    }

    const globalInstallPath = state?.settings?.mods?.installPath;
    if (typeof globalInstallPath === 'string' && globalInstallPath.trim()) {
      for (const candidateId of candidates) {
        const resolved = expandVortexPathTags(globalInstallPath, candidateId);
        if (isExistingDir(resolved)) return resolved;
      }
    }
  }

  // 2. Fallback standard Vortex paths across drives
  const safeAliases = candidates
    .map((c) => c.replace(/[^a-z0-9_-]/gi, ''))
    .filter(Boolean);
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const userData = getVortexUserDataDir();
  const drives = ['C:', 'D:', 'E:', 'F:', 'G:', 'H:'];
  const diskCandidates = [];
  for (const key of safeAliases) {
    diskCandidates.push(path.join(userData, key, 'mods'));
    diskCandidates.push(path.join(appData, 'Vortex', key, 'mods'));
    diskCandidates.push(path.join(localAppData, 'Vortex', key, 'mods'));
    for (const drive of drives) {
      diskCandidates.push(path.join(drive, 'Vortex Mods', key));
      diskCandidates.push(path.join(drive, 'Vortex Mods', key, 'mods'));
      diskCandidates.push(path.join(drive, 'Games', 'Vortex Mods', key));
      diskCandidates.push(path.join(drive, 'Mods', 'Vortex', key));
    }
  }
  return diskCandidates.find((p) => isExistingDir(p)) || null;
}

function getActiveProfileForGame(state, vortexGameKey) {
  try {
    const profiles = state?.persistent?.profiles || {};
    const activeProfileId = state?.settings?.profiles?.activeProfileId;
    if (activeProfileId && profiles[activeProfileId]) {
      const active = profiles[activeProfileId];
      if (String(active.gameId || '').toLowerCase() === String(vortexGameKey || '').toLowerCase()) {
        return active;
      }
    }
    const lastByGame = state?.settings?.profiles?.lastActiveProfile || {};
    const matchedLastKey = findMatchingObjectKey(lastByGame, [String(vortexGameKey || '').toLowerCase()]);
    const lastId = matchedLastKey ? lastByGame[matchedLastKey] : null;
    if (lastId && profiles[lastId]) return profiles[lastId];

    // Fallback: pick first profile belonging to this game
    for (const prof of Object.values(profiles)) {
      if (prof && String(prof.gameId || '').toLowerCase() === String(vortexGameKey || '').toLowerCase()) {
        return prof;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function scanModsFromVortexReduxState(gameId, nexusDomain) {
  const state = getLiveVortexState();
  if (!state) return null;

  const candidates = getGameIdCandidates(gameId, nexusDomain);
  const persistentMods = state?.persistent?.mods || {};
  const matchedKey = findMatchingObjectKey(persistentMods, candidates);
  const rawModsMap = matchedKey ? persistentMods[matchedKey] : null;
  if (!rawModsMap || typeof rawModsMap !== 'object') return null;

  const modEntries = Object.values(rawModsMap).filter(
    (m) => m && typeof m === 'object' && (m.state === 'installed' || m.installationPath),
  );

  const stagingDir = findStagingFolderForGame(matchedKey, nexusDomain);
  const profile = getActiveProfileForGame(state, matchedKey);
  const modStateMap = profile?.modState || null;
  const isStardew =
    String(matchedKey || '').toLowerCase() === 'stardewvalley' ||
    String(gameId || '').toLowerCase() === 'stardewvalley';

  const seenInstallPaths = new Set();
  const mods = [];

  for (const mod of modEntries) {
    const attrs = mod.attributes && typeof mod.attributes === 'object' ? mod.attributes : {};
    const installFolderName = String(mod.installationPath || mod.id || '').trim();
    if (!installFolderName) continue;
    seenInstallPaths.add(installFolderName.toLowerCase());

    const parsed = parseFolderName(installFolderName);
    const fullDiskPath = stagingDir ? path.join(stagingDir, installFolderName) : null;
    const diskExists = Boolean(fullDiskPath && isExistingDir(fullDiskPath));
    const diskMeta = diskExists ? readModMetadataFiles(fullDiskPath) : {};
    const diskStats = diskExists ? collectFolderStats(fullDiskPath) : { totalSize: 0, plugins: [] };

    let smapiHasManifest;
    if (isStardew && diskExists) {
      const manifests = findSmapiManifestsInDir(fullDiskPath, 2);
      smapiHasManifest = manifests.some((m) => m.valid);
      if (!diskMeta.modInternalId && manifests[0]?.meta?.modInternalId) {
        diskMeta.modInternalId = manifests[0].meta.modInternalId;
      }
      if (!diskMeta.name && manifests[0]?.meta?.name) diskMeta.name = manifests[0].meta.name;
      if (!diskMeta.version && manifests[0]?.meta?.version) diskMeta.version = manifests[0].meta.version;
      if (!diskMeta.nexusModId && manifests[0]?.meta?.nexusModId) {
        diskMeta.nexusModId = manifests[0].meta.nexusModId;
      }
      if (smapiHasManifest) diskMeta.loader = 'smapi';
    }

    const rawName =
      attrs.customFileName ||
      attrs.logicalFileName ||
      attrs.modName ||
      attrs.name ||
      diskMeta.name ||
      parsed.name ||
      installFolderName;
    const cleanName = String(rawName).trim() || installFolderName;

    const rawVersion =
      (attrs.version !== undefined && attrs.version !== null ? String(attrs.version).trim() : '') ||
      diskMeta.version ||
      (!parsed.versionUnknown ? parsed.version : '') ||
      '';

    const rawModId =
      attrs.modId !== undefined && attrs.modId !== null && String(attrs.modId).trim() !== ''
        ? String(attrs.modId).trim()
        : diskMeta.nexusModId || parsed.nexusModId;

    const rawFileId =
      attrs.fileId !== undefined && attrs.fileId !== null && String(attrs.fileId).trim() !== ''
        ? String(attrs.fileId).trim()
        : undefined;

    let downloadedAt;
    if (attrs.installTime) {
      const ts = typeof attrs.installTime === 'number' ? attrs.installTime : Date.parse(String(attrs.installTime));
      if (Number.isFinite(ts) && ts > 0) downloadedAt = Math.round(ts);
    }
    if (!downloadedAt && diskExists) {
      try {
        downloadedAt = Math.round(fs.statSync(fullDiskPath).mtimeMs);
      } catch {
        // Ignore
      }
    }
    if (!downloadedAt && parsed.timestampMs) downloadedAt = parsed.timestampMs;

    const fileSizeBytes = Number(attrs.fileSize) > 0 ? Number(attrs.fileSize) : diskStats.totalSize || 0;
    const enabled = modStateMap
      ? Boolean(modStateMap[mod.id]?.enabled)
      : true;

    mods.push({
      name: cleanName,
      version: rawVersion,
      versionUnknown: !rawVersion,
      nexusModId: rawModId,
      nexusFileId: rawFileId,
      fileName: installFolderName,
      fileSizeBytes,
      downloadedAt,
      enabled,
      plugins: diskStats.plugins,
      origin: 'vortex',
      sourceFolder: stagingDir || undefined,
      loader: diskMeta.loader || (isStardew ? 'smapi' : undefined),
      modInternalId: diskMeta.modInternalId,
      hasManifest: smapiHasManifest,
    });
  }

  // Also include any extra folders on disk inside stagingDir that weren't in Redux yet
  if (stagingDir && isExistingDir(stagingDir)) {
    const diskScan = scanStagingDirectory(stagingDir, matchedKey, nexusDomain, { origin: 'vortex' });
    if (diskScan.ok && Array.isArray(diskScan.mods)) {
      for (const dm of diskScan.mods) {
        const key = String(dm.fileName || '').toLowerCase();
        if (key && !seenInstallPaths.has(key)) {
          seenInstallPaths.add(key);
          mods.push(dm);
        }
      }
    }
  }

  return {
    ok: true,
    stagingPath: stagingDir || `Vortex (${matchedKey})`,
    mods,
    fromVortexState: true,
  };
}

function findDownloadsFolderForGame(gameId, nexusDomain) {
  const candidates = getGameIdCandidates(gameId, nexusDomain);
  const state = getLiveVortexState();
  const vortexApi = getVortexApiHelpers();
  if (state && vortexApi?.selectors?.downloadPathForGame) {
    for (const candidateId of candidates) {
      try {
        const raw = vortexApi.selectors.downloadPathForGame(state, candidateId);
        const p = expandVortexPathTags(raw, candidateId);
        if (p && fs.existsSync(p)) return p;
      } catch {
        // Ignore
      }
    }
  }
  const userData = getVortexUserDataDir();
  const key = String(nexusDomain || gameId || 'general').replace(/[^a-z0-9_-]/gi, '');
  const fallback = path.join(userData, 'downloads', key);
  if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

function discoverExternalFoldersForGame(gameId) {
  const id = String(gameId || '').toLowerCase();
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const results = [];
  const seen = new Set();

  const pushIfValid = (folderPath, label, kind) => {
    if (!folderPath) return;
    const resolved = path.resolve(folderPath);
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    try {
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return;
      seen.add(key);
      const count = fs.readdirSync(resolved).filter((f) => !f.startsWith('vortex.deployment') && f !== '__folder_managed_by_vortex').length;
      results.push({ path: resolved, label, kind, gameId: id, modCount: count });
    } catch {
      // Ignore
    }
  };

  // Check Vortex discovered game install path directly!
  const state = getLiveVortexState();
  const discovered = state?.settings?.gameMode?.discovered?.[id];
  if (discovered?.path) {
    if (id === 'stardewvalley') pushIfValid(path.join(discovered.path, 'Mods'), 'Stardew Valley (Mods)', 'game-folder');
    else if (id === 'skyrimspecialedition' || id === 'skyrimse' || id === 'fallout4') {
      pushIfValid(path.join(discovered.path, 'Data'), `${id} Data`, 'game-folder');
    } else if (id === 'cyberpunk2077') {
      pushIfValid(path.join(discovered.path, 'archive', 'pc', 'mod'), 'Cyberpunk 2077 (archive/pc/mod)', 'game-folder');
      pushIfValid(path.join(discovered.path, 'r6', 'scripts'), 'Cyberpunk 2077 (r6/scripts)', 'game-folder');
    } else {
      pushIfValid(path.join(discovered.path, 'Mods'), `${id} Mods`, 'game-folder');
    }
  }

  if (id === 'minecraft') {
    pushIfValid(path.join(appData, '.minecraft', 'mods'), 'Minecraft (.minecraft/mods)', 'minecraft');
    pushIfValid(path.join(appData, 'PrismLauncher', 'instances'), 'Prism Launcher', 'prism');
    pushIfValid(path.join(appData, 'ModrinthApp', 'profiles'), 'Modrinth App', 'modrinth');
  }
  if (id === 'stardewvalley') {
    for (const drive of ['C:', 'D:', 'E:', 'F:']) {
      pushIfValid(path.join(drive, 'Program Files (x86)', 'Steam', 'steamapps', 'common', 'Stardew Valley', 'Mods'), 'Stardew Valley Steam (Mods)', 'game-folder');
      pushIfValid(path.join(drive, 'SteamLibrary', 'steamapps', 'common', 'Stardew Valley', 'Mods'), 'Stardew Valley SteamLibrary (Mods)', 'game-folder');
      pushIfValid(path.join(drive, 'GOG Games', 'Stardew Valley', 'Mods'), 'Stardew Valley GOG (Mods)', 'game-folder');
    }
  }
  if (id === 'baldursgate3') {
    pushIfValid(path.join(localAppData, 'Larian Studios', "Baldur's Gate 3", 'Mods'), "Baldur's Gate 3 (Mods)", 'game-folder');
  }
  return results;
}

function scanStagingDirectory(stagingPath, gameIdHint, nexusDomainHint, scanOptions = {}) {
  try {
    if (!stagingPath || !fs.existsSync(stagingPath) || !fs.statSync(stagingPath).isDirectory()) {
      return { ok: false, error: `Dossier introuvable : ${stagingPath}` };
    }
    const origin = scanOptions.origin === 'external' ? 'external' : 'vortex';
    const isStardew =
      String(gameIdHint || '').toLowerCase() === 'stardewvalley' ||
      /stardew\s*valley/i.test(stagingPath);
    const entries = fs.readdirSync(stagingPath, { withFileTypes: true });
    const mods = [];
    for (const entry of entries) {
      const lowerEntry = entry.name.toLowerCase();
      const isStardewDotDisabled =
        isStardew &&
        entry.isDirectory() &&
        entry.name.startsWith('.') &&
        entry.name.length > 1 &&
        !/^\.(git|vs|vscode|idea|vortexlink|_)/i.test(entry.name);
      if (
        (!isStardewDotDisabled && entry.name.startsWith('.')) ||
        entry.name === '__folder_managed_by_vortex' ||
        entry.name === '_vortexlink_bisect_disabled' ||
        lowerEntry.startsWith('vortex.deployment') ||
        lowerEntry === 'resource.cfg'
      ) {
        continue;
      }

      if (entry.isDirectory()) {
        const full = path.join(stagingPath, entry.name);
        const displayFolderName = isStardewDotDisabled ? entry.name.slice(1) : entry.name;
        const parsed = parseFolderName(displayFolderName);
        const meta = readModMetadataFiles(full);
        const { totalSize, plugins } = collectFolderStats(full);
        let smapiHasManifest;
        if (isStardew) {
          const manifests = findSmapiManifestsInDir(full, 2);
          smapiHasManifest = manifests.some((m) => m.valid);
          if (!meta.modInternalId && manifests[0]?.meta?.modInternalId) meta.modInternalId = manifests[0].meta.modInternalId;
          if (!meta.name && manifests[0]?.meta?.name) meta.name = manifests[0].meta.name;
          if (!meta.version && manifests[0]?.meta?.version) meta.version = manifests[0].meta.version;
          if (!meta.nexusModId && manifests[0]?.meta?.nexusModId) meta.nexusModId = manifests[0].meta.nexusModId;
          if (smapiHasManifest) meta.loader = 'smapi';
        }
        const resolvedVersion = meta.version || (!parsed.versionUnknown ? parsed.version : '') || '';
        let mtimeMs;
        try {
          mtimeMs = Math.round(fs.statSync(full).mtimeMs);
        } catch {
          mtimeMs = undefined;
        }
        mods.push({
          name: meta.name || parsed.name || displayFolderName,
          version: resolvedVersion,
          versionUnknown: !resolvedVersion,
          nexusModId: meta.nexusModId || parsed.nexusModId,
          fileName: entry.name,
          fileSizeBytes: totalSize,
          downloadedAt: mtimeMs || parsed.timestampMs,
          enabled: !isStardewDotDisabled && !lowerEntry.endsWith('.disabled'),
          plugins,
          origin,
          sourceFolder: stagingPath,
          loader: meta.loader || (isStardew ? 'smapi' : undefined),
          modInternalId: meta.modInternalId,
          hasManifest: smapiHasManifest,
        });
      } else if (entry.isFile()) {
        const isDisabled = /\.disabled$/i.test(entry.name);
        const activeBase = isDisabled ? entry.name.replace(/\.disabled$/i, '') : entry.name;
        if (VANILLA_MASTER_FILES.has(activeBase.toLowerCase())) continue;
        if (!/\.(pak|esp|esm|esl|zip|7z|rar|jar|package|ts4script|tmod|archive|reds|lua|dll|asi|ba2|bundle|dcx)$/i.test(activeBase)) {
          continue;
        }
        const full = path.join(stagingPath, entry.name);
        const parsed = parseFolderName(activeBase);
        const jarMeta = /\.jar$/i.test(activeBase) ? readJarModManifest(full) : null;
        let size = 0;
        let mtimeMs;
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtimeMs = Math.round(st.mtimeMs);
        } catch {
          // Ignore
        }
        const resolvedVersion = jarMeta?.version || (!parsed.versionUnknown ? parsed.version : '') || '';
        mods.push({
          name: jarMeta?.name || parsed.name || activeBase,
          version: resolvedVersion,
          versionUnknown: !resolvedVersion,
          nexusModId: parsed.nexusModId,
          fileName: entry.name,
          fileSizeBytes: size,
          downloadedAt: mtimeMs,
          enabled: !isDisabled,
          plugins: [activeBase],
          origin,
          sourceFolder: stagingPath,
          loader: jarMeta?.loader,
          modInternalId: jarMeta?.modInternalId,
          hasManifest: jarMeta ? jarMeta.hasManifest : undefined,
        });
      }
    }
    return { ok: true, stagingPath, mods };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ── Verified Mod Deletion on Disk (Recycle Bin + Fallback) ───────────────────
function clearReadOnlyRecursive(targetPath) {
  try {
    if (!fs.existsSync(targetPath)) return;
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      try { fs.chmodSync(targetPath, 0o777); } catch {}
      for (const n of fs.readdirSync(targetPath)) clearReadOnlyRecursive(path.join(targetPath, n));
    } else {
      try { fs.chmodSync(targetPath, 0o666); } catch {}
    }
  } catch {}
}

function sendToRecycleBinWindows(targetPath) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(false);
      return;
    }
    const script =
      'Add-Type -AssemblyName Microsoft.VisualBasic; ' +
      '$p = $env:VL_TRASH_PATH; ' +
      'if (Test-Path -LiteralPath $p -PathType Container) { ' +
      '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, "OnlyErrorDialogs", "SendToRecycleBin") ' +
      '} elseif (Test-Path -LiteralPath $p) { ' +
      '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin") ' +
      '}';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, VL_TRASH_PATH: targetPath }, timeout: 20000, windowsHide: true },
      (err) => resolve(!err && !fs.existsSync(targetPath)),
    );
  });
}

async function trashOrRemoveModPath(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return { ok: true, usedTrash: false, alreadyMissing: true };
  if (await sendToRecycleBinWindows(resolved)) {
    return { ok: true, usedTrash: true };
  }
  clearReadOnlyRecursive(resolved);
  try {
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    if (!fs.existsSync(resolved)) return { ok: true, usedTrash: false };
  } catch {}
  return {
    ok: false,
    usedTrash: false,
    error: `Impossible de supprimer « ${path.basename(resolved)} » (fermez le jeu puis réessayez).`,
  };
}

function resolveDirectModChild(baseDir, rawEntryName) {
  if (!baseDir || !rawEntryName) return null;
  const resolvedBase = path.resolve(baseDir);
  if (!fs.existsSync(resolvedBase)) return null;
  const baseEntry = path.basename(String(rawEntryName).trim());
  if (!baseEntry || baseEntry === '.' || baseEntry === '..' || VORTEX_INTERNAL_DIRS.has(baseEntry.toLowerCase())) {
    return null;
  }
  const strippedDot = baseEntry.replace(/^\.+/, '');
  const strippedDisabled = baseEntry.replace(/\.disabled$/i, '');
  const candidates = Array.from(
    new Set([baseEntry, `.${strippedDot}`, strippedDot, `${strippedDisabled}.disabled`, strippedDisabled]),
  );
  for (const c of candidates) {
    const resolved = path.resolve(resolvedBase, c);
    if (resolved.startsWith(resolvedBase + path.sep) && fs.existsSync(resolved)) return resolved;
  }
  return null;
}

async function handleDeleteMod(opts) {
  const gameId = String(opts?.gameId || '').trim().toLowerCase();
  const nexusDomain = String(opts?.nexusDomain || gameId).trim().toLowerCase();
  const fileName = String(opts?.fileName || '').trim();
  const sourceFolder = String(opts?.sourceFolder || '').trim();
  const preferredStaging = String(opts?.stagingPath || '').trim();
  const externalFolders = Array.isArray(opts?.externalFolders) ? opts.externalFolders : [];

  if (!fileName) {
    return { ok: false, deletedPaths: [], deployedRemovedCount: 0, usedTrash: false, error: 'Nom de fichier introuvable.' };
  }

  const stagingDir = findStagingFolderForGame(gameId, nexusDomain, preferredStaging);
  const discoveredExt = discoverExternalFoldersForGame(gameId).map((c) => c.path);
  const gameDirs = Array.from(
    new Set([...externalFolders, ...discoveredExt, sourceFolder].filter((p) => p && fs.existsSync(p)).map((p) => path.resolve(p))),
  );

  const targets = [];
  const seen = new Set();
  const addTarget = (p, isDeployed) => {
    if (!p) return;
    const r = path.resolve(p);
    if (seen.has(r.toLowerCase()) || !fs.existsSync(r)) return;
    seen.add(r.toLowerCase());
    targets.push({ path: r, isDeployed });
  };

  const stagingTarget = stagingDir ? resolveDirectModChild(stagingDir, fileName) : null;
  const explicitTarget = sourceFolder ? resolveDirectModChild(sourceFolder, fileName) : null;

  // Fingerprint inner subfolders before deleting staging
  const childFolderNames = new Set();
  const uniqueIds = new Set();
  if (opts?.modInternalId) uniqueIds.add(String(opts.modInternalId).toLowerCase());
  const primary = stagingTarget || explicitTarget;
  if (primary && fs.existsSync(primary) && fs.statSync(primary).isDirectory()) {
    for (const m of findSmapiManifestsInDir(primary, 2)) {
      if (m?.meta?.modInternalId) uniqueIds.add(m.meta.modInternalId.toLowerCase());
    }
    try {
      for (const ch of fs.readdirSync(primary, { withFileTypes: true })) {
        if (ch.isDirectory() && !ch.name.startsWith('.') && !GENERIC_SUBFOLDER_NAMES.has(ch.name.toLowerCase())) {
          childFolderNames.add(ch.name.toLowerCase());
        }
      }
    } catch {}
  }

  addTarget(explicitTarget, false);
  addTarget(stagingTarget, false);

  let deployedRemovedCount = 0;
  for (const gd of gameDirs) {
    // Clean vortex.deployment.json entries
    const manifestPath = path.join(gd, 'vortex.deployment.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (Array.isArray(parsed?.files)) {
          const fnLower = path.basename(fileName).toLowerCase();
          const kept = [];
          let changed = false;
          for (const entry of parsed.files) {
            if (String(entry?.source || '').toLowerCase() === fnLower && entry?.relPath) {
              changed = true;
              const full = path.resolve(gd, entry.relPath);
              if (full.startsWith(gd + path.sep) && fs.existsSync(full)) {
                try {
                  fs.chmodSync(full, 0o666);
                  fs.unlinkSync(full);
                  deployedRemovedCount += 1;
                } catch {}
              }
            } else {
              kept.push(entry);
            }
          }
          if (changed) {
            parsed.files = kept;
            fs.writeFileSync(manifestPath, JSON.stringify(parsed, null, 2), 'utf8');
          }
        }
      } catch {}
    }

    const direct = resolveDirectModChild(gd, fileName);
    if (direct) addTarget(direct, true);

    if (childFolderNames.size > 0 || uniqueIds.size > 0) {
      try {
        for (const entry of fs.readdirSync(gd, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const clean = entry.name.replace(/^\.+/, '').replace(/\.disabled$/i, '').toLowerCase();
          const full = path.join(gd, entry.name);
          if (childFolderNames.has(clean)) {
            addTarget(full, true);
          } else if (uniqueIds.size > 0) {
            const ms = findSmapiManifestsInDir(full, 1);
            if (ms.some((m) => m?.meta?.modInternalId && uniqueIds.has(m.meta.modInternalId.toLowerCase()))) {
              addTarget(full, true);
            }
          }
        }
      } catch {}
    }
  }

  const deletedPaths = [];
  let usedTrash = false;
  const errors = [];
  for (const item of targets) {
    const res = await trashOrRemoveModPath(item.path);
    if (res.ok && !res.alreadyMissing) {
      deletedPaths.push(item.path);
      if (item.isDeployed) deployedRemovedCount += 1;
      if (res.usedTrash) usedTrash = true;
    } else if (!res.ok) {
      errors.push(res.error);
    }
  }

  if (errors.length > 0 && deletedPaths.length === 0) {
    return { ok: false, deletedPaths, deployedRemovedCount, usedTrash, error: errors.join(' · ') };
  }
  return {
    ok: true,
    alreadyGone: deletedPaths.length === 0 && deployedRemovedCount === 0,
    deletedPaths,
    deployedRemovedCount,
    usedTrash,
  };
}

// ── Extension Auto-Update Engine (Wispbyte Sync) ─────────────────────────────
function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function httpGetBuffer(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Trop de redirections'));
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const nextUrl = new URL(res.headers.location, url).toString();
        res.resume();
        resolve(httpGetBuffer(nextUrl, redirects + 1));
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ buffer: Buffer.concat(chunks), headers: res.headers }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Délai dépassé'));
    });
  });
}

function extractZipBufferSafely(zipBuf, destDir) {
  const resolvedDest = path.resolve(destDir);
  let eocd = -1;
  const minPos = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Archive ZIP invalide.');
  const totalEntries = zipBuf.readUInt16LE(eocd + 10);
  const cdOffset = zipBuf.readUInt32LE(eocd + 16);
  let pos = cdOffset;
  let extractedCount = 0;

  for (let i = 0; i < totalEntries && pos + 46 <= zipBuf.length; i++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOff = zipBuf.readUInt32LE(pos + 42);
    const entryName = zipBuf.toString('utf8', pos + 46, pos + 46 + nameLen).replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!entryName || entryName.startsWith('/') || entryName.includes('..')) continue;
    const targetPath = path.resolve(resolvedDest, entryName);
    if (!targetPath.startsWith(resolvedDest + path.sep)) continue;

    if (entryName.endsWith('/')) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (localHeaderOff + 30 > zipBuf.length) continue;
    const lNameLen = zipBuf.readUInt16LE(localHeaderOff + 26);
    const lExtraLen = zipBuf.readUInt16LE(localHeaderOff + 28);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const comp = zipBuf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = zlib.inflateRawSync(comp);
    else continue;

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, data);
    extractedCount += 1;
  }
  return extractedCount;
}

function getVortexLang() {
  try {
    const state = getLiveVortexState();
    const raw = String(
      state?.settings?.interface?.language ||
        vortexContextRef?.api?.locale?.() ||
        Intl.DateTimeFormat().resolvedOptions().locale ||
        'en',
    ).toLowerCase();
    return raw.startsWith('fr') ? 'fr' : 'en';
  } catch {
    return 'en';
  }
}

const EXT_I18N = {
  en: {
    subtitle: 'Co-op Mod Sync',
    loading: 'Loading VortexLink inside Vortex...',
    retryBtn: 'Retry',
    reloadBtn: 'Reload',
    popoutBtn: 'Open in browser',
    checkUpdateBtn: 'Updates',
    checkingBtn: 'Checking...',
    checkingMsg: 'Checking for updates...',
    upToDateMsg: (v) => `Up to date (v${v})`,
    updateFoundInstalling: (v) => `Installing v${v}...`,
    updateInstalledRestart: (v) => `Updated to v${v} — restart Vortex to apply.`,
    updateUnavailable: 'Update service unavailable.',
    updateFailed: (e) => `Update failed: ${e}`,
    openError: (e) => `Unable to open VortexLink: ${e}`,
    notifUpdatedTitle: 'VortexLink Updated',
    notifUpdatedMsg: 'Restart Vortex to load the latest version of VortexLink.',
    notifAvailTitle: (v) => `VortexLink v${v} Available`,
    notifAvailMsg: 'A new version of VortexLink is ready to install.',
    notifInstallBtn: 'Update',
    corruptArchive: 'Downloaded archive could not be verified (checksum mismatch).',
    noFilesExtracted: 'Update archive did not contain any files.',
  },
  fr: {
    subtitle: 'Synchro Mods Co-op',
    loading: 'Chargement de VortexLink dans Vortex...',
    retryBtn: 'Réessayer',
    reloadBtn: 'Recharger',
    popoutBtn: 'Ouvrir dans le navigateur',
    checkUpdateBtn: 'Mises à jour',
    checkingBtn: 'Vérification...',
    checkingMsg: 'Recherche de mises à jour...',
    upToDateMsg: (v) => `À jour (v${v})`,
    updateFoundInstalling: (v) => `Installation v${v}...`,
    updateInstalledRestart: (v) => `Mis à jour en v${v} — redémarrez Vortex.`,
    updateUnavailable: 'Service de mise à jour indisponible.',
    updateFailed: (e) => `Échec mise à jour : ${e}`,
    openError: (e) => `Impossible d’ouvrir VortexLink : ${e}`,
    notifUpdatedTitle: 'VortexLink mis à jour',
    notifUpdatedMsg: 'Redémarrez Vortex pour charger la nouvelle version de VortexLink.',
    notifAvailTitle: (v) => `VortexLink v${v} disponible`,
    notifAvailMsg: 'Une nouvelle version de VortexLink est prête à être installée.',
    notifInstallBtn: 'Mettre à jour',
    corruptArchive: 'L’archive téléchargée n’a pas pu être vérifiée (empreinte invalide).',
    noFilesExtracted: 'L’archive de mise à jour ne contient aucun fichier.',
  },
};

function getExtStrings() {
  return EXT_I18N[getVortexLang()] || EXT_I18N.en;
}

async function checkExtensionUpdate(serverUrl) {
  const base = String(serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  const s = getExtStrings();
  try {
    const { buffer } = await httpGetBuffer(`${base}/api/updates/extension/latest`);
    const parsed = JSON.parse(buffer.toString('utf8'));
    const latest = parsed?.latest || null;
    const updateAvailable = Boolean(latest?.version && compareSemver(latest.version, APP_VERSION) > 0);
    return { ok: true, currentVersion: APP_VERSION, latest, updateAvailable };
  } catch {
    return {
      ok: false,
      currentVersion: APP_VERSION,
      latest: null,
      updateAvailable: false,
      error: s.updateUnavailable,
    };
  }
}

async function downloadAndInstallExtensionUpdate(opts) {
  const base = String(opts?.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  const expectedSha = String(opts?.expectedSha256 || '').trim().toLowerCase();
  const s = getExtStrings();
  try {
    const { buffer, headers } = await httpGetBuffer(`${base}/api/updates/extension/download`);
    const actualSha = crypto.createHash('sha256').update(buffer).digest('hex');
    const checkSha = expectedSha || String(headers['x-checksum-sha256'] || '').trim().toLowerCase();
    if (checkSha && actualSha !== checkSha) {
      return { ok: false, error: s.corruptArchive };
    }
    const extracted = extractZipBufferSafely(buffer, __dirname);
    if (extracted === 0) {
      return { ok: false, error: s.noFilesExtracted };
    }
    try {
      vortexContextRef?.api?.sendNotification?.({
        type: 'success',
        title: s.notifUpdatedTitle,
        message: s.notifUpdatedMsg,
      });
    } catch {}
    return { ok: true, relaunching: false, extensionUpdated: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ── Game Launch Test & Crash Log Analysis ────────────────────────────────────
const KNOWN_GAME_EXES = {
  skyrimse: [
    ['Skyrim Special Edition', 'skse64_loader.exe'],
    ['Skyrim Special Edition', 'SkyrimSE.exe'],
  ],
  skyrimspecialedition: [
    ['Skyrim Special Edition', 'skse64_loader.exe'],
    ['Skyrim Special Edition', 'SkyrimSE.exe'],
  ],
  baldursgate3: [
    ['Baldurs Gate 3', 'bin', 'bg3_dx11.exe'],
    ['Baldurs Gate 3', 'bin', 'bg3.exe'],
  ],
  stardewvalley: [
    ['Stardew Valley', 'StardewModdingAPI.exe'],
    ['Stardew Valley', 'Stardew Valley.exe'],
  ],
  fallout4: [
    ['Fallout 4', 'f4se_loader.exe'],
    ['Fallout 4', 'Fallout4.exe'],
  ],
  cyberpunk2077: [['Cyberpunk 2077', 'bin', 'x64', 'Cyberpunk2077.exe']],
  starfield: [
    ['Starfield', 'sfse_loader.exe'],
    ['Starfield', 'Starfield.exe'],
  ],
  lethalcompany: [['Lethal Company', 'Lethal Company.exe']],
  valheim: [['Valheim', 'valheim.exe']],
  minecraft: [['Minecraft Launcher', 'Minecraft.exe']],
  palworld: [['Palworld', 'Palworld.exe']],
  sims4: [['The Sims 4', 'Game', 'Bin', 'TS4_x64.exe']],
  hogwartslegacy: [['Hogwarts Legacy', 'HogwartsLegacy.exe']],
  eldenring: [['ELDEN RING', 'Game', 'eldenring.exe']],
  monsterhunterworld: [['Monster Hunter World', 'MonsterHunterWorld.exe']],
  subnautica: [['Subnautica', 'Subnautica.exe']],
  terraria: [['Terraria', 'Terraria.exe']],
  witcher3: [['The Witcher 3', 'bin', 'x64_dx12', 'witcher3.exe']],
  newvegas: [['Fallout New Vegas', 'nvse_loader.exe'], ['Fallout New Vegas', 'FalloutNV.exe']],
  falloutnv: [['Fallout New Vegas', 'nvse_loader.exe'], ['Fallout New Vegas', 'FalloutNV.exe']],
};

function readSteamLibraryCommonDirs() {
  const dirs = new Set();
  const vdfCandidates = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf',
    'C:\\Program Files\\Steam\\steamapps\\libraryfolders.vdf',
    'D:\\Steam\\steamapps\\libraryfolders.vdf',
  ];
  for (const vdf of vdfCandidates) {
    if (!fs.existsSync(vdf)) continue;
    try {
      const content = fs.readFileSync(vdf, 'utf8');
      const matches = content.matchAll(/"path"\s+"([^"]+)"/gi);
      for (const m of matches) {
        const libPath = m[1].replace(/\\\\/g, '\\');
        const commonDir = path.join(libPath, 'steamapps', 'common');
        if (fs.existsSync(commonDir)) dirs.add(commonDir);
      }
    } catch {}
  }
  return Array.from(dirs);
}

function handleDetectGameExe(gameId, gameName) {
  const key = String(gameId || '').toLowerCase();
  const candidates = getGameIdCandidates(key, key);
  const found = [];
  const pushIfFile = (p) => {
    if (!p) return;
    try {
      const resolved = path.resolve(p);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        if (!found.some((x) => x.toLowerCase() === resolved.toLowerCase())) {
          found.push(resolved);
        }
      }
    } catch {}
  };

  // 1. Check Vortex's live discovered game path first (supports custom drives & script extenders!)
  const state = getLiveVortexState();
  const discovered = state?.settings?.gameMode?.discovered || {};
  const matchedDiscKey = findMatchingObjectKey(discovered, candidates);
  const discInfo = matchedDiscKey ? discovered[matchedDiscKey] : null;
  if (discInfo?.path && isExistingDir(discInfo.path)) {
    const gameDir = discInfo.path;
    const patterns = KNOWN_GAME_EXES[key] || KNOWN_GAME_EXES[matchedDiscKey?.toLowerCase()] || [];
    for (const relParts of patterns) {
      if (relParts.length >= 2) {
        pushIfFile(path.join(gameDir, ...relParts.slice(1)));
      }
    }
    if (discInfo.executable) {
      pushIfFile(path.isAbsolute(discInfo.executable) ? discInfo.executable : path.join(gameDir, discInfo.executable));
    }
    // Check tools configured in Vortex (e.g., SKSE, F4SE, SMAPI, REDmod)
    if (discInfo.tools && typeof discInfo.tools === 'object') {
      for (const tool of Object.values(discInfo.tools)) {
        if (tool?.path && /\.(exe|bat)$/i.test(String(tool.path))) {
          pushIfFile(path.isAbsolute(tool.path) ? tool.path : path.join(gameDir, tool.path));
        }
      }
    }
    if (found.length === 0) {
      try {
        const exes = fs
          .readdirSync(gameDir)
          .filter((f) => f.toLowerCase().endsWith('.exe') && !/unins|crash|redist|report|setup/i.test(f));
        for (const e of exes.slice(0, 3)) pushIfFile(path.join(gameDir, e));
      } catch {}
    }
  }

  // 2. Scan Steam/GOG/Epic/EA/Xbox library folders
  const roots = Array.from(
    new Set([
      ...readSteamLibraryCommonDirs(),
      'C:\\Program Files (x86)\\Steam\\steamapps\\common',
      'C:\\Program Files\\Steam\\steamapps\\common',
      'D:\\SteamLibrary\\steamapps\\common',
      'E:\\SteamLibrary\\steamapps\\common',
      'F:\\SteamLibrary\\steamapps\\common',
      'G:\\SteamLibrary\\steamapps\\common',
      'D:\\Steam\\steamapps\\common',
      'C:\\GOG Games',
      'D:\\GOG Games',
      'C:\\Program Files\\Epic Games',
      'D:\\Epic Games',
      'C:\\Program Files\\EA Games',
      'C:\\XboxGames',
      'D:\\XboxGames',
    ]),
  );

  const patterns = KNOWN_GAME_EXES[key] || [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const relParts of patterns) {
      pushIfFile(path.join(root, ...relParts));
    }
    if (found.length === 0 && (gameName || key)) {
      const cleanFolder = String(gameName || key).replace(/[:*?"<>|]/g, '').trim();
      const guessDir = path.join(root, cleanFolder);
      if (isExistingDir(guessDir)) {
        try {
          const exes = fs
            .readdirSync(guessDir)
            .filter((f) => f.toLowerCase().endsWith('.exe') && !/unins|crash|redist|report/i.test(f));
          if (exes.length > 0) pushIfFile(path.join(guessDir, exes[0]));
        } catch {}
      }
    }
  }

  return {
    ok: found.length > 0,
    exePath: found[0],
    candidates: found,
  };
}

async function handlePickGameExe() {
  try {
    if (vortexContextRef?.api?.selectFile) {
      const picked = await vortexContextRef.api.selectFile({
        title: 'Sélectionner l’exécutable du jeu (.exe, SKSE, SMAPI, etc.)',
        filters: [{ name: 'Exécutables Windows', extensions: ['exe', 'bat'] }],
      });
      if (typeof picked === 'string' && picked.trim() && fs.existsSync(picked.trim())) {
        return picked.trim();
      }
    }
  } catch {}
  return null;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function killProcessTree(pid, exeName) {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 1800);
    if (!pid && !exeName) return resolve();
    if (process.platform === 'win32') {
      const killByName = () => {
        if (exeName) {
          execFile('taskkill', ['/IM', exeName, '/T', '/F'], { windowsHide: true }, () => done());
        } else {
          done();
        }
      };
      if (pid) {
        execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => killByName());
      } else {
        killByName();
      }
    } else {
      try {
        if (pid) process.kill(pid, 'SIGTERM');
      } catch {}
      setTimeout(resolve, 600);
    }
  });
}

function resolveGameRootFromExe(exePath) {
  const exeDir = path.dirname(String(exePath || ''));
  if (!exeDir) return '';
  const norm = exeDir.replace(/\\/g, '/').toLowerCase();
  if (/\/bin\/x64(_dx\d+)?$/i.test(norm) || /\/game\/bin$/i.test(norm)) {
    return path.resolve(exeDir, '..', '..');
  }
  if (/\/(bin|game|x64|win64)$/i.test(norm)) {
    return path.resolve(exeDir, '..');
  }
  return exeDir;
}

function decodeWindowsExitCode(code) {
  if (typeof code !== 'number' || code === 0) return null;
  const unsigned = code >>> 0;
  const hex = `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
  const table = {
    '0xC0000005':
      "Violation d'accès mémoire (DLL, plugin RED4ext/CET/SKSE ou mod natif incompatible avec cette version du jeu)",
    '0xC0000135': 'DLL système ou dépendance manquante (Visual C++ Redistributable ou prérequis absent)',
    '0xC000007B': 'Incompatibilité DLL 32/64 bits ou bibliothèque corrompue',
    '0xC0000409': 'Débordement de pile (plugin natif ou script extender corrompu)',
    '0xC000001D': 'Instruction processeur illégale (plugin compilé pour une autre architecture)',
    '0xE0434352': 'Exception .NET non gérée dans un mod ou lanceur',
    '0x80000003': 'Point d’arrêt critique (assertion interne du moteur du jeu ou d’un mod)',
  };
  return {
    hex,
    explanation: table[hex] || `Fermeture anormale Windows (${hex})`,
  };
}

function collectRecentLogFiles(dir, startedAtMs, maxDepth = 1, depth = 0, out = []) {
  if (!dir || depth > maxDepth || !fs.existsSync(dir)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }

  const subdirs = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      const stat = fs.statSync(full);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !entry.name.startsWith('.') && entry.name !== '_vortexlink_bisect_quarantine') {
          subdirs.push({ full, mtimeMs: stat.mtimeMs });
        }
      } else if (entry.isFile()) {
        if (!/\.(log|txt)$/i.test(entry.name)) continue;
        if (stat.mtimeMs < startedAtMs - 20000) continue;
        out.push({ full, name: entry.name, mtimeMs: stat.mtimeMs });
      }
    } catch {}
  }

  subdirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const sub of subdirs.slice(0, 4)) {
    collectRecentLogFiles(sub.full, startedAtMs, maxDepth, depth + 1, out);
  }
  return out;
}

function scanRecentCrashLogs(exePath, gameId, startedAtMs, modNames) {
  const docs = getVortexDocumentsDir();
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const exeDir = path.dirname(exePath);
  const gameRoot = resolveGameRootFromExe(exePath);

  const dirSpecs = [
    { dir: exeDir, depth: 0, filterName: /(crash|error|skse|f4se|smapi|logoutput|latest)/i },
    { dir: path.join(exeDir, 'BepInEx'), depth: 0, filterName: /log/i },
    { dir: path.join(exeDir, 'plugins', 'cyber_engine_tweaks'), depth: 1, filterName: /\.(log|txt)$/i },
    { dir: path.join(gameRoot, 'red4ext', 'logs'), depth: 1, filterName: /\.(log|txt)$/i },
    { dir: path.join(gameRoot, 'r6', 'logs'), depth: 1, filterName: /\.(log|txt)$/i },
    { dir: path.join(localAppData, 'REDEngine', 'ReportQueue'), depth: 2, filterName: /(stacktrace|report|crash|error)/i },
    { dir: path.join(docs, 'My Games', 'Skyrim Special Edition', 'SKSE'), depth: 1, filterName: /\.(log|txt)$/i },
    { dir: path.join(docs, 'My Games', 'Fallout4', 'F4SE'), depth: 1, filterName: /\.(log|txt)$/i },
    { dir: path.join(appData, 'StardewValley', 'ErrorLogs'), depth: 0, filterName: /\.(log|txt)$/i },
    { dir: path.join(localAppData, 'Larian Studios', "Baldur's Gate 3"), depth: 1, filterName: /(crash|gold|error|log)/i },
    { dir: path.join(appData, 'Vortex', gameId || ''), depth: 0, filterName: /log/i },
  ];

  const snippets = [];
  const suspects = new Set();
  const safeMods = Array.isArray(modNames) ? modNames.filter((n) => n && n.length >= 4) : [];
  const seenFiles = new Set();

  for (const spec of dirSpecs) {
    const files = collectRecentLogFiles(spec.dir, startedAtMs, spec.depth);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const file of files.slice(0, 6)) {
      if (seenFiles.has(file.full)) continue;
      if (spec.filterName && !spec.filterName.test(file.name)) continue;
      seenFiles.add(file.full);

      try {
        const content = fs.readFileSync(file.full, 'utf8').slice(-24000);
        const lines = content.split(/\r?\n/);
        const interesting = lines
          .filter(
            (l) =>
              /(error|exception|crash|failed|missing|fatal|unhandled|corrupt|incompatible|violation|could not load)/i.test(
                l,
              ) && !/\[info\]|ignoring mod which does not contain init\.lua/i.test(l),
          )
          .slice(-6);
        if (interesting.length > 0) {
          snippets.push(`[${file.name}] ${interesting.join(' | ').slice(0, 480)}`);
        }

        for (const line of interesting) {
          const fileMatches = line.match(/[A-Za-z0-9_.-]+\.(?:dll|asi|reds|archive|esp|esm|esl|lua|pak)/gi);
          if (fileMatches) {
            for (const match of fileMatches) {
              const cleaned = match.trim();
              if (
                cleaned.length >= 5 &&
                !/^(init\.lua|kernel32|ntdll|ucrtbase|vcruntime|msvcp|d3d12|dxgi|user32|cyberpunk2077|skyrimse|fallout4)/i.test(
                  cleaned,
                )
              ) {
                suspects.add(cleaned);
              }
            }
          }
        }

        const lowerContent = content.toLowerCase();
        for (const modName of safeMods) {
          if (lowerContent.includes(modName.toLowerCase())) {
            suspects.add(modName);
          }
        }
      } catch {}
    }
  }

  return {
    suspectMods: Array.from(suspects).slice(0, 12),
    crashLogSnippets: snippets.slice(0, 8),
  };
}

async function handleRunGameLaunchTest(opts) {
  const exePath = String(opts?.exePath || '').trim();
  const durationSec = Math.max(8, Math.min(120, Number(opts?.durationSec) || 25));
  const keepOpen = Boolean(opts?.keepOpen);
  const gameId = String(opts?.gameId || '');
  const modNames = Array.isArray(opts?.modNames) ? opts.modNames : [];

  if (!exePath || !fs.existsSync(exePath)) {
    return {
      ok: false,
      status: 'spawn-error',
      elapsedSec: 0,
      keptOpen: false,
      suspectMods: [],
      crashLogSnippets: [],
      error: `Exécutable introuvable : ${exePath}`,
    };
  }

  const startedAt = Date.now();

  return await new Promise((resolve) => {
    let settled = false;
    let stderrBuf = '';
    let child;
    try {
      child = spawn(exePath, [], {
        cwd: path.dirname(exePath),
        detached: false,
        windowsHide: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      activeTestProcess = child;
    } catch (err) {
      resolve({
        ok: false,
        status: 'spawn-error',
        elapsedSec: 0,
        keptOpen: false,
        suspectMods: [],
        crashLogSnippets: [],
        error: `Impossible de lancer l'exécutable : ${err.message}`,
      });
      return;
    }

    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderrBuf = (stderrBuf + chunk.toString()).slice(-1500);
      });
    }

    let manualStop = false;
    activeTestProcess = Object.assign(child, {
      markManualStop: () => {
        manualStop = true;
      },
    });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(survivalTimer);
      if (!payload.keptOpen && activeTestProcess === child) {
        activeTestProcess = null;
      }
      resolve(payload);
    };

    child.on('error', (err) => {
      finish({
        ok: false,
        status: 'spawn-error',
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        keptOpen: false,
        suspectMods: [],
        crashLogSnippets: [],
        error: `Erreur au lancement : ${err.message}`,
      });
    });

    child.on('exit', async (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(survivalTimer);
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      await sleepMs(1000);
      if (activeTestProcess === child) {
        activeTestProcess = null;
      }

      if (manualStop) {
        resolve({
          ok: true,
          status: 'stopped',
          pid: child.pid,
          exitCode: 0,
          elapsedSec,
          keptOpen: false,
          suspectMods: [],
          crashLogSnippets: [],
        });
        return;
      }

      const logs = scanRecentCrashLogs(exePath, gameId, startedAt, modNames);
      if (stderrBuf.trim() && !/ChromaSDKPlugin/i.test(stderrBuf)) {
        logs.crashLogSnippets.unshift(`[stderr] ${stderrBuf.trim().slice(0, 320)}`);
      }
      const decoded = decodeWindowsExitCode(code);
      const crashed = code !== 0 || elapsedSec < Math.min(8, durationSec);
      resolve({
        ok: !crashed,
        status: crashed ? 'crashed' : 'stopped',
        pid: child.pid,
        exitCode: code,
        exitCodeHex: decoded?.hex,
        exitCodeExplanation: decoded?.explanation,
        elapsedSec,
        keptOpen: false,
        suspectMods: logs.suspectMods,
        crashLogSnippets: logs.crashLogSnippets,
        error: crashed
          ? `Le jeu s'est fermé prématurément après ${elapsedSec}s (${decoded ? `${decoded.hex} — ${decoded.explanation}` : `code ${code ?? 'inconnu'}`}).`
          : undefined,
      });
    });

    const survivalTimer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const logs = scanRecentCrashLogs(exePath, gameId, startedAt, modNames);
      if (!keepOpen) {
        await killProcessTree(child.pid, path.basename(exePath));
      }
      if (!keepOpen && activeTestProcess === child) {
        activeTestProcess = null;
      }
      resolve({
        ok: true,
        status: 'survived',
        pid: child.pid,
        exitCode: 0,
        elapsedSec,
        keptOpen: keepOpen,
        suspectMods: logs.suspectMods,
        crashLogSnippets: logs.crashLogSnippets,
      });
    }, durationSec * 1000);
  });
}

async function handleStopGameProcess(pid) {
  if (activeTestProcess && typeof activeTestProcess.markManualStop === 'function') {
    activeTestProcess.markManualStop();
  }
  const targetPid = pid || activeTestProcess?.pid;
  await killProcessTree(targetPid);
  activeTestProcess = null;
  return { ok: true };
}

// ── Real Vortex Deployment Quarantine for 50/50 Mod Bisection ────────────────
const QUARANTINE_DIR_NAME = '_vortexlink_bisect_quarantine';
const QUARANTINE_JOURNAL_NAME = 'vortexlink_quarantine_manifest.json';

function findVortexDeploymentManifests(gameRoot, gameId) {
  const results = [];
  const visited = new Set();
  const skipDirs = new Set([
    QUARANTINE_DIR_NAME,
    '_vortexlink_bisect_disabled',
    'node_modules',
    '.git',
    'saves',
    'screenshots',
    'cache',
  ]);

  const walk = (dir, depth) => {
    if (!dir || depth > 4 || visited.has(dir) || !fs.existsSync(dir)) return;
    visited.add(dir);

    const manifestPath = path.join(dir, 'vortex.deployment.json');
    if (fs.existsSync(manifestPath)) {
      results.push({ manifestPath, baseDir: dir });
    }

    if (depth === 4) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (lower.startsWith('.') || skipDirs.has(lower)) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };

  if (gameRoot) walk(gameRoot, 0);

  const docs = getVortexDocumentsDir();
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const extraDirs = [
    path.join(localAppData, 'Larian Studios', "Baldur's Gate 3", 'Mods'),
    path.join(docs, 'Electronic Arts', 'The Sims 4', 'Mods'),
    path.join(docs, 'My Games', gameId || ''),
  ];
  for (const extra of extraDirs) {
    walk(extra, 0);
  }

  return results;
}

function buildDeployedModFileMap(gameRoot, gameId) {
  const manifests = findVortexDeploymentManifests(gameRoot, gameId);
  const byMod = new Map();
  let totalFiles = 0;

  for (const { manifestPath, baseDir } of manifests) {
    try {
      const raw = fs.readFileSync(manifestPath, 'utf8');
      const parsed = JSON.parse(raw);
      const files = Array.isArray(parsed?.files) ? parsed.files : [];
      for (const entry of files) {
        const source = typeof entry?.source === 'string' ? entry.source.trim() : '';
        const relPath = typeof entry?.relPath === 'string' ? entry.relPath.trim() : '';
        if (!source || !relPath) continue;
        const absPath = path.resolve(baseDir, relPath);
        if (!byMod.has(source)) byMod.set(source, []);
        byMod.get(source).push(absPath);
        totalFiles += 1;
      }
    } catch {}
  }

  return { manifestCount: manifests.length, totalFiles, byMod };
}

function getQuarantineDir(gameRoot, stagingPath) {
  const anchor = gameRoot && fs.existsSync(gameRoot) ? gameRoot : stagingPath;
  return path.join(anchor, QUARANTINE_DIR_NAME);
}

function loadQuarantineJournal(quarantineDir) {
  const journalPath = path.join(quarantineDir, QUARANTINE_JOURNAL_NAME);
  try {
    if (!fs.existsSync(journalPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    return Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function saveQuarantineJournal(quarantineDir, entries) {
  if (!fs.existsSync(quarantineDir)) {
    fs.mkdirSync(quarantineDir, { recursive: true });
  }
  const journalPath = path.join(quarantineDir, QUARANTINE_JOURNAL_NAME);
  fs.writeFileSync(journalPath, JSON.stringify({ updatedAt: Date.now(), entries }, null, 2), 'utf8');
}

async function safeMoveFileAsync(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const maxAttempts = 12;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(src, dst);
      return;
    } catch (err) {
      if (err && err.code === 'EXDEV') {
        fs.copyFileSync(src, dst);
        fs.unlinkSync(src);
        return;
      }
      const isLockErr = err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES');
      if (isLockErr && attempt < maxAttempts) {
        await sleepMs(350);
        continue;
      }
      throw err;
    }
  }
}

function removeEmptyDirsUpwards(dirPath, stopDir) {
  let current = dirPath;
  const resolvedStop = path.resolve(stopDir);
  while (current && path.resolve(current) !== resolvedStop && path.resolve(current).startsWith(resolvedStop)) {
    try {
      const items = fs.readdirSync(current);
      if (items.length === 0) {
        fs.rmdirSync(current);
        current = path.dirname(current);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

async function restoreQuarantinedEntries(quarantineDir) {
  let restoredCount = 0;
  if (!quarantineDir || !fs.existsSync(quarantineDir)) return 0;

  const entries = loadQuarantineJournal(quarantineDir);
  const remaining = [];

  for (const item of entries) {
    if (item?.quarantinePath && item?.originalPath && fs.existsSync(item.quarantinePath)) {
      try {
        if (!fs.existsSync(item.originalPath)) {
          await safeMoveFileAsync(item.quarantinePath, item.originalPath);
          restoredCount += 1;
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }
  }

  if (remaining.length > 0) {
    saveQuarantineJournal(quarantineDir, remaining);
  } else {
    try {
      const journalPath = path.join(quarantineDir, QUARANTINE_JOURNAL_NAME);
      if (fs.existsSync(journalPath)) fs.unlinkSync(journalPath);
      fs.rmSync(quarantineDir, { recursive: true, force: true });
    } catch {}
  }

  return restoredCount;
}

async function handleBisectPrepare(stagingPath, exePath, gameId) {
  try {
    const gameRoot = resolveGameRootFromExe(exePath);
    if (!gameRoot || !fs.existsSync(gameRoot)) {
      return {
        ok: false,
        mode: 'none',
        gameRoot: '',
        deployedMods: [],
        totalDeployedFiles: 0,
        manifestCount: 0,
        error: "Dossier d'installation du jeu introuvable à partir de l'exécutable choisi.",
      };
    }

    const quarantineDir = getQuarantineDir(gameRoot, stagingPath);
    await restoreQuarantinedEntries(quarantineDir);

    const deployment = buildDeployedModFileMap(gameRoot, gameId);
    const deployedMods = Array.from(deployment.byMod.keys()).sort((a, b) => a.localeCompare(b));
    const CODE_OR_SCRIPT_RE =
      /(\.(?:dll|asi|reds|lua|esp|esm|esl|jar|ts4script)$|[\\/](?:red4ext|r6[\\/](?:scripts|tweaks)|bin[\\/]x64[\\/]plugins|skse[\\/]plugins|f4se[\\/]plugins|bepinex[\\/]plugins)[\\/])/i;
    const modDetails = deployedMods.map((name) => {
      const files = deployment.byMod.get(name) || [];
      return {
        name,
        fileCount: files.length,
        hasCodeOrScript: files.some((p) => CODE_OR_SCRIPT_RE.test(p)),
      };
    });

    if (deployedMods.length > 0) {
      return {
        ok: true,
        mode: 'deployment',
        gameRoot,
        deployedMods,
        modDetails,
        totalDeployedFiles: deployment.totalFiles,
        manifestCount: deployment.manifestCount,
      };
    }

    return {
      ok: false,
      mode: 'none',
      gameRoot,
      deployedMods: [],
      totalDeployedFiles: 0,
      manifestCount: 0,
      error: `Aucun fichier vortex.deployment.json trouvé dans « ${gameRoot} ». Cliquez sur « Deploy Mods » dans Vortex avant de lancer le test 50/50.`,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'none',
      gameRoot: '',
      deployedMods: [],
      totalDeployedFiles: 0,
      manifestCount: 0,
      error: err.message,
    };
  }
}

async function handleBisectSetActiveMods(stagingPath, activeFolderNames, exePath, gameId) {
  const gameRoot = resolveGameRootFromExe(exePath);
  if (!gameRoot || !fs.existsSync(gameRoot)) {
    return {
      ok: false,
      activeCount: 0,
      disabledCount: 0,
      movedFilesCount: 0,
      error: 'Dossier du jeu introuvable pour isoler les mods déployés.',
    };
  }

  const deployment = buildDeployedModFileMap(gameRoot, gameId);
  if (deployment.byMod.size === 0) {
    return {
      ok: false,
      activeCount: 0,
      disabledCount: 0,
      movedFilesCount: 0,
      error:
        'Aucun manifeste de déploiement Vortex (vortex.deployment.json) trouvé dans le dossier du jeu. Déployez vos mods dans Vortex puis réessayez.',
    };
  }

  const quarantineDir = getQuarantineDir(gameRoot, stagingPath);
  const activeSet = new Set(Array.isArray(activeFolderNames) ? activeFolderNames : []);
  const existingJournal = loadQuarantineJournal(quarantineDir);
  const journalByOriginal = new Map(existingJournal.map((e) => [e.originalPath.toLowerCase(), e]));

  let movedFilesCount = 0;

  try {
    for (const [key, item] of Array.from(journalByOriginal.entries())) {
      if (activeSet.has(item.modSource)) {
        if (fs.existsSync(item.quarantinePath) && !fs.existsSync(item.originalPath)) {
          await safeMoveFileAsync(item.quarantinePath, item.originalPath);
          movedFilesCount += 1;
        }
        journalByOriginal.delete(key);
      }
    }

    let fileIdx = 0;
    const stamp = Date.now().toString(36);
    for (const [modSource, absPaths] of deployment.byMod.entries()) {
      if (activeSet.has(modSource)) continue;
      for (const originalPath of absPaths) {
        const key = originalPath.toLowerCase();
        if (journalByOriginal.has(key) || !fs.existsSync(originalPath)) continue;

        const safeName = `${stamp}_${fileIdx++}_${path.basename(originalPath)}`;
        const quarantinePath = path.join(quarantineDir, 'files', safeName);
        await safeMoveFileAsync(originalPath, quarantinePath);
        removeEmptyDirsUpwards(path.dirname(originalPath), gameRoot);

        journalByOriginal.set(key, { originalPath, quarantinePath, modSource });
        movedFilesCount += 1;
      }
    }

    let activeCount = 0;
    let disabledCount = 0;
    for (const modSource of deployment.byMod.keys()) {
      if (activeSet.has(modSource)) activeCount += 1;
      else disabledCount += 1;
    }

    return {
      ok: true,
      activeCount,
      disabledCount,
      movedFilesCount,
      mode: 'deployment',
    };
  } catch (err) {
    return {
      ok: false,
      activeCount: 0,
      disabledCount: 0,
      movedFilesCount,
      error: `Impossible de mettre en quarantaine les fichiers déployés : ${err.message}`,
    };
  } finally {
    try {
      saveQuarantineJournal(quarantineDir, Array.from(journalByOriginal.values()));
    } catch {}
  }
}

async function handleBisectRestoreAllMods(stagingPath, exePath) {
  try {
    let restoredCount = 0;
    const gameRoot = resolveGameRootFromExe(exePath);
    if (gameRoot) {
      restoredCount += await restoreQuarantinedEntries(getQuarantineDir(gameRoot, stagingPath));
    }
    if (stagingPath) {
      const legacyBackupDir = path.join(stagingPath, '_vortexlink_bisect_disabled');
      if (fs.existsSync(legacyBackupDir)) {
        for (const entry of fs.readdirSync(legacyBackupDir, { withFileTypes: true })) {
          const src = path.join(legacyBackupDir, entry.name);
          const dst = path.join(stagingPath, entry.name);
          if (!fs.existsSync(dst)) {
            fs.renameSync(src, dst);
            restoredCount += 1;
          }
        }
        try {
          if (fs.readdirSync(legacyBackupDir).length === 0) fs.rmdirSync(legacyBackupDir);
        } catch {}
      }
    }
    return { ok: true, restoredCount };
  } catch (err) {
    return { ok: false, restoredCount: 0, error: err.message };
  }
}

// ── Auto-Download Sync Pack (Nexus API + Direct Vortex nxm:// Dispatch) ──────
async function openExternalUrl(url) {
  const safe = String(url || '').trim();
  if (!/^(https?|nxm):\/\//i.test(safe)) {
    throw new Error('URL non autorisée.');
  }
  const api = getVortexApiHelpers();
  if (api?.util?.opn) {
    await api.util.opn(safe);
    return;
  }
  await new Promise((resolve, reject) => {
    execFile('cmd.exe', ['/c', 'start', '""', safe], { windowsHide: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function fetchJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 25000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        } else {
          reject(new Error(`HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
  });
}

function downloadFileTo(url, destPath, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) return reject(new Error('Trop de redirections'));
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, { timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return downloadFileTo(new URL(res.headers.location, url).toString(), destPath, redirectCount + 1)
          .then(resolve)
          .catch(reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const stream = fs.createWriteStream(destPath);
      res.pipe(stream);
      stream.on('finish', () => {
        stream.close();
        resolve(destPath);
      });
      stream.on('error', reject);
    });
    req.on('error', reject);
  });
}

function cleanKeywordForNexus(rawName) {
  const cleaned = String(rawName || '')
    .replace(/[-_\s]+\d{2,7}[-_\s]+v?[0-9][0-9a-z._-]*[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    .replace(/[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    .replace(/[-_]\d{2,7}[-_][0-9a-z._-]+[-_]\d{9,11}$/i, '')
    .replace(/[-_]\d{2,7}[-_]v?\d+[0-9a-z._-]*$/i, '')
    .replace(/[-_\s]\d{9,11}$/i, '')
    .replace(/\.(zip|7z|rar|pak|esp|esm|esl|dll|jar|package|ts4script)$/i, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/[()[\]{}"']/g, ' ')
    .replace(/\bv?\d+(?:[._-]\d+){1,3}[a-z]?\b/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter((w) => w.length >= 2);
  return (words.slice(0, 5).join(' ') || cleaned || rawName).trim();
}

async function handleAutoDownloadSyncPack(opts) {
  const gameId = String(opts?.gameId || '').trim();
  const nexusDomain = String(opts?.nexusDomain || gameId).trim();
  const apiKey = String(opts?.apiKey || '').trim();
  const mode = String(opts?.mode || 'api-or-nxm');
  const mods = Array.isArray(opts?.mods) ? opts.mods : [];

  const downloadsDir = findDownloadsFolderForGame(gameId, nexusDomain);
  try {
    fs.mkdirSync(downloadsDir, { recursive: true });
  } catch {}

  const results = [];
  for (const mod of mods) {
    const modId = mod.nexusModId && /^\d+$/.test(String(mod.nexusModId)) ? String(mod.nexusModId) : null;
    const fileId = mod.nexusFileId && /^\d+$/.test(String(mod.nexusFileId)) ? String(mod.nexusFileId) : null;

    if (mode === 'api-or-nxm' && apiKey && modId) {
      try {
        const headers = { apikey: apiKey, 'User-Agent': `VortexLink/${APP_VERSION}` };
        let targetFileId = fileId;
        let fileName = `${String(mod.name || 'mod').replace(/[^a-z0-9._-]+/gi, '_')}-${modId}.zip`;

        if (!targetFileId) {
          const filesData = await fetchJson(
            `https://api.nexusmods.com/v1/games/${encodeURIComponent(nexusDomain)}/mods/${modId}/files.json?category=main`,
            headers,
          );
          const list = Array.isArray(filesData?.files) ? filesData.files : [];
          const chosen = list[list.length - 1];
          if (chosen?.file_id) {
            targetFileId = String(chosen.file_id);
            if (chosen.file_name) fileName = chosen.file_name;
          }
        }

        if (targetFileId) {
          const links = await fetchJson(
            `https://api.nexusmods.com/v1/games/${encodeURIComponent(nexusDomain)}/mods/${modId}/files/${targetFileId}/download_link.json`,
            headers,
          );
          const firstUri = Array.isArray(links) && links[0]?.URI ? links[0].URI : null;
          if (firstUri) {
            const destPath = path.join(downloadsDir, path.basename(fileName));
            await downloadFileTo(firstUri, destPath);
            results.push({
              name: mod.name,
              nexusModId: modId,
              status: 'downloaded',
              detail: `Téléchargé automatiquement dans Vortex (${path.basename(fileName)})`,
              savedPath: destPath,
            });
            continue;
          }
        }
      } catch {
        // Fallback to Vortex nxm://
      }
    }

    if (mode !== 'links' && modId) {
      const nxmUrl = fileId
        ? `nxm://${nexusDomain}/mods/${modId}/files/${fileId}`
        : `nxm://${nexusDomain}/mods/${modId}`;
      try {
        await openExternalUrl(nxmUrl);
        results.push({
          name: mod.name,
          nexusModId: modId,
          status: 'queued-vortex',
          detail: `Envoyé directement à Vortex (${nxmUrl})`,
        });
        await sleepMs(900);
        continue;
      } catch {
        // Fall through to Nexus web URL
      }
    }

    const fallbackUrl =
      mod.downloadUrl && /^https?:\/\//.test(mod.downloadUrl)
        ? mod.downloadUrl
        : modId
          ? `https://www.nexusmods.com/${encodeURIComponent(nexusDomain)}/mods/${modId}?tab=files`
          : `https://www.nexusmods.com/games/${encodeURIComponent(nexusDomain)}/mods?keyword=${encodeURIComponent(cleanKeywordForNexus(mod.name))}`;
    try {
      await openExternalUrl(fallbackUrl);
      results.push({
        name: mod.name,
        nexusModId: modId || undefined,
        status: 'opened-search',
        detail: modId ? `Page Nexus ouverte (#${modId})` : `Recherche Nexus nettoyée ouverte`,
      });
      await sleepMs(500);
    } catch (err) {
      results.push({
        name: mod.name,
        nexusModId: modId || undefined,
        status: 'failed',
        detail: err.message,
      });
    }
  }

  return { ok: true, downloadsDir, results };
}

// ── P2P Staging Packaging & Vortex Downloads Auto-Watcher ────────────────────
function sanitizeArchiveFileName(rawName, fallbackBase = 'mod') {
  const base = path
    .basename(String(rawName || fallbackBase))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  const cleaned = base.slice(0, 140) || 'vortexlink-mod.zip';
  if (/\.(zip|7z|rar|pak|archive|esp|esm|esl|jar|package|ts4script|tmod)$/i.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned}.zip`;
}

function zipDirectoryWithPowerShell(sourceDir, destZipPath) {
  return new Promise((resolve, reject) => {
    const psScript = [
      '$ErrorActionPreference = "Stop"',
      '$items = Get-ChildItem -LiteralPath $env:VL_SRC -Force',
      'if (-not $items -or $items.Count -eq 0) { throw "Dossier du mod vide" }',
      'if (Test-Path -LiteralPath $env:VL_DST) { Remove-Item -LiteralPath $env:VL_DST -Force }',
      'Compress-Archive -LiteralPath $items.FullName -DestinationPath $env:VL_DST -CompressionLevel Fastest -Force',
    ].join('; ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, VL_SRC: sourceDir, VL_DST: destZipPath },
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message || 'Compression PowerShell impossible'));
          return;
        }
        if (!fs.existsSync(destZipPath)) {
          reject(new Error('Archive temporaire introuvable après compression.'));
          return;
        }
        resolve(destZipPath);
      },
    );
  });
}

function cleanupP2PPackageEntry(transferId) {
  const rec = activeP2PPackages.get(transferId);
  if (!rec) return;
  activeP2PPackages.delete(transferId);
  if (rec.temp && rec.filePath) {
    try {
      const resolvedTemp = path.resolve(os.tmpdir());
      const resolvedFile = path.resolve(rec.filePath);
      if (resolvedFile.startsWith(resolvedTemp) && fs.existsSync(resolvedFile)) {
        fs.unlinkSync(resolvedFile);
      }
    } catch {}
  }
}

async function handlePackageModForP2P(opts) {
  const transferId = String(opts?.transferId || '').replace(/[^a-z0-9_-]/gi, '');
  const gameId = String(opts?.gameId || '').trim();
  const nexusDomain = String(opts?.nexusDomain || gameId).trim();
  const modName = String(opts?.modName || '').trim();
  const fileName = String(opts?.archiveName || opts?.fileName || '').trim();
  const nexusModId = String(opts?.nexusModId || '').trim();
  const version = String(opts?.version || '').trim();
  const preferredStaging = String(opts?.stagingPath || '').trim();

  if (!transferId) {
    return { ok: false, error: 'Identifiant de transfert invalide.' };
  }
  cleanupP2PPackageEntry(transferId);

  const normRequested = modName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const normCompact = modName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const strippedFileName = fileName.replace(/\.(zip|7z|rar)$/i, '').toLowerCase();

  // 1. Check Vortex Downloads folder first (exact original archive, zero recompression)
  const dlDir = findDownloadsFolderForGame(gameId, nexusDomain);
  if (dlDir && fs.existsSync(dlDir)) {
    try {
      const dlFiles = fs
        .readdirSync(dlDir, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.(zip|7z|rar|jar|pak|package|ts4script|tmod)$/i.test(e.name))
        .map((e) => {
          const full = path.join(dlDir, e.name);
          const st = fs.statSync(full);
          const parsed = parseFolderName(e.name);
          return {
            filePath: full,
            fileName: e.name,
            sizeBytes: st.size,
            mtimeMs: Math.round(st.mtimeMs),
            nexusModId: parsed.nexusModId,
            norm: parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
            compact: e.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
          };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      let matched = null;
      if (strippedFileName) {
        matched = dlFiles.find(
          (f) =>
            f.fileName.toLowerCase() === fileName.toLowerCase() ||
            f.fileName.replace(/\.(zip|7z|rar)$/i, '').toLowerCase() === strippedFileName,
        );
      }
      if (!matched && nexusModId && /^\d+$/.test(nexusModId)) {
        matched = dlFiles.find((f) => f.nexusModId === nexusModId || f.fileName.includes(`-${nexusModId}-`));
      }
      if (!matched && normRequested) {
        matched = dlFiles.find((f) => f.norm === normRequested || (normCompact.length >= 4 && f.compact.includes(normCompact)));
      }
      if (matched) {
        activeP2PPackages.set(transferId, { filePath: matched.filePath, temp: false });
        return {
          ok: true,
          archiveName: sanitizeArchiveFileName(matched.fileName, modName),
          sizeBytes: matched.sizeBytes,
          downloadedAt: matched.mtimeMs,
          source: 'vortex-download',
        };
      }
    } catch {}
  }

  // 2. Fallback: find mod in Vortex Staging folder and zip it cleanly to os.tmpdir()
  const stagingDir = findStagingFolderForGame(gameId, nexusDomain, preferredStaging);
  if (!stagingDir || !fs.existsSync(stagingDir)) {
    return {
      ok: false,
      error: `Impossible de localiser « ${modName} » dans Vortex Downloads ou Staging.`,
    };
  }

  let matchedEntryPath = null;
  let matchedEntryName = '';
  let matchedIsDir = false;
  try {
    const entries = fs.readdirSync(stagingDir, { withFileTypes: true });
    for (const e of entries) {
      if (fileName && e.name.toLowerCase() === fileName.toLowerCase()) {
        matchedEntryPath = path.join(stagingDir, e.name);
        matchedEntryName = e.name;
        matchedIsDir = e.isDirectory();
        break;
      }
    }
    if (!matchedEntryPath) {
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name === '_vortexlink_bisect_disabled') continue;
        const parsed = parseFolderName(e.name);
        const eNorm = parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (
          (nexusModId && parsed.nexusModId === nexusModId) ||
          (normRequested && eNorm === normRequested)
        ) {
          matchedEntryPath = path.join(stagingDir, e.name);
          matchedEntryName = e.name;
          matchedIsDir = e.isDirectory();
          break;
        }
      }
    }
  } catch (err) {
    return { ok: false, error: `Lecture du dossier Staging impossible : ${err.message}` };
  }

  if (!matchedEntryPath || !fs.existsSync(matchedEntryPath)) {
    return {
      ok: false,
      error: `Mod « ${modName} » introuvable dans Vortex Downloads ou Staging.`,
    };
  }

  let entryMtimeMs = Date.now();
  try {
    entryMtimeMs = Math.round(fs.statSync(matchedEntryPath).mtimeMs);
  } catch {}

  if (!matchedIsDir) {
    const st = fs.statSync(matchedEntryPath);
    activeP2PPackages.set(transferId, { filePath: matchedEntryPath, temp: false });
    return {
      ok: true,
      archiveName: sanitizeArchiveFileName(matchedEntryName, modName),
      sizeBytes: st.size,
      downloadedAt: entryMtimeMs,
      source: 'vortex-download',
    };
  }

  const safeZipName = matchedEntryName.includes('-')
    ? sanitizeArchiveFileName(`${matchedEntryName}.zip`, modName)
    : sanitizeArchiveFileName(
        `${modName || matchedEntryName}${nexusModId ? `-${nexusModId}` : ''}${version ? `-${version.replace(/\./g, '-')}` : ''}-${Math.floor(entryMtimeMs / 1000)}.zip`,
        modName,
      );
  const tempZipPath = path.join(os.tmpdir(), `vortexlink-p2p-${transferId}.zip`);

  try {
    await zipDirectoryWithPowerShell(matchedEntryPath, tempZipPath);
    const st = fs.statSync(tempZipPath);
    activeP2PPackages.set(transferId, { filePath: tempZipPath, temp: true });
    return {
      ok: true,
      archiveName: safeZipName,
      sizeBytes: st.size,
      downloadedAt: entryMtimeMs,
      source: 'staging-zip',
    };
  } catch (err) {
    return { ok: false, error: `Impossible de compresser « ${modName} » : ${err.message}` };
  }
}

function handleCopyFileToVortexDownloads(opts) {
  const srcPath = String(opts?.filePath || '').trim();
  const gameId = String(opts?.gameId || '').trim();
  const nexusDomain = String(opts?.nexusDomain || gameId).trim();
  if (!srcPath || !fs.existsSync(srcPath)) {
    return { ok: false, error: 'Fichier source introuvable.' };
  }
  try {
    const downloadsDir = findDownloadsFolderForGame(gameId, nexusDomain);
    fs.mkdirSync(downloadsDir, { recursive: true });
    const fileName = sanitizeArchiveFileName(path.basename(srcPath), 'mod.zip');
    const destPath = path.join(downloadsDir, fileName);
    if (path.resolve(srcPath).toLowerCase() !== path.resolve(destPath).toLowerCase()) {
      fs.copyFileSync(srcPath, destPath);
    }
    return { ok: true, savedPath: destPath, fileName, downloadsDir };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function stopDownloadsWatcher() {
  if (downloadsWatchTimer) {
    clearInterval(downloadsWatchTimer);
    downloadsWatchTimer = null;
  }
  downloadsWatchKnown.clear();
  downloadsWatchPendingSize.clear();
  pendingWatchedDownloads.length = 0;
}

function handleStartWatchVortexDownloads(gameId, nexusDomain) {
  stopDownloadsWatcher();
  try {
    const downloadsDir = findDownloadsFolderForGame(gameId, nexusDomain);
    fs.mkdirSync(downloadsDir, { recursive: true });
    for (const e of fs.readdirSync(downloadsDir, { withFileTypes: true })) {
      if (e.isFile()) downloadsWatchKnown.set(e.name.toLowerCase(), true);
    }

    downloadsWatchTimer = setInterval(() => {
      try {
        if (!fs.existsSync(downloadsDir)) return;
        for (const entry of fs.readdirSync(downloadsDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          if (downloadsWatchKnown.has(lower)) continue;
          if (/\.(vtxpart|vortexlink\.part|tmp|crdownload|part|download)$/i.test(entry.name)) continue;
          if (!/\.(zip|7z|rar|pak|jar|package|ts4script|tmod)$/i.test(entry.name)) continue;

          const fullPath = path.join(downloadsDir, entry.name);
          let st;
          try {
            st = fs.statSync(fullPath);
          } catch {
            continue;
          }
          if (st.size <= 0) continue;

          const prevSize = downloadsWatchPendingSize.get(lower);
          if (prevSize === undefined || prevSize !== st.size) {
            downloadsWatchPendingSize.set(lower, st.size);
            continue;
          }

          downloadsWatchPendingSize.delete(lower);
          downloadsWatchKnown.set(lower, true);
          const parsed = parseFolderName(entry.name);
          pendingWatchedDownloads.push({
            filePath: fullPath,
            fileName: entry.name,
            sizeBytes: st.size,
            mtimeMs: Math.round(st.mtimeMs),
            modName: parsed.name || entry.name,
            version: parsed.version || '',
            nexusModId: parsed.nexusModId,
            gameId,
          });
          if (pendingWatchedDownloads.length > 50) {
            pendingWatchedDownloads.shift();
          }
        }
      } catch {}
    }, 2500);

    return { ok: true, downloadsDir };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function handlePollWatchedDownloads() {
  if (pendingWatchedDownloads.length === 0) return { ok: true, files: [] };
  const drained = pendingWatchedDownloads.splice(0, pendingWatchedDownloads.length);
  return { ok: true, files: drained };
}

// ── ModGuard: In-Game Audit, Snapshots & Safe Mod Updates ────────────────────
const SAFE_SNAPSHOT_ID_RE = /^[a-z0-9_-]{4,64}$/i;

function normalizeAuditKey(raw) {
  return String(raw || '')
    .replace(/\.(zip|7z|rar|jar|pak|esp|esm|esl|dll|disabled)$/gi, '')
    .replace(/[-_\s]+v?\d+(?:\.\d+){1,3}[a-z0-9._-]*/gi, '')
    .replace(/[-_\s]+(fabric|forge|neoforge|quilt)/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function findDeploymentManifestIn(gameModsFolder) {
  if (!gameModsFolder) return null;
  const candidates = [
    path.join(gameModsFolder, 'vortex.deployment.json'),
    path.join(path.dirname(gameModsFolder), 'vortex.deployment.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

function readDeploymentManifestHealth(manifestPath) {
  if (!manifestPath) {
    return { status: 'missing', modNames: new Set(), fileNames: new Set(), modCount: 0 };
  }
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) {
      return { status: 'empty', modNames: new Set(), fileNames: new Set(), modCount: 0 };
    }
    const parsed = JSON.parse(raw);
    const files = Array.isArray(parsed?.files) ? parsed.files : [];
    const modNames = new Set();
    const fileNames = new Set();
    for (const f of files) {
      if (typeof f?.source === 'string' && f.source.trim()) modNames.add(f.source.trim().toLowerCase());
      if (typeof f?.relPath === 'string' && f.relPath.trim()) fileNames.add(path.basename(f.relPath.trim()).toLowerCase());
    }
    return { status: files.length > 0 ? 'ok' : 'empty', modNames, fileNames, modCount: modNames.size };
  } catch {
    return { status: 'corrupt', modNames: new Set(), fileNames: new Set(), modCount: 0 };
  }
}

function parseGameLogLoadedMods(gameId, gameModsFolder) {
  const result = {
    logPath: null,
    loadedIds: new Set(),
    loadedFiles: new Set(),
    loadedNames: new Set(),
    skippedIssues: [],
    loader: null,
  };
  const candidates = [];
  const id = String(gameId || '').toLowerCase();
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

  if (gameModsFolder) {
    const parent = path.dirname(gameModsFolder);
    candidates.push(path.join(parent, 'logs', 'latest.log'));
    candidates.push(path.join(parent, 'LogOutput.log'));
    candidates.push(path.join(path.dirname(parent), 'BepInEx', 'LogOutput.log'));
  }
  if (id === 'minecraft') {
    candidates.push(path.join(appData, '.minecraft', 'logs', 'latest.log'));
  }
  if (id === 'stardewvalley') {
    candidates.push(path.join(appData, 'StardewValley', 'ErrorLogs', 'SMAPI-latest.txt'));
  }

  const found = candidates.find((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!found) return result;
  result.logPath = found;

  try {
    const stat = fs.statSync(found);
    const readLen = Math.min(stat.size, 2 * 1024 * 1024);
    const fd = fs.openSync(found, 'r');
    const buf = Buffer.allocUnsafe(readLen);
    try {
      fs.readSync(fd, buf, 0, readLen, 0);
    } finally {
      fs.closeSync(fd);
    }
    const lines = buf.toString('utf8').split(/\r?\n/);

    let inFabricModBlock = false;
    let inSmapiSkippedBlock = false;
    for (const line of lines) {
      if (/FabricLoader|Loading \d+ mods:/i.test(line)) {
        result.loader = result.loader || 'fabric';
        if (/Loading \d+ mods:/i.test(line)) {
          inFabricModBlock = true;
          continue;
        }
      }
      if (/Quilt Loader/i.test(line)) result.loader = 'quilt';
      if (/NeoForge/i.test(line)) result.loader = 'neoforge';
      if (/ModLauncher|FML|Forge Mod Loader/i.test(line)) result.loader = result.loader || 'forge';

      if (inFabricModBlock) {
        const fabricLine = line.match(/^\s*[-\\|]+\s+([a-z0-9_.-]+)\s+([^\s]+)/i);
        if (fabricLine) {
          result.loadedIds.add(fabricLine[1].toLowerCase());
          continue;
        } else if (line.trim() && !/^\s*\|/.test(line)) {
          inFabricModBlock = false;
        }
      }

      const foundModFile = line.match(/Found mod file\s+([^\s]+\.jar)/i);
      if (foundModFile) result.loadedFiles.add(path.basename(foundModFile[1]).toLowerCase());

      const forgeTable = line.match(/([^\s|]+\.jar)\s*\|\s*([^|]+?)\s*\|\s*([a-z0-9_.-]+)\s*\|/i);
      if (forgeTable) {
        result.loadedFiles.add(path.basename(forgeTable[1]).toLowerCase());
        result.loadedNames.add(forgeTable[2].trim().toLowerCase());
        result.loadedIds.add(forgeTable[3].trim().toLowerCase());
      }

      if (/INFO\s+SMAPI\]\s+Loaded \d+ (mods|content packs):/i.test(line)) {
        result.loader = 'smapi';
        inSmapiSkippedBlock = false;
        continue;
      }
      if (/ERROR\s+SMAPI\]\s+Skipped mods/i.test(line)) {
        result.loader = 'smapi';
        inSmapiSkippedBlock = true;
        continue;
      }
      if (inSmapiSkippedBlock) {
        const skipItem = line.match(/^\[\d+:\d+:\d+\s+ERROR\s+SMAPI\]\s+-\s+(.+)$/);
        if (skipItem && result.skippedIssues.length < 15) {
          result.skippedIssues.push(skipItem[1].trim());
          continue;
        } else if (!/ERROR\s+SMAPI\]/i.test(line)) {
          inSmapiSkippedBlock = false;
        }
      }
      const smapiLine = line.match(
        /^\[\d+:\d+:\d+\s+INFO\s+SMAPI\]\s{3,}(.+?)\s+\d+\.\d+(?:\.\d+)?(?:-[^\s]+)?\s+by\s+/i,
      );
      if (smapiLine) {
        result.loader = 'smapi';
        const modLabel = smapiLine[1].trim().toLowerCase();
        result.loadedNames.add(modLabel);
        const normMod = normalizeAuditKey(modLabel);
        if (normMod) result.loadedNames.add(normMod);
      }

      const bepLine = line.match(/BepInEx\]\s+Loading\s+\[([^\]]+)\]/i);
      if (bepLine) {
        result.loader = result.loader || 'bepinex';
        result.loadedNames.add(bepLine[1].trim().toLowerCase());
      }
    }
  } catch {}

  return result;
}

function readZipDirectoryEntriesFromFile(zipPath) {
  try {
    const stat = fs.statSync(zipPath);
    if (stat.size > 150 * 1024 * 1024) return null;
    const buf = fs.readFileSync(zipPath);
    let eocd = -1;
    const minPos = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const totalEntries = buf.readUInt16LE(eocd + 10);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    let pos = cdOffset;
    const entries = [];
    for (let i = 0; i < totalEntries && pos + 46 <= buf.length; i++) {
      if (buf.readUInt32LE(pos) !== 0x02014b50) break;
      const nameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen).replace(/\\/g, '/');
      pos += 46 + nameLen + extraLen + commentLen;
      entries.push({ name, lowerName: name.toLowerCase(), isDir: name.endsWith('/') });
    }
    return { buf, entries };
  } catch {
    return null;
  }
}

function findMatchingDownloadZipForBrokenFolder(gameId, folderName, dllFingerprints) {
  const dlDir = findDownloadsFolderForGame(gameId, gameId);
  if (!dlDir || !fs.existsSync(dlDir)) return null;
  const cleanFolder = String(folderName || '').replace(/^\./, '').toLowerCase();
  const normFolder = normalizeAuditKey(cleanFolder);
  const dllSet = new Set(
    (dllFingerprints || [])
      .map((d) => path.basename(String(d)).toLowerCase())
      .filter((d) => d.endsWith('.dll')),
  );

  const zips = [];
  try {
    for (const e of fs.readdirSync(dlDir, { withFileTypes: true })) {
      if (!e.isFile() || !/\.zip$/i.test(e.name)) continue;
      const full = path.join(dlDir, e.name);
      try {
        zips.push({ full, name: e.name, mtimeMs: fs.statSync(full).mtimeMs });
      } catch {}
    }
  } catch {}
  zips.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const z of zips.slice(0, 180)) {
    const zipData = readZipDirectoryEntriesFromFile(z.full);
    if (!zipData) continue;
    const { buf, entries } = zipData;
    const manifestEntries = entries.filter(
      (e) => !e.isDir && (e.lowerName === 'manifest.json' || e.lowerName.endsWith('/manifest.json')),
    );
    if (manifestEntries.length === 0) continue;

    let matchedPrefix = null;
    if (dllSet.size > 0) {
      for (const e of entries) {
        if (e.isDir) continue;
        if (dllSet.has(path.posix.basename(e.lowerName))) {
          const d = path.posix.dirname(e.name);
          matchedPrefix = d === '.' ? '' : d;
          break;
        }
      }
    }
    if (matchedPrefix === null && cleanFolder) {
      for (const me of manifestEntries) {
        const dirPart = path.posix.dirname(me.name);
        const topFolder = dirPart === '.' ? '' : path.posix.basename(dirPart).toLowerCase();
        if (topFolder && (topFolder === cleanFolder || (normFolder.length >= 4 && normalizeAuditKey(topFolder) === normFolder))) {
          matchedPrefix = dirPart === '.' ? '' : dirPart;
          break;
        }
      }
    }
    if (matchedPrefix === null && manifestEntries.length === 1 && normFolder.length >= 4) {
      if (normalizeAuditKey(z.name).includes(normFolder) || normFolder.includes(normalizeAuditKey(z.name))) {
        const d = path.posix.dirname(manifestEntries[0].name);
        matchedPrefix = d === '.' ? '' : d;
      }
    }
    if (matchedPrefix === null) continue;

    const manifestEntry =
      manifestEntries.find((me) => {
        const d = path.posix.dirname(me.name);
        return (d === '.' ? '' : d).toLowerCase() === matchedPrefix.toLowerCase();
      }) || manifestEntries[0];

    const mBuf = readZipEntryBuffer(buf, (n) => n.replace(/\\/g, '/').toLowerCase() === manifestEntry.lowerName);
    if (!mBuf) continue;
    const parsed = parseJsonLenient(mBuf.toString('utf8'));
    return {
      zipPath: z.full,
      manifestBuffer: mBuf,
      name: parsed?.Name || parsed?.name,
      version: formatManifestVersion(parsed?.Version || parsed?.version),
      uniqueId: parsed?.UniqueID,
      prefix: matchedPrefix,
    };
  }
  return null;
}

function copyMissingFilesRecursiveSafe(srcDir, dstDir, skipMeta = true) {
  let copied = 0;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const lower = entry.name.toLowerCase();
    if (
      skipMeta &&
      (lower === 'meta.ini' ||
        lower === '__folder_managed_by_vortex' ||
        lower.startsWith('vortex.deployment') ||
        lower === '_vortexlink_bisect_disabled')
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copied += copyMissingFilesRecursiveSafe(srcPath, dstPath, skipMeta);
    } else if (entry.isFile()) {
      const shouldCopy = !fs.existsSync(dstPath) || (lower === 'manifest.json' && fs.statSync(dstPath).size === 0);
      if (shouldCopy) {
        fs.copyFileSync(srcPath, dstPath);
        copied += 1;
      }
    }
  }
  return copied;
}

function copyDirectoryRecursiveSafe(srcDir, dstDir, skipMeta = false) {
  let copied = 0;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const lower = entry.name.toLowerCase();
    if (
      skipMeta &&
      (lower === 'meta.ini' ||
        lower === '__folder_managed_by_vortex' ||
        lower.startsWith('vortex.deployment') ||
        lower === '_vortexlink_bisect_disabled')
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copied += copyDirectoryRecursiveSafe(srcPath, dstPath, skipMeta);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
      copied += 1;
    }
  }
  return copied;
}

function computeDirTotalBytes(dirPath) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += computeDirTotalBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {}
  return total;
}

function createSnapshotInternal({ gameId, label, stagingPath, gameModsFolder, includeModFiles }) {
  const baseDir = getSnapshotsBaseDir(gameId);
  fs.mkdirSync(baseDir, { recursive: true });

  const ts = Date.now();
  const snapshotId = `snap_${ts}_${crypto.randomBytes(3).toString('hex')}`;
  const snapDir = path.join(baseDir, snapshotId);
  const manifestsDir = path.join(snapDir, 'manifests');
  const filesDir = path.join(snapDir, 'files');
  fs.mkdirSync(manifestsDir, { recursive: true });

  const gameScan =
    gameModsFolder && fs.existsSync(gameModsFolder)
      ? scanStagingDirectory(gameModsFolder, gameId, gameId, { origin: 'external' })
      : { ok: false, mods: [] };
  const stagingScan =
    stagingPath && fs.existsSync(stagingPath)
      ? scanStagingDirectory(stagingPath, gameId, gameId, { origin: 'vortex' })
      : { ok: false, mods: [] };

  const savedManifests = [];
  if (gameModsFolder && fs.existsSync(gameModsFolder)) {
    const manifestCandidates = [
      { key: 'game-mods', file: path.join(gameModsFolder, 'vortex.deployment.json') },
      { key: 'game-parent', file: path.join(path.dirname(gameModsFolder), 'vortex.deployment.json') },
    ];
    for (const cand of manifestCandidates) {
      try {
        if (fs.existsSync(cand.file) && fs.statSync(cand.file).isFile()) {
          const backupName = `${cand.key}.vortex.deployment.json`;
          fs.copyFileSync(cand.file, path.join(manifestsDir, backupName));
          savedManifests.push({ backupName, originalPath: cand.file });
        }
      } catch {}
    }
  }

  let filesCopied = 0;
  let actuallyIncludedFiles = false;
  if (includeModFiles && gameModsFolder && fs.existsSync(gameModsFolder)) {
    const folderBytes = computeDirTotalBytes(gameModsFolder);
    if (folderBytes <= 2.5 * 1024 * 1024 * 1024) {
      fs.mkdirSync(filesDir, { recursive: true });
      for (const entry of fs.readdirSync(gameModsFolder, { withFileTypes: true })) {
        const lower = entry.name.toLowerCase();
        if (
          entry.name.startsWith('.') ||
          lower === '__folder_managed_by_vortex' ||
          lower.startsWith('vortex.deployment') ||
          lower === '_vortexlink_bisect_disabled'
        ) {
          continue;
        }
        const src = path.join(gameModsFolder, entry.name);
        const dst = path.join(filesDir, entry.name);
        try {
          if (entry.isFile()) {
            const clean = entry.name.replace(/\.disabled$/i, '');
            if (VANILLA_MASTER_FILES.has(clean.toLowerCase())) continue;
            fs.copyFileSync(src, dst);
            filesCopied += 1;
          } else if (entry.isDirectory()) {
            filesCopied += copyDirectoryRecursiveSafe(src, dst, false);
          }
        } catch {}
      }
      actuallyIncludedFiles = filesCopied > 0;
    }
  }

  const totalMods = Math.max(gameScan.mods?.length || 0, stagingScan.mods?.length || 0);
  const totalSizeBytes = computeDirTotalBytes(snapDir);
  const meta = {
    id: snapshotId,
    gameId: String(gameId || 'general').toLowerCase(),
    label: String(label || 'Sauvegarde manuelle').trim().slice(0, 80),
    createdAt: ts,
    modCount: totalMods,
    includesFiles: actuallyIncludedFiles,
    manifestCount: savedManifests.length,
    totalSizeBytes,
    gameModsFolder: gameModsFolder || undefined,
    stagingPath: stagingPath || undefined,
    savedManifests,
    gameMods: gameScan.mods || [],
    stagingMods: stagingScan.mods || [],
  };

  fs.writeFileSync(path.join(snapDir, 'snapshot.json'), JSON.stringify(meta, null, 2), 'utf8');

  return {
    id: meta.id,
    gameId: meta.gameId,
    label: meta.label,
    createdAt: meta.createdAt,
    modCount: meta.modCount,
    includesFiles: meta.includesFiles,
    manifestCount: meta.manifestCount,
    totalSizeBytes: meta.totalSizeBytes,
    gameModsFolder: meta.gameModsFolder,
    stagingPath: meta.stagingPath,
  };
}

function handleAuditInGameMods(opts) {
  try {
    const gameId = String(opts?.gameId || '').trim().toLowerCase();
    const nexusDomain = String(opts?.nexusDomain || gameId).trim().toLowerCase();
    const stagingPath =
      opts?.stagingPath && fs.existsSync(opts.stagingPath)
        ? opts.stagingPath
        : findStagingFolderForGame(gameId, nexusDomain);

    let gameModsFolder =
      opts?.gameModsFolder && fs.existsSync(opts.gameModsFolder) ? opts.gameModsFolder : null;
    if (!gameModsFolder) {
      const extCandidates = discoverExternalFoldersForGame(gameId);
      if (extCandidates.length > 0) gameModsFolder = extCandidates[0].path;
    }

    const stagingScan = stagingPath
      ? scanStagingDirectory(stagingPath, gameId, nexusDomain, { origin: 'vortex' })
      : { ok: false, mods: [] };
    const gameScan = gameModsFolder
      ? scanStagingDirectory(gameModsFolder, gameId, nexusDomain, { origin: 'external' })
      : { ok: false, mods: [] };

    const manifestPath = findDeploymentManifestIn(gameModsFolder);
    const manifestHealth = readDeploymentManifestHealth(manifestPath);
    const logInfo = parseGameLogLoadedMods(gameId, gameModsFolder);
    const hasLogModData =
      logInfo.loadedIds.size > 0 || logInfo.loadedFiles.size > 0 || logInfo.loadedNames.size > 0;

    const gameEntriesByFile = new Map();
    const gameEntriesById = new Map();
    const gameEntriesByPlugin = new Map();
    const gameEntriesByKey = new Map();
    const matchedGameFiles = new Set();

    for (const gm of gameScan.mods || []) {
      const activeFile = String(gm.fileName || '')
        .replace(/^\./, '')
        .replace(/\.disabled$/i, '')
        .toLowerCase();
      if (activeFile) gameEntriesByFile.set(activeFile, gm);
      if (gm.modInternalId) gameEntriesById.set(gm.modInternalId.toLowerCase(), gm);
      if (Array.isArray(gm.plugins)) {
        for (const p of gm.plugins) {
          const pl = String(p || '').toLowerCase();
          if (pl) gameEntriesByPlugin.set(pl, gm);
        }
      }
      const nk = normalizeAuditKey(gm.name || gm.fileName);
      if (nk) gameEntriesByKey.set(nk, gm);
    }

    const isConfirmedInLog = (mod) => {
      if (!hasLogModData) return undefined;
      const activeFile = String(mod.fileName || '')
        .replace(/^\./, '')
        .replace(/\.disabled$/i, '')
        .toLowerCase();
      if (activeFile && logInfo.loadedFiles.has(activeFile)) return true;
      if (mod.modInternalId && logInfo.loadedIds.has(mod.modInternalId.toLowerCase())) return true;
      const cleanName = String(mod.name || '').toLowerCase();
      const normName = normalizeAuditKey(cleanName);
      if (cleanName && logInfo.loadedNames.has(cleanName)) return true;
      if (normName && logInfo.loadedNames.has(normName)) return true;
      for (const ln of logInfo.loadedNames) {
        if (cleanName && cleanName.length >= 4 && (ln.includes(cleanName) || cleanName.includes(ln))) return true;
      }
      if (Array.isArray(mod.plugins)) {
        for (const pl of mod.plugins) {
          if (logInfo.loadedFiles.has(String(pl).toLowerCase())) return true;
        }
      }
      return false;
    };

    const entries = [];
    const loadersSeen = new Set();

    for (const sm of stagingScan.mods || []) {
      const stagingFolderFull = stagingPath ? path.join(stagingPath, sm.fileName) : undefined;
      const pluginMatch = (sm.plugins || []).find((p) => {
        const pl = p.toLowerCase();
        return gameEntriesByFile.has(pl) || gameEntriesByPlugin.has(pl);
      });
      const exactFileMatch = gameEntriesByFile.get(String(sm.fileName || '').toLowerCase());
      const idMatch = sm.modInternalId ? gameEntriesById.get(sm.modInternalId.toLowerCase()) : undefined;
      const keyMatch = gameEntriesByKey.get(normalizeAuditKey(sm.name || sm.fileName));
      const matchedGame =
        idMatch ||
        exactFileMatch ||
        (pluginMatch
          ? gameEntriesByFile.get(pluginMatch.toLowerCase()) || gameEntriesByPlugin.get(pluginMatch.toLowerCase())
          : undefined) ||
        keyMatch;

      if (matchedGame) matchedGameFiles.add(String(matchedGame.fileName || '').toLowerCase());

      const inManifest =
        manifestHealth.modNames.has(String(sm.fileName || '').toLowerCase()) ||
        (sm.plugins || []).some((p) => manifestHealth.fileNames.has(p.toLowerCase()));

      const effectiveMod = matchedGame || sm;
      if (effectiveMod.loader) loadersSeen.add(effectiveMod.loader);

      const disabledInGame = matchedGame ? !matchedGame.enabled : false;
      const missingInternalManifest = matchedGame?.hasManifest === false;
      const loadedInLog = matchedGame && !disabledInGame ? isConfirmedInLog(matchedGame) : false;

      let status = 'ok-present';
      if (!matchedGame) status = 'missing-in-game';
      else if (disabledInGame) status = 'disabled-in-game';
      else if (missingInternalManifest) status = 'broken-manifest';
      else if (loadedInLog === true) status = 'ok-loaded';
      else if (hasLogModData && loadedInLog === false && (gameId === 'minecraft' || gameId === 'stardewvalley')) {
        status = 'not-loaded-in-log';
      }

      entries.push({
        key: `st:${sm.fileName}`,
        name: (matchedGame && matchedGame.hasManifest !== false ? matchedGame.name : sm.name) || sm.name,
        version: effectiveMod.version || sm.version || '',
        fileName: matchedGame?.fileName || sm.fileName,
        modInternalId: effectiveMod.modInternalId || sm.modInternalId,
        loader: effectiveMod.loader || sm.loader,
        inVortexStaging: true,
        inGameFolder: Boolean(matchedGame),
        inDeploymentManifest: inManifest,
        loadedInLog,
        disabledInGame,
        missingInternalManifest,
        status,
        stagingPath: stagingFolderFull,
        gameFilePath: matchedGame && gameModsFolder ? path.join(gameModsFolder, matchedGame.fileName) : undefined,
        sizeBytes: effectiveMod.fileSizeBytes || sm.fileSizeBytes,
      });
    }

    for (const gm of gameScan.mods || []) {
      const fLower = String(gm.fileName || '').toLowerCase();
      if (matchedGameFiles.has(fLower)) continue;
      if (gm.loader) loadersSeen.add(gm.loader);

      const inManifest = manifestHealth.fileNames.has(fLower.replace(/\.disabled$/i, ''));
      const disabledInGame = !gm.enabled;
      const missingInternalManifest = gm.hasManifest === false;
      const loadedInLog = !disabledInGame ? isConfirmedInLog(gm) : false;

      let inferredName = gm.name;
      let inferredVersion = gm.version || '';
      let inferredId = gm.modInternalId;
      if (missingInternalManifest && gameId === 'stardewvalley') {
        const zipMatch = findMatchingDownloadZipForBrokenFolder(gameId, gm.fileName, gm.plugins);
        if (zipMatch) {
          if (zipMatch.name) inferredName = `${zipMatch.name} (${gm.fileName})`;
          if (zipMatch.version) inferredVersion = zipMatch.version;
          if (zipMatch.uniqueId) inferredId = zipMatch.uniqueId;
        }
      }

      let status = 'external-only';
      if (disabledInGame) status = 'disabled-in-game';
      else if (missingInternalManifest) status = 'broken-manifest';
      else if (loadedInLog === true) status = 'ok-loaded';
      else if (hasLogModData && loadedInLog === false && (gameId === 'minecraft' || gameId === 'stardewvalley')) {
        status = 'not-loaded-in-log';
      }

      entries.push({
        key: `ext:${gm.fileName}`,
        name: inferredName,
        version: inferredVersion,
        fileName: gm.fileName,
        modInternalId: inferredId,
        loader: gm.loader,
        inVortexStaging: false,
        inGameFolder: true,
        inDeploymentManifest: inManifest,
        loadedInLog,
        disabledInGame,
        missingInternalManifest,
        status,
        gameFilePath: gameModsFolder ? path.join(gameModsFolder, gm.fileName) : undefined,
        sizeBytes: gm.fileSizeBytes,
      });
    }

    const priority = {
      'missing-in-game': 0,
      'broken-manifest': 1,
      'not-loaded-in-log': 2,
      'disabled-in-game': 3,
      'external-only': 4,
      'ok-present': 5,
      'ok-loaded': 6,
    };
    entries.sort((a, b) => (priority[a.status] ?? 9) - (priority[b.status] ?? 9) || a.name.localeCompare(b.name));

    const summary = {
      total: entries.length,
      activeInGame: entries.filter(
        (e) => e.inGameFolder && !e.disabledInGame && !e.missingInternalManifest && e.status !== 'not-loaded-in-log',
      ).length,
      missingInGame: entries.filter((e) => e.status === 'missing-in-game').length,
      disabledInGame: entries.filter((e) => e.status === 'disabled-in-game').length,
      externalOnly: entries.filter((e) => !e.inVortexStaging && e.inGameFolder).length,
      brokenManifest: entries.filter((e) => e.status === 'broken-manifest').length,
      confirmedInLog: entries.filter((e) => e.loadedInLog === true).length,
    };

    const warnings = [];
    if (stagingPath && (stagingScan.mods?.length || 0) > 0 && manifestHealth.status === 'missing') {
      warnings.push(
        `Le fichier vortex.deployment.json est absent du dossier du jeu alors que Vortex contient ${stagingScan.mods.length} mod(s) en staging.`,
      );
    } else if (manifestHealth.status === 'corrupt') {
      warnings.push('Le manifeste vortex.deployment.json est corrompu ou illisible.');
    } else if (stagingPath && (stagingScan.mods?.length || 0) > 0 && manifestHealth.status === 'empty') {
      warnings.push(
        'Le manifeste vortex.deployment.json est vide (0 fichier déployé) — Vortex a probablement purgé ou perdu le suivi des mods.',
      );
    }
    if (summary.missingInGame > 0) {
      warnings.push(`${summary.missingInGame} mod(s) sont encore présents dans Vortex mais ABSENTS du dossier réel du jeu.`);
    }
    if (loadersSeen.has('fabric') && (loadersSeen.has('forge') || loadersSeen.has('neoforge'))) {
      warnings.push('Attention : mélange détecté entre mods Fabric et Forge/NeoForge dans le même dossier Minecraft !');
    }
    if (summary.brokenManifest > 0) {
      warnings.push(
        gameId === 'stardewvalley'
          ? `${summary.brokenManifest} dossier(s) dans Stardew Valley\\Mods n’ont plus de fichier manifest.json (ignorés par SMAPI) — cliquez sur « Réparer » pour restaurer les manifestes depuis Vortex ou vos archives !`
          : `${summary.brokenManifest} mod(s) semblent corrompus ou sans manifeste interne (manifest.json / fabric.mod.json / mods.toml).`,
      );
    }
    if (logInfo.skippedIssues && logInfo.skippedIssues.length > 0) {
      warnings.push(
        `SMAPI a ignoré ${logInfo.skippedIssues.length} mod(s) au dernier lancement (ex : ${logInfo.skippedIssues[0].slice(0, 120)}).`,
      );
    }

    return {
      ok: true,
      gameId,
      stagingPath: stagingPath || null,
      gameModsFolder: gameModsFolder || null,
      manifestPath: manifestPath || null,
      manifestStatus: manifestHealth.status,
      manifestModCount: manifestHealth.modCount,
      logPath: logInfo.logPath,
      logLoadedCount: logInfo.loadedIds.size + logInfo.loadedFiles.size + logInfo.loadedNames.size,
      logModLoader: logInfo.loader,
      summary,
      entries,
      warnings,
    };
  } catch (err) {
    return {
      ok: false,
      gameId: String(opts?.gameId || ''),
      manifestStatus: 'missing',
      manifestModCount: 0,
      logLoadedCount: 0,
      summary: { total: 0, activeInGame: 0, missingInGame: 0, disabledInGame: 0, externalOnly: 0, brokenManifest: 0, confirmedInLog: 0 },
      entries: [],
      warnings: [],
      error: err.message,
    };
  }
}

function handleCreateModSnapshot(opts) {
  try {
    const snap = createSnapshotInternal({
      gameId: opts?.gameId,
      label: opts?.label,
      stagingPath: opts?.stagingPath,
      gameModsFolder: opts?.gameModsFolder,
      includeModFiles: opts?.includeModFiles !== false,
    });
    return { ok: true, snapshot: snap };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function handleRestoreModSnapshot(opts) {
  try {
    const gameId = String(opts?.gameId || '').trim().toLowerCase();
    const snapshotId = String(opts?.snapshotId || '').trim();
    if (!SAFE_SNAPSHOT_ID_RE.test(snapshotId)) {
      return { ok: false, restoredFiles: 0, restoredManifests: 0, error: 'Identifiant de sauvegarde invalide.' };
    }
    const snapDir = path.join(getSnapshotsBaseDir(gameId), snapshotId);
    const metaPath = path.join(snapDir, 'snapshot.json');
    if (!fs.existsSync(metaPath)) {
      return { ok: false, restoredFiles: 0, restoredManifests: 0, error: 'Sauvegarde introuvable.' };
    }

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const targetDir = opts?.targetGameModsFolder || meta.gameModsFolder;
    let restoredFiles = 0;
    let restoredManifests = 0;

    const filesDir = path.join(snapDir, 'files');
    if (targetDir && fs.existsSync(filesDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
      restoredFiles = copyDirectoryRecursiveSafe(filesDir, targetDir, false);
    }

    const manifestsDir = path.join(snapDir, 'manifests');
    if (Array.isArray(meta.savedManifests) && fs.existsSync(manifestsDir)) {
      for (const m of meta.savedManifests) {
        const src = path.join(manifestsDir, path.basename(String(m.backupName || '')));
        const dst = m.originalPath;
        if (src && dst && fs.existsSync(src)) {
          try {
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(src, dst);
            restoredManifests += 1;
          } catch {}
        }
      }
    }

    return { ok: true, restoredFiles, restoredManifests, targetDir };
  } catch (err) {
    return { ok: false, restoredFiles: 0, restoredManifests: 0, error: err.message };
  }
}

function handleSyncMissingStagingToGame(opts) {
  const errors = [];
  let copiedCount = 0;
  let skippedCount = 0;
  try {
    const stagingPath = String(opts?.stagingPath || '').trim();
    const gameModsFolder = String(opts?.gameModsFolder || '').trim();
    const filterSet =
      Array.isArray(opts?.modNames) && opts.modNames.length > 0
        ? new Set(opts.modNames.map((n) => String(n).toLowerCase()))
        : null;

    if (!gameModsFolder) {
      return { ok: false, copiedCount: 0, skippedCount: 0, errors: ['Dossier mods du jeu non défini.'] };
    }
    fs.mkdirSync(gameModsFolder, { recursive: true });
    const isStardew = /stardew\s*valley/i.test(gameModsFolder) || /stardewvalley/i.test(stagingPath);

    const existingDirsByDll = new Map();
    for (const ge of fs.readdirSync(gameModsFolder, { withFileTypes: true })) {
      if (!ge.isDirectory()) continue;
      const gFull = path.join(gameModsFolder, ge.name);
      const { plugins } = collectFolderStats(gFull);
      for (const p of plugins) {
        if (p.toLowerCase().endsWith('.dll')) existingDirsByDll.set(p.toLowerCase(), gFull);
      }
    }

    const existingLower = new Set(
      fs.readdirSync(gameModsFolder).map((f) => f.replace(/\.disabled$/i, '').toLowerCase()),
    );

    if (stagingPath && fs.existsSync(stagingPath)) {
      for (const entry of fs.readdirSync(stagingPath, { withFileTypes: true })) {
        if (
          entry.name.startsWith('.') ||
          entry.name === '__folder_managed_by_vortex' ||
          entry.name === '_vortexlink_bisect_disabled' ||
          entry.name.toLowerCase().startsWith('vortex.deployment')
        ) {
          continue;
        }
        if (filterSet && !filterSet.has(entry.name.toLowerCase())) continue;

        const srcFull = path.join(stagingPath, entry.name);
        try {
          if (entry.isFile()) {
            if (existingLower.has(entry.name.toLowerCase())) {
              skippedCount += 1;
              continue;
            }
            fs.copyFileSync(srcFull, path.join(gameModsFolder, entry.name));
            existingLower.add(entry.name.toLowerCase());
            copiedCount += 1;
          } else if (entry.isDirectory()) {
            const directManifest = path.join(srcFull, 'manifest.json');
            if (isStardew && fs.existsSync(directManifest)) {
              const { plugins } = collectFolderStats(srcFull);
              const matchedByDll = plugins.map((p) => existingDirsByDll.get(p.toLowerCase())).find(Boolean);
              const targetDir = matchedByDll || path.join(gameModsFolder, entry.name);
              const restored = copyMissingFilesRecursiveSafe(srcFull, targetDir, true);
              if (restored > 0) copiedCount += 1;
              else skippedCount += 1;
              continue;
            }

            const children = fs
              .readdirSync(srcFull, { withFileTypes: true })
              .filter(
                (c) =>
                  !c.name.startsWith('.') &&
                  c.name.toLowerCase() !== 'meta.ini' &&
                  c.name.toLowerCase() !== '__folder_managed_by_vortex' &&
                  !c.name.toLowerCase().startsWith('vortex.deployment'),
              );

            const singleModsSub =
              children.length === 1 && children[0].isDirectory() && children[0].name.toLowerCase() === 'mods'
                ? path.join(srcFull, children[0].name)
                : null;
            const effectiveSrc = singleModsSub || srcFull;
            const effectiveChildren = fs
              .readdirSync(effectiveSrc, { withFileTypes: true })
              .filter(
                (c) =>
                  !c.name.startsWith('.') &&
                  c.name.toLowerCase() !== 'meta.ini' &&
                  c.name.toLowerCase() !== '__folder_managed_by_vortex' &&
                  !c.name.toLowerCase().startsWith('vortex.deployment'),
              );

            let modCopiedSomething = false;
            for (const child of effectiveChildren) {
              const cSrc = path.join(effectiveSrc, child.name);
              const cDst = path.join(gameModsFolder, child.name);
              if (child.isFile()) {
                if (existingLower.has(child.name.toLowerCase())) continue;
                fs.copyFileSync(cSrc, cDst);
                existingLower.add(child.name.toLowerCase());
                modCopiedSomething = true;
              } else if (child.isDirectory()) {
                let targetDir = cDst;
                if (!fs.existsSync(cDst) && isStardew) {
                  const { plugins } = collectFolderStats(cSrc);
                  const matchedByDll = plugins.map((p) => existingDirsByDll.get(p.toLowerCase())).find(Boolean);
                  if (matchedByDll) targetDir = matchedByDll;
                }
                const restored = copyMissingFilesRecursiveSafe(cSrc, targetDir, true);
                if (restored > 0) modCopiedSomething = true;
              }
            }
            if (modCopiedSomething) copiedCount += 1;
            else skippedCount += 1;
          }
        } catch (err) {
          errors.push(`${entry.name}: ${err.message}`);
        }
      }
    }

    if (isStardew) {
      for (const ge of fs.readdirSync(gameModsFolder, { withFileTypes: true })) {
        if (!ge.isDirectory()) continue;
        if (/^(__|\.(git|vs|vscode|idea|vortexlink|_)|_vortexlink)/i.test(ge.name)) continue;
        const gFull = path.join(gameModsFolder, ge.name);
        const existingManifests = findSmapiManifestsInDir(gFull, 2);
        if (existingManifests.some((m) => m.valid)) continue;

        const { plugins } = collectFolderStats(gFull);
        const zipMatch = findMatchingDownloadZipForBrokenFolder('stardewvalley', ge.name, plugins);
        if (zipMatch && zipMatch.manifestBuffer) {
          try {
            fs.writeFileSync(path.join(gFull, 'manifest.json'), zipMatch.manifestBuffer);
            copiedCount += 1;
          } catch (err) {
            errors.push(`${ge.name} (manifest.json): ${err.message}`);
          }
        }
      }
    }

    return { ok: true, copiedCount, skippedCount, errors };
  } catch (err) {
    return { ok: false, copiedCount, skippedCount, errors: [err.message] };
  }
}

async function handlePickModFilesForSafeUpdate() {
  try {
    if (vortexContextRef?.api?.selectFile) {
      const picked = await vortexContextRef.api.selectFile({
        title: 'Sélectionner les nouveaux fichiers de mods à installer en sécurité',
        filters: [
          {
            name: 'Archives & fichiers de mods',
            extensions: ['zip', 'jar', '7z', 'rar', 'pak', 'archive', 'package', 'ts4script', 'dll', 'esp', 'esm', 'esl', 'tmod'],
          },
          { name: 'Tous les fichiers', extensions: ['*'] },
        ],
      });
      if (Array.isArray(picked) && picked.length > 0) {
        const valid = picked.filter((f) => typeof f === 'string' && fs.existsSync(f));
        if (valid.length > 0) return { ok: true, files: valid };
      } else if (typeof picked === 'string' && picked.trim() && fs.existsSync(picked.trim())) {
        return { ok: true, files: [picked.trim()] };
      }
    }
  } catch {}
  return { ok: false, files: [] };
}

function handleSafeUpdateModsInFolder(opts) {
  const updated = [];
  const errors = [];
  try {
    const gameId = String(opts?.gameId || '').trim().toLowerCase();
    const gameModsFolder = String(opts?.gameModsFolder || '').trim();
    const sourceFiles = Array.isArray(opts?.sourceFiles) ? opts.sourceFiles : [];
    if (!gameModsFolder || !fs.existsSync(gameModsFolder)) {
      return { ok: false, updated, errors: ['Dossier mods du jeu introuvable.'] };
    }
    if (sourceFiles.length === 0) {
      return { ok: false, updated, errors: ['Aucun fichier sélectionné.'] };
    }

    let snapshotId;
    try {
      const snap = createSnapshotInternal({
        gameId,
        label: `Auto avant MàJ (${sourceFiles.length} mod${sourceFiles.length > 1 ? 's' : ''})`,
        stagingPath: opts?.stagingPath,
        gameModsFolder,
        includeModFiles: true,
      });
      snapshotId = snap.id;
    } catch {}

    const isStardew = gameId === 'stardewvalley' || /stardew\s*valley/i.test(gameModsFolder);
    const getExistingMods = () =>
      scanStagingDirectory(gameModsFolder, gameId, gameId, { origin: 'external' }).mods || [];

    for (const srcPath of sourceFiles) {
      const cleanedSrc = String(srcPath || '').trim();
      if (!cleanedSrc || !fs.existsSync(cleanedSrc) || !fs.statSync(cleanedSrc).isFile()) {
        errors.push(`Fichier introuvable : ${cleanedSrc}`);
        continue;
      }

      const fileName = path.basename(cleanedSrc);
      const isJar = /\.jar$/i.test(fileName);
      const isZip = /\.zip$/i.test(fileName);
      const parsed = parseFolderName(fileName);

      if (isZip) {
        const zipData = readZipDirectoryEntriesFromFile(cleanedSrc);
        const hasManifestInside = Boolean(
          zipData?.entries?.some(
            (e) => !e.isDir && (e.lowerName === 'manifest.json' || e.lowerName.endsWith('/manifest.json')),
          ),
        );

        if (isStardew || hasManifestInside) {
          if (!zipData) {
            errors.push(`${fileName} : archive .zip invalide ou corrompue (ignoré).`);
            continue;
          }
          const tempExtractDir = path.join(
            os.tmpdir(),
            `vortexlink_safe_upd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          );
          try {
            fs.mkdirSync(tempExtractDir, { recursive: true });
            const extractedCount = extractZipBufferSafely(zipData.buf, tempExtractDir);
            if (extractedCount === 0) {
              errors.push(`${fileName} : aucun fichier extrait.`);
              continue;
            }

            const topEntries = fs
              .readdirSync(tempExtractDir, { withFileTypes: true })
              .filter((e) => !e.name.startsWith('__MACOSX') && e.name !== '.DS_Store');

            const installUnits = [];
            const directManifest = path.join(tempExtractDir, 'manifest.json');
            if (fs.existsSync(directManifest)) {
              const mMeta = readModMetadataFiles(tempExtractDir);
              const safeFolderName = (mMeta.name || parsed.name || fileName.replace(/\.zip$/i, ''))
                .replace(/[<>:"/\\|?*]+/g, ' ')
                .trim();
              installUnits.push({
                srcDir: tempExtractDir,
                targetName: safeFolderName || 'UpdatedMod',
                manifests: [{ filePath: directManifest, valid: true, meta: mMeta }],
              });
            } else if (
              topEntries.length === 1 &&
              topEntries[0].isDirectory() &&
              topEntries[0].name.toLowerCase() === 'mods'
            ) {
              const innerDir = path.join(tempExtractDir, topEntries[0].name);
              for (const sub of fs.readdirSync(innerDir, { withFileTypes: true })) {
                if (!sub.isDirectory()) continue;
                const subFull = path.join(innerDir, sub.name);
                installUnits.push({
                  srcDir: subFull,
                  targetName: sub.name,
                  manifests: findSmapiManifestsInDir(subFull, 2),
                });
              }
            } else {
              for (const top of topEntries) {
                if (!top.isDirectory()) continue;
                const topFull = path.join(tempExtractDir, top.name);
                installUnits.push({
                  srcDir: topFull,
                  targetName: top.name,
                  manifests: findSmapiManifestsInDir(topFull, 2),
                });
              }
            }

            if (installUnits.length === 0) {
              errors.push(`${fileName} : aucun dossier de mod trouvé dans l'archive .zip.`);
              continue;
            }

            const existingMods = getExistingMods();
            for (const unit of installUnits) {
              const primaryMeta = unit.manifests.find((m) => m.valid)?.meta || {};
              const unitIds = new Set(unit.manifests.map((m) => m.meta?.modInternalId?.toLowerCase()).filter(Boolean));
              const unitDlls = new Set(
                collectFolderStats(unit.srcDir)
                  .plugins.map((p) => p.toLowerCase())
                  .filter((p) => p.endsWith('.dll')),
              );
              const unitNorm = normalizeAuditKey(primaryMeta.name || unit.targetName);

              let replacedOldFile;
              const preservedConfigs = new Map();
              for (const oldMod of existingMods) {
                const oldFull = path.join(gameModsFolder, oldMod.fileName);
                if (!fs.existsSync(oldFull) || !fs.statSync(oldFull).isDirectory()) continue;
                const sameId = oldMod.modInternalId && unitIds.has(oldMod.modInternalId.toLowerCase());
                const sameDll =
                  unitDlls.size > 0 &&
                  Array.isArray(oldMod.plugins) &&
                  oldMod.plugins.some((p) => unitDlls.has(p.toLowerCase()));
                const sameFolder = oldMod.fileName.replace(/^\./, '').toLowerCase() === unit.targetName.toLowerCase();
                const oldNorm = normalizeAuditKey(oldMod.name || oldMod.fileName);
                const sameNorm = unitNorm.length >= 4 && oldNorm === unitNorm;

                if (sameId || sameDll || sameFolder || sameNorm) {
                  const saveConfigs = (dir, rel = '') => {
                    try {
                      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                        const subRel = rel ? path.join(rel, e.name) : e.name;
                        const fullP = path.join(dir, e.name);
                        if (e.isFile() && e.name.toLowerCase() === 'config.json') {
                          preservedConfigs.set(subRel, fs.readFileSync(fullP));
                        } else if (e.isDirectory()) {
                          saveConfigs(fullP, subRel);
                        }
                      }
                    } catch {}
                  };
                  saveConfigs(oldFull);
                  fs.rmSync(oldFull, { recursive: true, force: true });
                  replacedOldFile = oldMod.fileName;
                }
              }

              const destFolder = path.join(gameModsFolder, unit.targetName);
              copyDirectoryRecursiveSafe(unit.srcDir, destFolder, true);
              for (const [relCfg, buf] of preservedConfigs.entries()) {
                const cfgDst = path.join(destFolder, relCfg);
                if (fs.existsSync(path.dirname(cfgDst))) {
                  try { fs.writeFileSync(cfgDst, buf); } catch {}
                }
              }

              updated.push({
                fileName: unit.targetName,
                modName: primaryMeta.name || unit.targetName,
                version: primaryMeta.version || parsed.version || '',
                replacedOldFile,
                loader: unit.manifests.some((m) => m.valid) ? 'smapi' : undefined,
                hasManifest: unit.manifests.some((m) => m.valid),
              });
            }
          } finally {
            try { fs.rmSync(tempExtractDir, { recursive: true, force: true }); } catch {}
          }
          continue;
        }
      }

      let jarMeta = null;
      if (isJar) {
        jarMeta = readJarModManifest(cleanedSrc);
        if (!jarMeta.isZipValid) {
          errors.push(`${fileName} : archive .jar invalide ou corrompue (ignoré pour protéger le jeu).`);
          continue;
        }
      }

      const newModName = jarMeta?.name || parsed.name || fileName;
      const newVersion = jarMeta?.version || parsed.version || '';
      const newInternalId = jarMeta?.modInternalId?.toLowerCase();
      const newNormKey = normalizeAuditKey(newModName || fileName);

      const existingMods = getExistingMods();
      let replacedOldFile;
      for (const oldMod of existingMods) {
        const oldFile = oldMod.fileName;
        if (!oldFile || oldFile.toLowerCase() === fileName.toLowerCase()) continue;
        const sameId =
          newInternalId && oldMod.modInternalId && oldMod.modInternalId.toLowerCase() === newInternalId;
        const oldNormKey = normalizeAuditKey(oldMod.name || oldFile);
        const sameNorm = newNormKey.length >= 4 && oldNormKey === newNormKey;
        if (sameId || sameNorm) {
          const oldFull = path.join(gameModsFolder, oldFile);
          try {
            if (fs.existsSync(oldFull) && fs.statSync(oldFull).isFile()) {
              fs.unlinkSync(oldFull);
              replacedOldFile = oldFile;
            }
          } catch (err) {
            errors.push(`Impossible de retirer l'ancienne version ${oldFile}: ${err.message}`);
          }
        }
      }

      const destPath = path.join(gameModsFolder, fileName);
      try {
        fs.copyFileSync(cleanedSrc, destPath);
        updated.push({
          fileName,
          modName: newModName,
          version: newVersion,
          replacedOldFile,
          loader: jarMeta?.loader,
          hasManifest: isJar ? Boolean(jarMeta?.hasManifest) : true,
        });
      } catch (err) {
        errors.push(`${fileName}: ${err.message}`);
      }
    }

    return { ok: updated.length > 0, snapshotId, updated, errors };
  } catch (err) {
    return { ok: false, updated, errors: [err.message] };
  }
}

// ── RPC Dispatcher for Local UI Bridge ───────────────────────────────────────
async function handleRpcCall(method, args = []) {
  switch (method) {
    case 'discoverVortexGames': {
      const gamesMap = new Map();
      const state = getLiveVortexState();
      const activeGameId = state ? getActiveVortexGameId(state) : null;
      const persistentMods = state?.persistent?.mods || {};
      const discovered = state?.settings?.gameMode?.discovered || {};
      const configuredPaths = state?.settings?.mods?.paths || {};

      const candidateGameIds = new Set();
      if (activeGameId) candidateGameIds.add(activeGameId);
      for (const gid of Object.keys(persistentMods)) candidateGameIds.add(gid.toLowerCase());
      for (const gid of Object.keys(configuredPaths)) candidateGameIds.add(gid.toLowerCase());
      for (const [gid, info] of Object.entries(discovered)) {
        if (info && (info.path || info.hidden === false)) {
          candidateGameIds.add(gid.toLowerCase());
        }
      }

      for (const gid of candidateGameIds) {
        if (!gid || VORTEX_INTERNAL_DIRS.has(gid)) continue;
        const reduxKey = findMatchingObjectKey(persistentMods, [gid]);
        const reduxModsObj = reduxKey ? persistentMods[reduxKey] : null;
        const reduxCount =
          reduxModsObj && typeof reduxModsObj === 'object'
            ? Object.values(reduxModsObj).filter((m) => m && (m.state === 'installed' || m.installationPath)).length
            : 0;
        const staging = findStagingFolderForGame(gid, gid);
        const ext = discoverExternalFoldersForGame(gid);
        const isManagedInVortex = Boolean(
          reduxCount > 0 ||
            staging ||
            gid === activeGameId ||
            discovered[gid]?.path ||
            findMatchingObjectKey(discovered, [gid]),
        );
        if (!isManagedInVortex && ext.length === 0) continue;

        let modCount = reduxCount;
        if (modCount === 0 && staging) {
          modCount = (scanStagingDirectory(staging, gid, gid).mods || []).length;
        }
        gamesMap.set(gid, {
          gameId: gid,
          stagingPath: staging || (reduxCount > 0 ? `Vortex (${reduxKey || gid})` : undefined),
          modCount,
          origin:
            (staging || reduxCount > 0) && ext.length > 0
              ? 'both'
              : staging || reduxCount > 0
                ? 'vortex'
                : 'external',
          externalFolders: ext.map((f) => f.path),
        });
      }

      // Also scan Vortex userData root as disk fallback
      const vortexRoot = getVortexUserDataDir();
      if (fs.existsSync(vortexRoot)) {
        try {
          for (const d of fs.readdirSync(vortexRoot, { withFileTypes: true })) {
            if (!d.isDirectory() || VORTEX_INTERNAL_DIRS.has(d.name.toLowerCase())) continue;
            const modsDir = path.join(vortexRoot, d.name, 'mods');
            const lower = d.name.toLowerCase();
            if (isExistingDir(modsDir) && !gamesMap.has(lower)) {
              const res = scanStagingDirectory(modsDir, d.name, d.name);
              gamesMap.set(lower, {
                gameId: lower,
                stagingPath: modsDir,
                modCount: (res.mods || []).length,
                origin: 'vortex',
              });
            }
          }
        } catch {}
      }

      const games = Array.from(gamesMap.values()).sort((a, b) => {
        if (activeGameId && a.gameId === activeGameId && b.gameId !== activeGameId) return -1;
        if (activeGameId && b.gameId === activeGameId && a.gameId !== activeGameId) return 1;
        return (b.modCount || 0) - (a.modCount || 0);
      });

      return { ok: true, vortexRoot, activeGameId: activeGameId || undefined, games };
    }
    case 'discoverExternalModFolders':
      return { ok: true, folders: discoverExternalFoldersForGame(args[0]) };
    case 'scanVortexGame': {
      // 1. Read directly from Vortex's live Redux state (exact enabled state, versions, Nexus IDs, any custom drive!)
      const reduxRes = scanModsFromVortexReduxState(args[0], args[1]);
      if (reduxRes && reduxRes.ok && (reduxRes.mods.length > 0 || isExistingDir(reduxRes.stagingPath))) {
        return reduxRes;
      }
      // 2. Fallback to staging directory scan on disk
      const staging = findStagingFolderForGame(args[0], args[1]);
      if (!staging) {
        if (reduxRes && reduxRes.ok) return reduxRes;
        return { ok: false, error: `Dossier Vortex introuvable pour ${args[0]}` };
      }
      return scanStagingDirectory(staging, args[0], args[1], { origin: 'vortex' });
    }
    case 'scanCustomPath': {
      const target = String(args[0] || '').trim();
      const virtualMatch = target.match(/^Vortex \(([^)]+)\)$/i);
      if (virtualMatch) {
        const reduxRes = scanModsFromVortexReduxState(virtualMatch[1], virtualMatch[1]);
        if (reduxRes && reduxRes.ok) return reduxRes;
      }
      return scanStagingDirectory(target, undefined, undefined, { origin: 'vortex' });
    }
    case 'scanExternalFolder':
      return scanStagingDirectory(String(args[0] || '').trim(), args[1], args[1], { origin: 'external' });
    case 'pickVortexFolder': {
      try {
        if (vortexContextRef?.api?.selectDir) {
          const picked = await vortexContextRef.api.selectDir({});
          return typeof picked === 'string' && picked.trim() ? picked.trim() : null;
        }
      } catch {}
      return null;
    }
    case 'pickLocalModArchive': {
      try {
        if (vortexContextRef?.api?.selectFile) {
          const picked = await vortexContextRef.api.selectFile({
            filters: [{ name: 'Mod Archives', extensions: ['zip', '7z', 'rar', 'jar', 'pak'] }],
          });
          if (typeof picked === 'string' && picked.trim() && fs.existsSync(picked)) {
            const st = fs.statSync(picked);
            const fileName = path.basename(picked);
            const parsed = parseFolderName(fileName);
            return {
              ok: true,
              filePath: picked,
              fileName,
              sizeBytes: st.size,
              modName: parsed.name,
              version: parsed.version || '',
              nexusModId: parsed.nexusModId,
            };
          }
        }
      } catch {}
      return { ok: false };
    }
    case 'deleteModFromDisk':
      return handleDeleteMod(args[0]);
    case 'toggleExternalModEnabled': {
      const opts = args[0] || {};
      const filePath = String(opts.filePath || '').trim();
      const enable = Boolean(opts.enable);
      if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: 'Fichier introuvable.' };
      const st = fs.statSync(filePath);
      const dir = path.dirname(filePath);
      const base = path.basename(filePath);
      if (st.isDirectory() && (/stardew\s*valley/i.test(filePath) || fs.existsSync(path.join(filePath, 'manifest.json')) || base.startsWith('.'))) {
        const isDot = base.startsWith('.');
        if (enable && !isDot) return { ok: true, newPath: filePath };
        if (!enable && isDot) return { ok: true, newPath: filePath };
        const newPath = path.join(dir, enable ? base.slice(1) : `.${base}`);
        fs.renameSync(filePath, newPath);
        return { ok: true, newPath };
      }
      const isDis = /\.disabled$/i.test(filePath);
      if (enable && !isDis) return { ok: true, newPath: filePath };
      if (!enable && isDis) return { ok: true, newPath: filePath };
      const newPath = enable ? filePath.replace(/\.disabled$/i, '') : `${filePath}.disabled`;
      fs.renameSync(filePath, newPath);
      return { ok: true, newPath };
    }
    case 'openFolderInExplorer': {
      const p = String(args[0] || '').trim();
      if (!p || !fs.existsSync(p)) return { ok: false };
      const api = getVortexApiHelpers();
      if (api?.util?.opn) {
        api.util.opn(p).catch(() => {});
      } else {
        execFile('explorer.exe', [p], () => {});
      }
      return { ok: true };
    }
    case 'openVortexDownloadsFolder': {
      const dlDir = findDownloadsFolderForGame(args[0], args[1]);
      execFile('explorer.exe', [dlDir], () => {});
      return { ok: true, path: dlDir };
    }
    case 'receiveModBegin': {
      const opts = args[0] || {};
      const dlDir = findDownloadsFolderForGame(opts.gameId, opts.nexusDomain);
      const safeName = path.basename(String(opts.archiveName || 'mod.zip')).replace(/[^a-zA-Z0-9._ -]/g, '_');
      const finalPath = path.join(dlDir, safeName);
      const partPath = `${finalPath}.vortexlink.part`;
      fs.writeFileSync(partPath, Buffer.alloc(0));
      activeP2PReceives.set(opts.transferId, { partPath, finalPath, downloadsDir: dlDir, bytesWritten: 0 });
      return { ok: true, downloadsDir: dlDir, finalName: safeName };
    }
    case 'receiveModChunk': {
      const rec = activeP2PReceives.get(args[0]?.transferId);
      if (!rec) return { ok: false, error: 'Transfert introuvable' };
      const buf = Buffer.from(String(args[0]?.dataBase64 || ''), 'base64');
      fs.appendFileSync(rec.partPath, buf);
      rec.bytesWritten += buf.length;
      return { ok: true, bytesWritten: rec.bytesWritten };
    }
    case 'receiveModFinish': {
      const rec = activeP2PReceives.get(args[0]?.transferId);
      if (!rec) return { ok: false, error: 'Transfert introuvable' };
      activeP2PReceives.delete(args[0].transferId);
      const downloadedAt =
        typeof args[0]?.downloadedAt === 'number' && args[0].downloadedAt > 0 ? args[0].downloadedAt : undefined;
      if (downloadedAt) {
        try {
          const dt = new Date(downloadedAt);
          fs.utimesSync(rec.partPath, dt, dt);
        } catch {}
      }
      if (fs.existsSync(rec.finalPath)) {
        try { fs.unlinkSync(rec.finalPath); } catch {}
      }
      let targetPath = rec.finalPath;
      if (fs.existsSync(targetPath)) {
        const ext = path.extname(rec.finalPath);
        const base = rec.finalPath.slice(0, -ext.length);
        targetPath = `${base}-${Date.now()}${ext}`;
      }
      await safeMoveFileAsync(rec.partPath, targetPath);
      return { ok: true, savedPath: targetPath, downloadsDir: rec.downloadsDir };
    }
    case 'receiveModAbort': {
      const rec = activeP2PReceives.get(args[0]);
      if (rec) {
        activeP2PReceives.delete(args[0]);
        try { if (fs.existsSync(rec.partPath)) fs.unlinkSync(rec.partPath); } catch {}
      }
      return { ok: true };
    }
    case 'listRecentVortexDownloads': {
      const dlDir = findDownloadsFolderForGame(args[0], args[1]);
      if (!fs.existsSync(dlDir)) return { ok: true, downloadsDir: dlDir, files: [] };
      const files = fs
        .readdirSync(dlDir, { withFileTypes: true })
        .filter((f) => f.isFile() && /\.(zip|7z|rar|jar|pak|package|ts4script|tmod)$/i.test(f.name))
        .map((f) => {
          const fp = path.join(dlDir, f.name);
          const st = fs.statSync(fp);
          const parsed = parseFolderName(f.name);
          return {
            filePath: fp,
            fileName: f.name,
            sizeBytes: st.size,
            mtimeMs: Math.round(st.mtimeMs),
            modName: parsed.name,
            version: parsed.version || '',
            nexusModId: parsed.nexusModId,
            gameId: args[0],
          };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, 40);
      return { ok: true, downloadsDir: dlDir, files };
    }
    case 'packageModForP2P':
      return handlePackageModForP2P(args[0]);
    case 'copyFileToVortexDownloads':
      return handleCopyFileToVortexDownloads(args[0]);
    case 'startWatchVortexDownloads':
      return handleStartWatchVortexDownloads(args[0], args[1]);
    case 'stopWatchVortexDownloads':
      stopDownloadsWatcher();
      return { ok: true };
    case 'pollWatchedDownloads':
      return handlePollWatchedDownloads();
    case 'packageLocalFileForP2P': {
      const opts = args[0] || {};
      const transferId = String(opts.transferId || '').replace(/[^a-z0-9_-]/gi, '');
      if (!transferId || !opts.filePath || !fs.existsSync(opts.filePath)) return { ok: false, error: 'Fichier introuvable.' };
      const st = fs.statSync(opts.filePath);
      cleanupP2PPackageEntry(transferId);
      activeP2PPackages.set(transferId, { filePath: opts.filePath, temp: false });
      return {
        ok: true,
        archiveName: sanitizeArchiveFileName(path.basename(opts.filePath), 'mod.zip'),
        sizeBytes: st.size,
        downloadedAt: Math.round(st.mtimeMs),
        source: 'local-file',
      };
    }
    case 'readP2PChunk': {
      const rec = activeP2PPackages.get(String(args[0]?.transferId || '').replace(/[^a-z0-9_-]/gi, ''));
      if (!rec || !fs.existsSync(rec.filePath)) return { ok: false, error: 'Archive introuvable.' };
      const fd = fs.openSync(rec.filePath, 'r');
      try {
        const len = Math.min(Number(args[0]?.length) || 65536, 512 * 1024);
        const offset = Number(args[0]?.offset) || 0;
        const buf = Buffer.allocUnsafe(len);
        const bytesRead = fs.readSync(fd, buf, 0, len, offset);
        return { ok: true, bytesRead, dataBase64: buf.subarray(0, bytesRead).toString('base64') };
      } finally {
        fs.closeSync(fd);
      }
    }
    case 'cleanupP2PPackage': {
      cleanupP2PPackageEntry(String(args[0] || '').replace(/[^a-z0-9_-]/gi, ''));
      return { ok: true };
    }
    case 'detectGameExe':
      return handleDetectGameExe(args[0], args[1]);
    case 'pickGameExe':
      return handlePickGameExe();
    case 'runGameLaunchTest':
      return handleRunGameLaunchTest(args[0]);
    case 'stopGameProcess':
      return handleStopGameProcess(args[0]);
    case 'bisectPrepare':
      return handleBisectPrepare(args[0], args[1], args[2]);
    case 'bisectSetActiveMods':
      return handleBisectSetActiveMods(args[0], args[1], args[2], args[3]);
    case 'bisectRestoreAllMods':
      return handleBisectRestoreAllMods(args[0], args[1]);
    case 'autoDownloadSyncPack':
      return handleAutoDownloadSyncPack(args[0]);
    case 'auditInGameMods':
      return handleAuditInGameMods(args[0]);
    case 'createModSnapshot':
      return handleCreateModSnapshot(args[0]);
    case 'restoreModSnapshot':
      return handleRestoreModSnapshot(args[0]);
    case 'syncMissingStagingToGame':
      return handleSyncMissingStagingToGame(args[0]);
    case 'pickModFilesForSafeUpdate':
      return handlePickModFilesForSafeUpdate();
    case 'safeUpdateModsInFolder':
      return handleSafeUpdateModsInFolder(args[0]);
    case 'listModSnapshots': {
      const dir = getSnapshotsBaseDir(args[0]);
      if (!fs.existsSync(dir)) return { ok: true, snapshots: [] };
      const snaps = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const metaPath = path.join(dir, entry.name, 'snapshot.json');
        if (fs.existsSync(metaPath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            snaps.push({
              id: parsed.id || entry.name,
              gameId: parsed.gameId || args[0],
              label: parsed.label || entry.name,
              createdAt: parsed.createdAt || 0,
              modCount: parsed.modCount || 0,
              includesFiles: Boolean(parsed.includesFiles),
              manifestCount: parsed.manifestCount || 0,
              totalSizeBytes: parsed.totalSizeBytes || 0,
              gameModsFolder: parsed.gameModsFolder,
              stagingPath: parsed.stagingPath,
            });
          } catch {}
        }
      }
      snaps.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return { ok: true, snapshots: snaps };
    }
    case 'deleteModSnapshot': {
      const id = String(args[0]?.snapshotId || '').trim();
      if (!SAFE_SNAPSHOT_ID_RE.test(id)) return { ok: false };
      const dir = path.join(getSnapshotsBaseDir(args[0]?.gameId), id);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      return { ok: true };
    }
    case 'showNativeNotification': {
      try {
        vortexContextRef?.api?.sendNotification?.({
          type: 'info',
          title: String(args[0]?.title || 'VortexLink'),
          message: String(args[0]?.body || ''),
          displayMS: 4500,
        });
      } catch {}
      return { ok: true };
    }
    case 'getAppVersion':
      return { version: APP_VERSION, isPortable: false, isVortexExtension: true };
    case 'checkAppUpdate':
      return checkExtensionUpdate(args[0]);
    case 'downloadAndInstallUpdate':
      return downloadAndInstallExtensionUpdate(args[0]);
    default:
      return { ok: false, error: `Méthode non disponible dans l’extension : ${method}` };
  }
}

// ── Persistent PC Storage (%APPDATA%\VortexLink\extension-storage.json) ──────
const PREFERRED_BRIDGE_PORTS = [47831, 47832, 47833, 47834, 47835, 0];
let persistedStorageCache = null;

function getExtensionStoragePath() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'VortexLink', 'extension-storage.json');
}

function readPersistedStorage() {
  if (persistedStorageCache) return persistedStorageCache;
  const filePath = getExtensionStoragePath();
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof k === 'string' && typeof v === 'string') {
            clean[k] = v;
          }
        }
        persistedStorageCache = clean;
        return persistedStorageCache;
      }
    }
  } catch {
    // Corrupted or unreadable storage file -> start fresh
  }
  persistedStorageCache = {};
  return persistedStorageCache;
}

function writePersistedStorage(nextMap) {
  persistedStorageCache = nextMap;
  const filePath = getExtensionStoragePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextMap), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function verifyBridgeRequestToken(req) {
  const provided = String(req.headers['x-vlext-token'] || '').trim();
  if (!provided) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(bridgeSessionToken).digest();
  return crypto.timingSafeEqual(a, b);
}

// ── Local Loopback Server (127.0.0.1 only, stable port + token-authenticated) ─
function ensureBridgeServer() {
  return new Promise((resolve, reject) => {
    if (bridgeServer && bridgePort > 0) {
      resolve(bridgePort);
      return;
    }

    const requestHandler = (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

      if (reqUrl.pathname === '/vlext-storage') {
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }
        if (!verifyBridgeRequestToken(req)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify({ ok: true, data: readPersistedStorage() }));
          return;
        }
        if (req.method === 'POST') {
          const chunks = [];
          let totalLen = 0;
          let aborted = false;
          req.on('data', (c) => {
            totalLen += c.length;
            if (totalLen > 25 * 1024 * 1024) {
              aborted = true;
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
              req.destroy();
              return;
            }
            chunks.push(c);
          });
          req.on('end', () => {
            if (aborted) return;
            try {
              const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
              const current = payload.clear ? {} : { ...readPersistedStorage() };
              if (Array.isArray(payload.remove)) {
                for (const key of payload.remove) {
                  if (typeof key === 'string') delete current[key];
                }
              }
              if (payload.set && typeof payload.set === 'object' && !Array.isArray(payload.set)) {
                for (const [k, v] of Object.entries(payload.set)) {
                  if (typeof k === 'string' && k.length <= 160 && typeof v === 'string') {
                    current[k] = v;
                  }
                }
              }
              writePersistedStorage(current);
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          });
          return;
        }
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
        return;
      }

      if (reqUrl.pathname === '/vlext-rpc') {
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
          return;
        }
        if (!verifyBridgeRequestToken(req)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
          return;
        }

        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', async () => {
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
            const result = await handleRpcCall(String(payload.method || ''), Array.isArray(payload.args) ? payload.args : []);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: err.message }));
          }
        });
        return;
      }

      // Serve bundled static React UI from ./ui/
      let relPath = decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname);
      relPath = relPath.replace(/^\/+/, '');
      const candidate = path.resolve(UI_DIR, relPath);
      const resolvedUiDir = path.resolve(UI_DIR);
      let fileToServe =
        candidate.startsWith(resolvedUiDir + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(resolvedUiDir, 'index.html');

      if (!fs.existsSync(fileToServe)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('VortexLink UI files missing in extension/ui.');
        return;
      }
      const ext = path.extname(fileToServe).toLowerCase();
      if (ext === '.html') {
        try {
          const htmlRaw = fs.readFileSync(fileToServe, 'utf8');
          const bootPayload = JSON.stringify({
            token: bridgeSessionToken,
            lang: getVortexLang(),
            serverUrl: DEFAULT_SERVER_URL,
          }).replace(/</g, '\\u003c');
          const bootScript = `<script>window.__VLEXT_BOOT__=${bootPayload};</script>`;
          const injected = htmlRaw.includes('</head>')
            ? htmlRaw.replace('</head>', `${bootScript}</head>`)
            : `${bootScript}${htmlRaw}`;
          res.writeHead(200, {
            'Content-Type': MIME_TYPES['.html'],
            'Cache-Control': 'no-store',
          });
          res.end(injected);
          return;
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`Failed to load UI: ${err.message}`);
          return;
        }
      }
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(fileToServe).pipe(res);
    };

    const tryBindPort = (index) => {
      const targetPort = PREFERRED_BRIDGE_PORTS[index] ?? 0;
      const server = http.createServer(requestHandler);
      server.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE' && index + 1 < PREFERRED_BRIDGE_PORTS.length) {
          tryBindPort(index + 1);
          return;
        }
        reject(err);
      });
      server.listen(targetPort, '127.0.0.1', () => {
        const addr = server.address();
        bridgeServer = server;
        bridgePort = typeof addr === 'object' && addr ? addr.port : targetPort;
        resolve(bridgePort);
      });
    };

    tryBindPort(0);
  });
}

async function openVortexLinkInExternalBrowser() {
  const s = getExtStrings();
  try {
    const port = await ensureBridgeServer();
    const url = `http://127.0.0.1:${port}/`;
    const api = getVortexApiHelpers();
    if (api?.util?.opn) {
      await api.util.opn(url);
    } else {
      execFile('cmd.exe', ['/c', 'start', '""', url], { windowsHide: true }, () => {});
    }
  } catch (err) {
    try {
      vortexContextRef?.api?.sendNotification?.({
        type: 'error',
        title: 'VortexLink',
        message: s.openError(err.message),
      });
    } catch {}
  }
}

// ── Vortex Extension Entry Point ─────────────────────────────────────────────
function main(context) {
  vortexContextRef = context;
  let mainPageRegistered = false;

  const focusOrOpenVortexLink = () => {
    if (mainPageRegistered && context?.api?.events?.emit) {
      try {
        context.api.events.emit('show-main-page', 'vortexlink-main-page');
        return;
      } catch {
        // Fall back to external browser if navigation event fails
      }
    }
    void openVortexLinkInExternalBrowser();
  };

  // 1. Top global toolbar icon (switches directly to VortexLink inside Vortex)
  context.registerAction('global-icons', 90, 'cloud-upload', {}, 'VortexLink', () => {
    focusOrOpenVortexLink();
  });

  // 2. Mods page toolbar button (switches directly to VortexLink inside Vortex)
  context.registerAction('mod-icons', 90, 'cloud-upload', {}, 'VortexLink', () => {
    focusOrOpenVortexLink();
  });

  // 3. Embedded VortexLink Main Page directly inside Vortex's window
  try {
    const React = require('react');
    const vortexApi = getVortexApiHelpers();
    const MainPage = vortexApi?.MainPage || null;

    const VortexLinkPanel = () => {
      const [iframeUrl, setIframeUrl] = React.useState('');
      const [bootError, setBootError] = React.useState('');
      const [frameKey, setFrameKey] = React.useState(0);
      const [updMsg, setUpdMsg] = React.useState('');
      const [updTone, setUpdTone] = React.useState('info');
      const [checking, setChecking] = React.useState(false);
      const s = getExtStrings();

      const startEmbeddedBridge = React.useCallback(() => {
        setBootError('');
        ensureBridgeServer()
          .then((port) => {
            setIframeUrl(`http://127.0.0.1:${port}/`);
          })
          .catch((err) => {
            setBootError(err?.message || 'Unable to start local VortexLink bridge.');
          });
      }, []);

      React.useEffect(() => {
        startEmbeddedBridge();
      }, [startEmbeddedBridge]);

      const handleCheck = async () => {
        const cur = getExtStrings();
        setChecking(true);
        setUpdTone('info');
        setUpdMsg(cur.checkingMsg);
        const res = await checkExtensionUpdate(DEFAULT_SERVER_URL);
        setChecking(false);
        if (!res.ok) {
          setUpdTone('warn');
          setUpdMsg(res.error || cur.updateUnavailable);
        } else if (res.updateAvailable && res.latest) {
          setUpdTone('info');
          setUpdMsg(cur.updateFoundInstalling(res.latest.version));
          const inst = await downloadAndInstallExtensionUpdate({
            serverUrl: DEFAULT_SERVER_URL,
            expectedSha256: res.latest.sha256,
          });
          setUpdTone(inst.ok ? 'success' : 'warn');
          setUpdMsg(
            inst.ok
              ? cur.updateInstalledRestart(res.latest.version)
              : cur.updateFailed(inst.error || cur.updateUnavailable),
          );
        } else {
          setUpdTone('success');
          setUpdMsg(cur.upToDateMsg(APP_VERSION));
        }
      };

      const msgColor =
        updTone === 'success' ? '#34d399' : updTone === 'warn' ? '#fbbf24' : '#94a3b8';

      const btnStyle = {
        background: '#1e293b',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: '6px',
        padding: '4px 10px',
        fontWeight: 600,
        fontSize: '11px',
        cursor: 'pointer',
        lineHeight: 1.3,
      };

      const hasMainPage = Boolean(MainPage && MainPage.Body);

      const content = React.createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
            height: hasMainPage ? '100%' : 'calc(100vh - 72px)',
            flex: hasMainPage ? 1 : undefined,
            minHeight: '520px',
            background: '#0b0f17',
            color: '#e6ecf5',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            overflow: 'hidden',
          },
        },
        // Compact top bar inside Vortex
        React.createElement(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '6px 12px',
              background: '#0f172a',
              borderBottom: '1px solid #1e293b',
              flexShrink: 0,
            },
          },
          React.createElement(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
            React.createElement(
              'span',
              { style: { fontWeight: 700, fontSize: '13px', color: '#f8fafc' } },
              'VortexLink',
            ),
            React.createElement(
              'span',
              { style: { fontSize: '11px', color: '#f59e0b', fontWeight: 600 } },
              s.subtitle,
            ),
            React.createElement(
              'span',
              { style: { fontSize: '11px', color: '#64748b', fontFamily: 'monospace' } },
              `v${APP_VERSION}`,
            ),
            updMsg
              ? React.createElement(
                  'span',
                  {
                    style: {
                      fontSize: '11px',
                      color: msgColor,
                      marginLeft: '6px',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    },
                  },
                  updMsg,
                )
              : null,
          ),
          React.createElement(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 } },
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setFrameKey((k) => k + 1),
                style: btnStyle,
              },
              s.reloadBtn,
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                disabled: checking,
                onClick: () => void handleCheck(),
                style: { ...btnStyle, cursor: checking ? 'wait' : 'pointer' },
              },
              checking ? s.checkingBtn : s.checkUpdateBtn,
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => void openVortexLinkInExternalBrowser(),
                style: { ...btnStyle, background: 'transparent', color: '#94a3b8' },
              },
              s.popoutBtn,
            ),
          ),
        ),
        // Full-bleed embedded VortexLink application inside Vortex
        React.createElement(
          'div',
          { style: { flex: 1, minHeight: 0, position: 'relative', display: 'flex' } },
          iframeUrl
            ? React.createElement('iframe', {
                key: String(frameKey),
                src: iframeUrl,
                title: 'VortexLink',
                allow: 'clipboard-read; clipboard-write',
                style: {
                  flex: 1,
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  display: 'block',
                  background: '#0b0f17',
                },
              })
            : React.createElement(
                'div',
                {
                  style: {
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '12px',
                    padding: '24px',
                    color: '#94a3b8',
                    fontSize: '13px',
                  },
                },
                React.createElement('div', null, bootError ? s.openError(bootError) : s.loading),
                bootError
                  ? React.createElement(
                      'button',
                      {
                        type: 'button',
                        onClick: startEmbeddedBridge,
                        style: {
                          background: '#f59e0b',
                          color: '#0b0f17',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '8px 16px',
                          fontWeight: 700,
                          fontSize: '12px',
                          cursor: 'pointer',
                        },
                      },
                      s.retryBtn,
                    )
                  : null,
              ),
        ),
      );

      if (MainPage && MainPage.Body) {
        return React.createElement(
          MainPage,
          null,
          React.createElement(
            MainPage.Body,
            { style: { padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: '100%' } },
            content,
          ),
        );
      }
      return content;
    };

    context.registerMainPage('cloud-upload', 'VortexLink', VortexLinkPanel, {
      id: 'vortexlink-main-page',
      group: 'support',
      priority: 95,
    });
    mainPageRegistered = true;
  } catch {
    // Toolbar actions remain available even if React registration differs in a Vortex version
  }

  // Silently start the local bridge & check for updates once on Vortex startup
  context.once(() => {
    void ensureBridgeServer().catch(() => {});
    void checkExtensionUpdate(DEFAULT_SERVER_URL).then((res) => {
      if (res.ok && res.updateAvailable && res.latest) {
        const s = getExtStrings();
        try {
          context.api.sendNotification({
            id: 'vortexlink-ext-update',
            type: 'info',
            title: s.notifAvailTitle(res.latest.version),
            message: s.notifAvailMsg,
            actions: [
              {
                title: s.notifInstallBtn,
                action: (dismiss) => {
                  dismiss();
                  void downloadAndInstallExtensionUpdate({
                    serverUrl: DEFAULT_SERVER_URL,
                    expectedSha256: res.latest.sha256,
                  });
                },
              },
            ],
          });
        } catch {}
      }
    });
  });

  return true;
}

module.exports = main;
module.exports.default = main;

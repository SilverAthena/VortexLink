import type {
  ComparisonResult,
  DuplicateGroup,
  GameProfile,
  ModCategory,
  ModVersionConflict,
  ParticularityFilter,
  SyncPackData,
  SyncScope,
  VortexMod,
} from '../types/vortex';

export function normalizeModName(raw: string): string {
  return raw
    .toLowerCase()
    // Strip Vortex ISO-timestamp + shortId format: "ModName 4198 1.27.5 2026-10-20T10-52Z q7jg7fflx"
    .replace(/[-_\s]+\d{2,7}[-_\s]+v?[0-9][0-9a-z._-]*[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    // Strip ISO-timestamp + shortId without modId
    .replace(/[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    // Strip standard Vortex trailing -<modId>-<version>-<timestamp> (hyphen or underscore)
    .replace(/[-_]\d{2,7}[-_][0-9a-z._-]+[-_]\d{9,11}$/i, '')
    // Strip trailing -<modId>-<version>
    .replace(/[-_]\d{2,7}[-_]v?\d+[0-9a-z._-]*$/i, '')
    // Strip trailing standalone unix timestamps (9-11 digits)
    .replace(/[-_\s]\d{9,11}$/i, '')
    .replace(/\.(zip|7z|rar|pak|esp|esm|esl|dll|jar|package|ts4script)$/i, '')
    .replace(/\bv?\d+(?:[._-]\d+){1,3}[a-z]?\b/gi, '')
    .replace(/\((old|backup|ancienne.*?|copy|se|ae|le|main|optional|\d+)\)/gi, '')
    .replace(/\b(main file|all in one|aio|reupload|fixed|updated|vortex|mod)\b/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanNexusSearchQuery(rawName: string): string {
  const cleaned = rawName
    .replace(/[-_\s]+\d{2,7}[-_\s]+v?[0-9][0-9a-z._-]*[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    .replace(/[-_\s]+\d{4}-\d{2}-\d{2}t\d{2}[-:]\d{2}(?:[-:]\d{2})?z?(?:[-_\s]+[a-z0-9_-]{4,16})?$/i, '')
    .replace(/[-_]\d{2,7}[-_][0-9a-z._-]+[-_]\d{9,11}$/i, '')
    .replace(/[-_]\d{2,7}[-_]v?\d+[0-9a-z._-]*$/i, '')
    .replace(/[-_\s]\d{9,11}$/i, '')
    .replace(/\.(zip|7z|rar|pak|esp|esm|esl|dll|jar|package|ts4script)$/i, '')
    // Strip parenthesized / bracketed variants like (FemV), (Masc), (2K), [ArchiveXL] and any unclosed ones
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/\[[^\]]*$/g, ' ')
    .replace(/[()[\]{}"']/g, ' ')
    .replace(/\bv?\d+(?:[._-]\d+){1,3}[a-z]?\b/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Keep at most the first 5 meaningful words so Nexus search actually finds results
  const words = cleaned.split(' ').filter((w) => w.length >= 2);
  return (words.slice(0, 5).join(' ') || cleaned || rawName).trim();
}

export function compareModsByDownloadDate(
  localMod: VortexMod,
  remoteMod: VortexMod,
): {
  newestSide: 'remote' | 'local' | 'tie';
  reason: 'download-date' | 'version' | 'tie';
  localDownloadedAt?: number;
  remoteDownloadedAt?: number;
} {
  const localTs = typeof localMod.downloadedAt === 'number' && localMod.downloadedAt > 0
    ? localMod.downloadedAt
    : undefined;
  const remoteTs = typeof remoteMod.downloadedAt === 'number' && remoteMod.downloadedAt > 0
    ? remoteMod.downloadedAt
    : undefined;

  // Primary rule: prefer the most recent download date (with 60s tolerance)
  if (localTs && remoteTs) {
    const diff = remoteTs - localTs;
    if (Math.abs(diff) >= 60_000) {
      return {
        newestSide: diff > 0 ? 'remote' : 'local',
        reason: 'download-date',
        localDownloadedAt: localTs,
        remoteDownloadedAt: remoteTs,
      };
    }
  } else if (remoteTs && !localTs) {
    return {
      newestSide: 'remote',
      reason: 'download-date',
      localDownloadedAt: localTs,
      remoteDownloadedAt: remoteTs,
    };
  } else if (localTs && !remoteTs) {
    return {
      newestSide: 'local',
      reason: 'download-date',
      localDownloadedAt: localTs,
      remoteDownloadedAt: remoteTs,
    };
  }

  // Fallback when timestamps are identical or unavailable: compare version strings numerically
  const cmp = remoteMod.version.localeCompare(localMod.version, undefined, { numeric: true });
  if (cmp > 0) {
    return {
      newestSide: 'remote',
      reason: 'version',
      localDownloadedAt: localTs,
      remoteDownloadedAt: remoteTs,
    };
  }
  if (cmp < 0) {
    return {
      newestSide: 'local',
      reason: 'version',
      localDownloadedAt: localTs,
      remoteDownloadedAt: remoteTs,
    };
  }
  return {
    newestSide: 'tie',
    reason: 'tie',
    localDownloadedAt: localTs,
    remoteDownloadedAt: remoteTs,
  };
}

export function formatDownloadDate(ts?: number, locale = 'fr-FR'): string | null {
  if (!ts || ts <= 0) return null;
  try {
    return new Date(ts).toLocaleDateString(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

export function inferCategoryAndScope(
  name: string,
  plugins: string[] = [],
  fileName = '',
): { category: ModCategory; syncScope: SyncScope } {
  const haystack = `${name} ${fileName} ${plugins.join(' ')}`.toLowerCase();

  if (
    /(skse|f4se|smapi|bepinex|red4ext|script extender|address library|papyrusutil|modfixer|framework|library|engine fixes)/.test(
      haystack,
    )
  ) {
    return { category: 'framework', syncScope: 'coop-required' };
  }
  if (/(patch|ussep|bugfix|fix|unofficial|compatibility|compat)/.test(haystack)) {
    return { category: 'patch', syncScope: 'coop-required' };
  }
  if (/(sound|audio|music|voice|reverb|ambience|sfx)/.test(haystack)) {
    return { category: 'audio', syncScope: 'client-only' };
  }
  if (/(texture|mesh|smim|4k|2k|8k|hd|enb|reshade|lighting|weather|flora|water|parallax|shader)/.test(haystack)) {
    return { category: 'textures', syncScope: 'client-only' };
  }
  if (/(skyui|hud|ui|menu|map|camera|inventory|icon|font|better|compass)/.test(haystack)) {
    // ImprovedUI for BG3 affects pak sync, otherwise UI is client-only
    const isPakUi = plugins.some((p) => p.toLowerCase().endsWith('.pak'));
    return { category: 'ui', syncScope: isPakUi ? 'coop-required' : 'client-only' };
  }
  if (/(hair|face|preset|armor|clothing|cosmetic|appearance|eyes|skin)/.test(haystack)) {
    const isPak = plugins.some((p) => p.toLowerCase().endsWith('.pak'));
    return { category: 'cosmetic', syncScope: isPak ? 'coop-required' : 'client-only' };
  }
  if (/(quest|spell|perk|combat|ai|overhaul|together|party|multiplayer|bags|class|item|weapon|magic)/.test(haystack)) {
    return { category: 'gameplay', syncScope: 'coop-required' };
  }
  return { category: 'other', syncScope: 'coop-required' };
}

export function parseVortexFolderName(folderName: string): {
  cleanName: string;
  nexusModId?: string;
  version: string;
  versionUnknown?: boolean;
  timestampMs?: number;
} {
  const withoutExt = folderName.replace(/\.(zip|7z|rar|tar\.gz)$/i, '').trim();

  // Pattern 0: Vortex 1.12+ / Collection ISO-timestamp + shortId format:
  // "ArchiveXL_4198_1.27.5_2026-10-20T10-52Z_q7jg7fflx" or space/hyphen separated
  const isoMatch = withoutExt.match(
    /^(.+?)[-_\s]+(\d{2,7})[-_\s]+v?([0-9][0-9A-Za-z._-]*)[-_\s]+(\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}(?:[-:]\d{2})?Z?)(?:[-_\s]+[A-Za-z0-9_-]{4,16})?$/i,
  );
  if (isoMatch) {
    const [, rawName, modId, rawVer, rawIso] = isoMatch;
    const normalizedIso = rawIso.replace(/T(\d{2})-(\d{2})(?:-(\d{2}))?(Z?)$/i, (_m, h, min, s, z) =>
      `T${h}:${min}:${s || '00'}${z || 'Z'}`,
    );
    const parsedTs = Date.parse(normalizedIso);
    return {
      cleanName: rawName.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(),
      nexusModId: modId,
      version: rawVer.replace(/[-_]+/g, '.'),
      versionUnknown: false,
      timestampMs: Number.isFinite(parsedTs) ? parsedTs : undefined,
    };
  }

  // Pattern 1: Standard Vortex/Nexus archive folder: "ModName-12604-5-2SE-1531667028"
  const vortexMatch = withoutExt.match(/^(.+?)[-_](\d{2,7})[-_]v?([0-9][0-9A-Za-z._-]*)[-_](\d{9,11})$/);
  if (vortexMatch) {
    const [, rawName, modId, rawVer, rawEpoch] = vortexMatch;
    const epochSec = Number(rawEpoch);
    return {
      cleanName: rawName.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(),
      nexusModId: modId,
      version: rawVer.replace(/[-_]+/g, '.'),
      versionUnknown: false,
      timestampMs: Number.isFinite(epochSec) && epochSec > 1_000_000_000 ? epochSec * 1000 : undefined,
    };
  }

  // Pattern 2: Short Nexus folder without timestamp: "ModName-12604-5-2-1" or "ModName-12604-v0-5-2"
  const shortMatch = withoutExt.match(/^(.+?)[-_](\d{2,7})[-_]v?([0-9][0-9A-Za-z._-]*)$/);
  if (shortMatch) {
    const [, rawName, modId, rawVer] = shortMatch;
    return {
      cleanName: rawName.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(),
      nexusModId: modId,
      version: rawVer.replace(/[-_]+/g, '.'),
      versionUnknown: false,
    };
  }

  // Pattern 3: Trailing Nexus mod ID in parentheses: "ModName (12604)"
  const parenIdMatch = withoutExt.match(/^(.+?)\s*\((\d{3,7})\)$/);
  if (parenIdMatch) {
    const [, rawName, modId] = parenIdMatch;
    const inlineVer = extractFlexibleVersion(rawName);
    return {
      cleanName: rawName.replace(/[_]+/g, ' ').trim(),
      nexusModId: modId,
      version: inlineVer || '',
      versionUnknown: !inlineVer,
    };
  }

  // Flexible version extraction (0.5.2, v0.5.2, 0_5_2, 0-5-2, (0.5.2), [v1.2.3])
  const extractedVer = extractFlexibleVersion(withoutExt);
  const cleanName = withoutExt
    .replace(/[-_\s]+\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}(?:[-:]\d{2})?Z?(?:[-_\s]+[A-Za-z0-9_-]{4,16})?$/i, '')
    .replace(/\.(pak|esp|esm|esl|dll|jar|package|ts4script|archive|reds|lua)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    cleanName: cleanName || withoutExt,
    version: extractedVer || '',
    versionUnknown: !extractedVer,
  };
}

export function extractFlexibleVersion(raw: string): string | undefined {
  if (!raw) return undefined;
  // Strip ISO dates & Unix timestamps so dates like 2026-10-20 aren't mistaken for versions
  const scrubbed = raw
    .replace(/\b20\d{2}[-_.]\d{2}[-_.]\d{2}(?:T\d{2}[-:]\d{2}(?:[-:]\d{2})?Z?)?\b/gi, ' ')
    .replace(/\b\d{9,11}\b/g, ' ');

  // Dotted semantic version: v0.5.2, 0.5.2a, 1.27.5.1, (0.5.2), [0.5.2]
  const dotted = scrubbed.match(/(?:^|[\s([_\-])v?(\d+\.\d+(?:\.\d+){0,2}[a-z]?)(?=$|[\s)\],_\-])/i);
  if (dotted) return dotted[1];

  // Explicit "v" prefix with underscore/hyphen: v0_5_2, v1-2-3, v2
  const vPrefixed = scrubbed.match(/(?:^|[\s([_\-])v(\d+(?:[._-]\d+){0,3}[a-z]?)(?=$|[\s)\],_\-])/i);
  if (vPrefixed) return vPrefixed[1].replace(/[-_]+/g, '.');

  // Underscore/hyphen 3-part version (e.g. ModName_0_5_2 or ModName-0-5-2)
  const sepThree = scrubbed.match(/(?:^|[\s([_\-])(\d+[-_]\d+[-_]\d+[a-z]?)(?=$|[\s)\],_\-])/i);
  if (sepThree) return sepThree[1].replace(/[-_]+/g, '.');

  return undefined;
}

export function isVersionUnknown(mod: { version?: string; versionUnknown?: boolean }): boolean {
  if (mod.versionUnknown) return true;
  const v = (mod.version || '').trim();
  return !v || v === '?' || v === '—' || v.toLowerCase() === 'unknown' || v.toLowerCase() === 'n/a';
}

export function formatModVersion(version?: string, versionUnknown?: boolean): string {
  if (versionUnknown) return '—';
  const v = (version || '').trim();
  if (!v || v === '?' || v === '—' || v.toLowerCase() === 'unknown') return '—';
  return /^v/i.test(v) ? v : `v${v}`;
}

export async function scanVortexDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  game: GameProfile,
): Promise<VortexMod[]> {
  const mods: VortexMod[] = [];
  const now = new Date().toISOString();

  // Check if a vortex.deployment.json exists in the picked folder
  for await (const [entryName, handle] of dirHandle.entries()) {
    if (entryName.startsWith('.') || entryName === '__folder_managed_by_vortex') continue;

    if (handle.kind === 'directory') {
      const subDir = handle as FileSystemDirectoryHandle;
      let totalSize = 0;
      const plugins: string[] = [];
      let manifestName = '';
      let manifestVersion = '';
      let manifestAuthor = '';
      let manifestModId = '';

      // Scan top 2 levels inside each mod folder for performance & plugin discovery
      for await (const [childName, childHandle] of subDir.entries()) {
        const lower = childName.toLowerCase();
        if (childHandle.kind === 'file') {
          try {
            const file = await (childHandle as FileSystemFileHandle).getFile();
            totalSize += file.size;

            if (game.pluginExtensions.some((ext) => lower.endsWith(ext))) {
              plugins.push(childName);
            }

            if (lower === 'manifest.json' || lower === 'info.json') {
              const text = await file.text();
              const parsed = JSON.parse(text) as Record<string, unknown>;
              if (typeof parsed.Name === 'string') manifestName = parsed.Name;
              if (typeof parsed.name === 'string') manifestName = parsed.name;
              if (typeof parsed.Version === 'string') manifestVersion = parsed.Version;
              if (typeof parsed.version === 'string') manifestVersion = parsed.version;
              if (typeof parsed.Author === 'string') manifestAuthor = parsed.Author;
              if (typeof parsed.author === 'string') manifestAuthor = parsed.author;
              if (parsed.modId || parsed.id) {
                const candidate = String(parsed.modId ?? parsed.id);
                if (/^\d+$/.test(candidate)) manifestModId = candidate;
              }
            }
          } catch {
            // Skip unreadable metadata file
          }
        } else if (childHandle.kind === 'directory') {
          try {
            for await (const [nestedName, nestedHandle] of (childHandle as FileSystemDirectoryHandle).entries()) {
              if (nestedHandle.kind === 'file') {
                const lowerNested = nestedName.toLowerCase();
                if (game.pluginExtensions.some((ext) => lowerNested.endsWith(ext))) {
                  plugins.push(nestedName);
                }
                const f = await (nestedHandle as FileSystemFileHandle).getFile();
                totalSize += f.size;
              }
            }
          } catch {
            // Ignore deep folder errors
          }
        }
      }

      const parsed = parseVortexFolderName(entryName);
      const name = manifestName || parsed.cleanName || entryName;
      const version = manifestVersion || parsed.version;
      const nexusModId = manifestModId || parsed.nexusModId;
      const { category, syncScope } = inferCategoryAndScope(name, plugins, entryName);

      mods.push({
        id: crypto.randomUUID(),
        name,
        normalizedName: normalizeModName(name),
        version,
        author: manifestAuthor || 'Auteur Vortex',
        category,
        syncScope,
        nexusModId,
        fileName: entryName,
        fileSizeBytes: totalSize,
        enabled: true,
        installedAt: now,
        source: 'vortex-scan',
        plugins: plugins.length > 0 ? plugins : undefined,
      });
    } else if (handle.kind === 'file') {
      const lower = entryName.toLowerCase();
      if (
        lower.endsWith('.pak') ||
        lower.endsWith('.esp') ||
        lower.endsWith('.esm') ||
        lower.endsWith('.esl') ||
        lower.endsWith('.zip') ||
        lower.endsWith('.7z') ||
        lower.endsWith('.rar')
      ) {
        const file = await (handle as FileSystemFileHandle).getFile();
        const parsed = parseVortexFolderName(entryName);
        const plugins = game.pluginExtensions.some((ext) => lower.endsWith(ext)) ? [entryName] : [];
        const { category, syncScope } = inferCategoryAndScope(parsed.cleanName, plugins, entryName);

        mods.push({
          id: crypto.randomUUID(),
          name: parsed.cleanName || entryName,
          normalizedName: normalizeModName(parsed.cleanName || entryName),
          version: parsed.version,
          author: 'Local',
          category,
          syncScope,
          nexusModId: parsed.nexusModId,
          fileName: entryName,
          fileSizeBytes: file.size,
          enabled: true,
          installedAt: now,
          source: 'vortex-scan',
          plugins: plugins.length > 0 ? plugins : undefined,
        });
      }
    }
  }

  return mods.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export async function parseImportedVortexFile(file: File): Promise<VortexMod[]> {
  const text = await file.text();
  const lower = file.name.toLowerCase();
  const now = new Date().toISOString();

  // JSON: VortexLink export, Vortex PowerShell script export, or vortex.deployment.json
  if (lower.endsWith('.json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
    const parsed = JSON.parse(text) as unknown;

    // Case 1: Array of mods or { mods: [...] }
    const rawList: unknown[] | null = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as Record<string, unknown>).mods)
        ? ((parsed as Record<string, unknown>).mods as unknown[])
        : null;

    if (rawList) {
      return rawList.map((entry) => {
        const item = entry as Record<string, unknown>;
        const rawName = String(item.name || item.modName || item.fileName || 'Mod importé');
        const parsedFolder = parseVortexFolderName(rawName);
        const plugins = Array.isArray(item.plugins)
          ? item.plugins.map((p) => String(p))
          : undefined;
        const inferred = inferCategoryAndScope(parsedFolder.cleanName, plugins, rawName);

        return {
          id: crypto.randomUUID(),
          name: parsedFolder.cleanName || rawName,
          normalizedName: normalizeModName(parsedFolder.cleanName || rawName),
          version: String(item.version || parsedFolder.version || '1.0'),
          author: String(item.author || 'Vortex'),
          category: (item.category as ModCategory) || inferred.category,
          syncScope:
            item.syncScope === 'client-only' || item.syncScope === 'coop-required'
              ? item.syncScope
              : inferred.syncScope,
          nexusModId: item.nexusModId ? String(item.nexusModId) : parsedFolder.nexusModId,
          downloadUrl: typeof item.downloadUrl === 'string' ? item.downloadUrl : undefined,
          fileName: typeof item.fileName === 'string' ? item.fileName : rawName,
          fileSizeBytes: typeof item.fileSizeBytes === 'number' ? item.fileSizeBytes : undefined,
          enabled: item.enabled !== false,
          installedAt: now,
          source: 'vortex-import',
          plugins,
        };
      });
    }

    // Case 2: vortex.deployment.json ({ files: [{ relPath, source }] })
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      Array.isArray((parsed as Record<string, unknown>).files)
    ) {
      const bySource = new Map<string, string[]>();
      const files = (parsed as { files: Array<{ source?: string; relPath?: string }> }).files;
      for (const f of files) {
        if (!f.source) continue;
        const list = bySource.get(f.source) || [];
        if (f.relPath && /\.(esp|esm|esl|pak|dll)$/i.test(f.relPath)) {
          list.push(f.relPath.split(/[\\/]/).pop() || f.relPath);
        }
        bySource.set(f.source, list);
      }

      const results: VortexMod[] = [];
      for (const [sourceFolder, plugins] of bySource.entries()) {
        const parsedFolder = parseVortexFolderName(sourceFolder);
        const inferred = inferCategoryAndScope(parsedFolder.cleanName, plugins, sourceFolder);
        results.push({
          id: crypto.randomUUID(),
          name: parsedFolder.cleanName || sourceFolder,
          normalizedName: normalizeModName(parsedFolder.cleanName || sourceFolder),
          version: parsedFolder.version,
          author: 'Vortex Deployment',
          category: inferred.category,
          syncScope: inferred.syncScope,
          nexusModId: parsedFolder.nexusModId,
          fileName: sourceFolder,
          enabled: true,
          installedAt: now,
          source: 'vortex-import',
          plugins: plugins.length > 0 ? plugins : undefined,
        });
      }
      return results;
    }
  }

  // CSV or plugins.txt / loadorder.txt
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const mods: VortexMod[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && /name|nom|version/i.test(line) && line.includes(',')) continue;

    if (line.includes(',')) {
      const parts = line.split(',').map((p) => p.replace(/^"|"$/g, '').trim());
      const [name, version = '1.0', nexusModId, author = 'Import CSV'] = parts;
      if (!name) continue;
      const inferred = inferCategoryAndScope(name);
      mods.push({
        id: crypto.randomUUID(),
        name,
        normalizedName: normalizeModName(name),
        version,
        author,
        category: inferred.category,
        syncScope: inferred.syncScope,
        nexusModId: nexusModId && /^\d+$/.test(nexusModId) ? nexusModId : undefined,
        enabled: true,
        installedAt: now,
        source: 'vortex-import',
      });
    } else {
      const enabled = !line.startsWith('-') && (line.startsWith('*') || !lower.includes('plugins'));
      const cleanLine = line.replace(/^\*/, '').trim();
      if (!cleanLine) continue;
      const parsedFolder = parseVortexFolderName(cleanLine);
      const inferred = inferCategoryAndScope(parsedFolder.cleanName, [cleanLine], cleanLine);
      mods.push({
        id: crypto.randomUUID(),
        name: parsedFolder.cleanName || cleanLine,
        normalizedName: normalizeModName(parsedFolder.cleanName || cleanLine),
        version: parsedFolder.version,
        author: 'Load Order',
        category: inferred.category,
        syncScope: inferred.syncScope,
        nexusModId: parsedFolder.nexusModId,
        fileName: cleanLine,
        enabled,
        installedAt: now,
        source: 'vortex-import',
        plugins: /\.(esp|esm|esl|pak)$/i.test(cleanLine) ? [cleanLine] : undefined,
      });
    }
  }

  return mods;
}

export function filterModsByParticularity(
  mods: VortexMod[],
  filter: ParticularityFilter,
  includeDisabled = true,
): VortexMod[] {
  return mods.filter((mod) => {
    if (!includeDisabled && !mod.enabled) return false;
    if (filter === 'all') return true;
    if (filter === 'coop-required') return mod.syncScope === 'coop-required';
    if (filter === 'client-only') return mod.syncScope === 'client-only';
    return mod.category === filter;
  });
}

export function detectDuplicates(mods: VortexMod[], lang: 'fr' | 'en' = 'fr'): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const coveredPairs = new Set<string>();
  const isEn = lang === 'en';

  const registerGroup = (
    reason: DuplicateGroup['reason'],
    stableKey: string,
    reasonLabel: string,
    detail: string,
    severity: DuplicateGroup['severity'],
    groupMods: VortexMod[],
  ) => {
    const ids = groupMods
      .map((m) => m.id)
      .sort()
      .join('|');
    if (coveredPairs.has(ids)) return;
    coveredPairs.add(ids);
    groups.push({
      id: `${reason}:${stableKey}`,
      reason,
      reasonLabel,
      detail,
      severity,
      mods: groupMods,
    });
  };

  // 1. Same Nexus Mod ID
  const byNexusId = new Map<string, VortexMod[]>();
  for (const mod of mods) {
    if (!mod.nexusModId) continue;
    const key = mod.nexusModId.trim();
    const list = byNexusId.get(key) || [];
    list.push(mod);
    byNexusId.set(key, list);
  }
  for (const [nexusId, list] of byNexusId.entries()) {
    if (list.length > 1) {
      registerGroup(
        'same-nexus-id',
        nexusId,
        isEn ? 'Same Nexus Mod ID' : 'Même identifiant Nexus',
        isEn
          ? `Multiple installs point to the same Nexus Mod #${nexusId} (could be a patch or optional file of the main mod).`
          : `Plusieurs installations pointent vers le même Mod Nexus #${nexusId} (peut être un patch ou fichier optionnel du mod principal).`,
        'high',
        list,
      );
    }
  }

  // 2. Duplicate plugin file (.esp / .esm / .pak)
  const byPlugin = new Map<string, VortexMod[]>();
  for (const mod of mods) {
    if (!mod.plugins) continue;
    for (const plugin of mod.plugins) {
      const key = plugin.toLowerCase().trim();
      const list = byPlugin.get(key) || [];
      if (!list.some((m) => m.id === mod.id)) {
        list.push(mod);
      }
      byPlugin.set(key, list);
    }
  }
  for (const [pluginName, list] of byPlugin.entries()) {
    if (list.length > 1) {
      registerGroup(
        'duplicate-plugin',
        pluginName,
        isEn ? 'Plugin file conflict' : 'Conflit de fichier plugin',
        isEn
          ? `File "${pluginName}" is provided by ${list.length} different mods.`
          : `Le fichier "${pluginName}" est fourni par ${list.length} mods différents.`,
        'high',
        list,
      );
    }
  }

  // 3. Same normalized name
  const byName = new Map<string, VortexMod[]>();
  for (const mod of mods) {
    const norm = mod.normalizedName || normalizeModName(mod.name);
    if (!norm || norm.length < 3) continue;
    const list = byName.get(norm) || [];
    list.push(mod);
    byName.set(norm, list);
  }
  for (const [normName, list] of byName.entries()) {
    if (list.length > 1) {
      registerGroup(
        'similar-name',
        normName,
        isEn ? 'Identical mod name' : 'Nom de mod identique',
        isEn
          ? `Multiple entries match the same mod ("${normName}").`
          : `Plusieurs entrées correspondent au même mod ("${normName}").`,
        'medium',
        list,
      );
    }
  }

  return groups;
}

function normalizeVersion(v: string): string {
  const cleaned = v
    .trim()
    .toLowerCase()
    .replace(/^v/, '')
    .replace(/[_-]+/g, '.')
    .replace(/\s+/g, '');
  // Normalize numeric trailing zeros so 1 == 1.0 == 1.0.0 and 5.2.0 == 5.2
  if (/^\d+(?:\.\d+)*$/.test(cleaned)) {
    const parts = cleaned.split('.').map((p) => String(Number(p)));
    while (parts.length > 1 && parts[parts.length - 1] === '0') {
      parts.pop();
    }
    return parts.join('.');
  }
  return cleaned.replace(/[^a-z0-9]/g, '');
}

function getModTokens(mod: VortexMod): Set<string> {
  const norm = mod.normalizedName || normalizeModName(mod.name);
  return new Set(norm.split(' ').filter((w) => w.length >= 2));
}

function tokenSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) {
    if (b.has(t)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function getNormalizedPlugins(mod: VortexMod): Set<string> {
  const set = new Set<string>();
  if (mod.plugins) {
    for (const p of mod.plugins) {
      const cleaned = p.trim().toLowerCase();
      if (cleaned) set.add(cleaned);
    }
  }
  if (mod.fileName && /\.(esp|esm|esl|pak|dll|jar|package|ts4script)$/i.test(mod.fileName)) {
    set.add(mod.fileName.trim().toLowerCase());
  }
  return set;
}

function shareAnyPlugin(a: VortexMod, b: VortexMod): boolean {
  const pa = getNormalizedPlugins(a);
  if (pa.size === 0) return false;
  const pb = getNormalizedPlugins(b);
  for (const p of pa) {
    if (pb.has(p)) return true;
  }
  return false;
}

function enrichPairedMod(primary: VortexMod, partner: VortexMod): VortexMod {
  if (primary.nexusModId || !partner.nexusModId) return primary;
  return {
    ...primary,
    nexusModId: partner.nexusModId,
    nexusFileId: primary.nexusFileId || partner.nexusFileId,
  };
}

function sanitizeModForComparison(mod: VortexMod): VortexMod {
  const rawCandidate = mod.fileName || mod.name;
  const parsed = parseVortexFolderName(rawCandidate);
  const parsedFromName = parseVortexFolderName(mod.name);

  const resolvedNexusId = mod.nexusModId || parsed.nexusModId || parsedFromName.nexusModId;
  const hasUnparsedIsoInName = /\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}/i.test(mod.name);
  const cleanName = hasUnparsedIsoInName
    ? parsedFromName.cleanName || parsed.cleanName || mod.name
    : mod.name;

  const parsedVersion = (!parsed.versionUnknown && parsed.version)
    ? parsed.version
    : (!parsedFromName.versionUnknown && parsedFromName.version)
      ? parsedFromName.version
      : '';

  // Old clients fabricated '1.0' when folder name had no version — detect that accurately!
  const rawVerTrimmed = (mod.version || '').trim();
  const rawIsLikelyFallback =
    Boolean(mod.versionUnknown) ||
    !rawVerTrimmed ||
    rawVerTrimmed === '?' ||
    rawVerTrimmed === '—' ||
    (rawVerTrimmed === '1.0' && !parsedVersion);

  const resolvedVersion = parsedVersion || (rawIsLikelyFallback ? '' : rawVerTrimmed);
  const resolvedUnknown = !resolvedVersion;
  const resolvedDownloadedAt = mod.downloadedAt || parsed.timestampMs || parsedFromName.timestampMs;

  return {
    ...mod,
    name: cleanName,
    normalizedName: normalizeModName(cleanName),
    version: resolvedVersion,
    versionUnknown: resolvedUnknown,
    nexusModId: resolvedNexusId,
    downloadedAt: resolvedDownloadedAt,
  };
}

export function compareModLists(params: {
  sessionId: string;
  friendPeerId: string;
  friendName: string;
  game: GameProfile;
  filter: ParticularityFilter;
  localMods: VortexMod[];
  remoteMods: VortexMod[];
  lang?: 'fr' | 'en';
}): ComparisonResult {
  const cleanLocalMods = params.localMods.map(sanitizeModForComparison);
  const cleanRemoteMods = params.remoteMods.map(sanitizeModForComparison);
  const localDuplicates = detectDuplicates(cleanLocalMods, params.lang || 'fr');
  const remoteDuplicates = detectDuplicates(cleanRemoteMods, params.lang || 'fr');

  // Deduplicate each side cleanly (keep distinct sub-mods with different names even if same nexusId)
  const dedupeList = (list: VortexMod[]): VortexMod[] => {
    const byKey = new Map<string, VortexMod>();
    for (const mod of list) {
      const norm = mod.normalizedName || normalizeModName(mod.name);
      const key = mod.nexusModId ? `id:${mod.nexusModId.trim()}|${norm}` : `name:${norm}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, mod);
      } else if (!existing.enabled && mod.enabled) {
        byKey.set(key, mod);
      } else if (mod.version.localeCompare(existing.version, undefined, { numeric: true }) > 0) {
        byKey.set(key, mod);
      }
    }
    return Array.from(byKey.values());
  };

  const locals = dedupeList(cleanLocalMods);
  const remotes = dedupeList(cleanRemoteMods);
  const matchedLocalIdx = new Set<number>();
  const matchedRemoteIdx = new Set<number>();
  const pairs: Array<{ local: VortexMod; remote: VortexMod; matchKey: string }> = [];

  const registerPair = (li: number, ri: number, matchKey: string) => {
    matchedLocalIdx.add(li);
    matchedRemoteIdx.add(ri);
    const local = enrichPairedMod(locals[li], remotes[ri]);
    const remote = enrichPairedMod(remotes[ri], locals[li]);
    pairs.push({ local, remote, matchKey });
  };

  // Stage 1: Exact Nexus Mod ID + closest name match
  for (let li = 0; li < locals.length; li++) {
    if (matchedLocalIdx.has(li)) continue;
    const lId = locals[li].nexusModId?.trim();
    if (!lId) continue;
    const lNorm = locals[li].normalizedName || normalizeModName(locals[li].name);

    let bestRi = -1;
    let bestScore = -1;
    for (let ri = 0; ri < remotes.length; ri++) {
      if (matchedRemoteIdx.has(ri)) continue;
      if (remotes[ri].nexusModId?.trim() !== lId) continue;
      const rNorm = remotes[ri].normalizedName || normalizeModName(remotes[ri].name);
      const score = rNorm === lNorm ? 2 : tokenSimilarity(getModTokens(locals[li]), getModTokens(remotes[ri]));
      if (score > bestScore) {
        bestScore = score;
        bestRi = ri;
      }
    }
    if (bestRi !== -1) {
      registerPair(li, bestRi, `nexus:${lId}:${lNorm}`);
    }
  }

  // Stage 2: Exact plugin file match (.esp / .esm / .esl / .pak / .dll / .jar) — bridges Nexus vs manual installs!
  for (let li = 0; li < locals.length; li++) {
    if (matchedLocalIdx.has(li)) continue;
    for (let ri = 0; ri < remotes.length; ri++) {
      if (matchedRemoteIdx.has(ri)) continue;
      if (shareAnyPlugin(locals[li], remotes[ri])) {
        const norm = locals[li].normalizedName || normalizeModName(locals[li].name);
        registerPair(li, ri, `plugin:${norm}`);
        break;
      }
    }
  }

  // Stage 3: Exact normalized name match (even if one side had a Nexus ID and the other didn't)
  for (let li = 0; li < locals.length; li++) {
    if (matchedLocalIdx.has(li)) continue;
    const lNorm = locals[li].normalizedName || normalizeModName(locals[li].name);
    if (!lNorm) continue;
    for (let ri = 0; ri < remotes.length; ri++) {
      if (matchedRemoteIdx.has(ri)) continue;
      const rNorm = remotes[ri].normalizedName || normalizeModName(remotes[ri].name);
      if (rNorm && rNorm === lNorm) {
        registerPair(li, ri, `name:${lNorm}`);
        break;
      }
    }
  }

  // Stage 4: High fuzzy token similarity (>= 0.78) to catch base/core mods with slightly different folder names
  for (let li = 0; li < locals.length; li++) {
    if (matchedLocalIdx.has(li)) continue;
    const lTokens = getModTokens(locals[li]);
    if (lTokens.size < 2) continue;
    let bestRi = -1;
    let bestSim = 0.78;
    for (let ri = 0; ri < remotes.length; ri++) {
      if (matchedRemoteIdx.has(ri)) continue;
      const sim = tokenSimilarity(lTokens, getModTokens(remotes[ri]));
      if (sim >= bestSim) {
        bestSim = sim;
        bestRi = ri;
      }
    }
    if (bestRi !== -1) {
      const lNorm = locals[li].normalizedName || normalizeModName(locals[li].name);
      registerPair(li, bestRi, `fuzzy:${lNorm}`);
    }
  }

  const common: Array<{ local: VortexMod; remote: VortexMod }> = [];
  const versionConflicts: ModVersionConflict[] = [];
  const missingLocal: VortexMod[] = [];
  const missingRemote: VortexMod[] = [];

  for (const { local, remote, matchKey } of pairs) {
    const localUnknown = isVersionUnknown(local);
    const remoteUnknown = isVersionUnknown(remote);
    const lv = localUnknown ? '' : normalizeVersion(local.version);
    const rv = remoteUnknown ? '' : normalizeVersion(remote.version);

    // Never raise a false version conflict when either side's version couldn't be determined
    // (or came from an older client's fallback '1.0' with no explicit version in filename/manifest)
    if (localUnknown || remoteUnknown || lv === rv) {
      // If one side has a real version and the other was unknown, keep the known version visible cleanly
      const enrichedLocal = localUnknown && !remoteUnknown
        ? { ...local, version: remote.version, versionUnknown: false }
        : local;
      const enrichedRemote = remoteUnknown && !localUnknown
        ? { ...remote, version: local.version, versionUnknown: false }
        : remote;
      common.push({ local: enrichedLocal, remote: enrichedRemote });
    } else {
      versionConflicts.push({ key: matchKey, localMod: local, remoteMod: remote });
    }
  }

  for (let li = 0; li < locals.length; li++) {
    if (!matchedLocalIdx.has(li)) {
      missingRemote.push(locals[li]);
    }
  }
  for (let ri = 0; ri < remotes.length; ri++) {
    if (!matchedRemoteIdx.has(ri)) {
      missingLocal.push(remotes[ri]);
    }
  }

  return {
    sessionId: params.sessionId,
    friendPeerId: params.friendPeerId,
    friendName: params.friendName,
    gameId: params.game.id,
    gameName: params.game.name,
    nexusDomain: params.game.nexusDomain,
    filterUsed: params.filter,
    completedAt: Date.now(),
    common: common.sort((a, b) => a.local.name.localeCompare(b.local.name, 'fr')),
    versionConflicts: versionConflicts.sort((a, b) => a.localMod.name.localeCompare(b.localMod.name, 'fr')),
    missingLocal: missingLocal.sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    missingRemote: missingRemote.sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    localDuplicates,
    remoteDuplicates,
    localCount: params.localMods.length,
    remoteCount: params.remoteMods.length,
  };
}

export function buildNexusModUrl(
  nexusDomain: string,
  mod: { nexusModId?: string; downloadUrl?: string; name: string },
): string {
  if (mod.downloadUrl && (mod.downloadUrl.startsWith('https://') || mod.downloadUrl.startsWith('http://'))) {
    return mod.downloadUrl;
  }
  if (mod.nexusModId && /^\d+$/.test(mod.nexusModId.trim())) {
    return `https://www.nexusmods.com/${encodeURIComponent(nexusDomain)}/mods/${mod.nexusModId.trim()}?tab=files`;
  }
  const cleanQuery = cleanNexusSearchQuery(mod.name);
  return `https://www.nexusmods.com/games/${encodeURIComponent(nexusDomain)}/mods?keyword=${encodeURIComponent(cleanQuery)}`;
}

export function buildVortexNxmLink(
  nexusDomain: string,
  mod: { nexusModId?: string; nexusFileId?: string },
): string | null {
  if (!mod.nexusModId || !/^\d+$/.test(mod.nexusModId.trim())) return null;
  const filePart = mod.nexusFileId && /^\d+$/.test(mod.nexusFileId) ? `/files/${mod.nexusFileId}` : '';
  return `nxm://${nexusDomain}/mods/${mod.nexusModId.trim()}${filePart}`;
}

export function formatFileSize(bytes?: number, lang: 'fr' | 'en' = 'fr'): string {
  if (!bytes || bytes <= 0) return '—';
  const units = lang === 'en' ? ['B', 'KB', 'MB', 'GB'] : ['o', 'Ko', 'Mo', 'Go'];
  if (bytes < 1024) return `${bytes} ${units[0]}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${units[1]}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ${units[2]}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ${units[3]}`;
}

export function generateWindowsBatchSyncScript(pack: SyncPackData): string {
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    `title VortexLink — Synchronisation rapide (${pack.gameName})`,
    'echo ==========================================================',
    `echo   VortexLink — Pack de synchronisation : ${pack.gameName}`,
    `echo   Cree par : ${pack.createdBy} (${pack.mods.length} mods a synchroniser)`,
    'echo ==========================================================',
    'echo.',
    'echo Appuyez sur une touche pour ouvrir les pages de telechargement Nexus / Vortex...',
    'pause >nul',
  ];

  pack.mods.forEach((mod, index) => {
    const url = buildNexusModUrl(pack.nexusDomain, mod);
    lines.push(`echo [${index + 1}/${pack.mods.length}] Ouverture de : ${mod.name} (v${mod.version})`);
    lines.push(`start "" "${url}"`);
    lines.push('timeout /t 1 /nobreak >nul');
  });

  lines.push('echo.');
  lines.push('echo Toutes les pages ont ete ouvertes. Cliquez sur "Mod Manager Download" dans Nexus pour installer dans Vortex.');
  lines.push('pause');
  return lines.join('\r\n');
}

export function generateVortexManifestJson(pack: SyncPackData): string {
  return JSON.stringify(
    {
      format: 'vortexlink-sync-bundle',
      version: 1,
      createdAt: new Date(pack.createdAt).toISOString(),
      createdBy: pack.createdBy,
      game: {
        id: pack.gameId,
        name: pack.gameName,
        nexusDomain: pack.nexusDomain,
      },
      direction: pack.directionLabel,
      mods: pack.mods.map((m) => ({
        name: m.name,
        version: m.version,
        nexusModId: m.nexusModId || null,
        nexusUrl: buildNexusModUrl(pack.nexusDomain, m),
        nxmLink: buildVortexNxmLink(pack.nexusDomain, m),
        category: m.category,
        syncScope: m.syncScope,
        reason: m.reason,
      })),
    },
    null,
    2,
  );
}

export function triggerTextDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

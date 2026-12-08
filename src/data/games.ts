import type { GameProfile, ModCategory, ParticularityFilter, VortexMod } from '../types/vortex';

interface KnownVortexGameMeta {
  name: string;
  shortName: string;
  nexusDomain: string;
  pluginExtensions: string[];
  coopNote: string;
}

export const KNOWN_VORTEX_GAMES: Record<string, KnownVortexGameMeta> = {
  skyrimse: {
    name: 'Skyrim Special Edition',
    shortName: 'Skyrim SE',
    nexusDomain: 'skyrimspecialedition',
    pluginExtensions: ['.esp', '.esm', '.esl'],
    coopNote: 'Skyrim Together Reborn exige les mêmes mods de gameplay et frameworks.',
  },
  skyrimspecialedition: {
    name: 'Skyrim Special Edition',
    shortName: 'Skyrim SE',
    nexusDomain: 'skyrimspecialedition',
    pluginExtensions: ['.esp', '.esm', '.esl'],
    coopNote: 'Skyrim Together Reborn exige les mêmes mods de gameplay et frameworks.',
  },
  skyrim: {
    name: 'The Elder Scrolls V: Skyrim',
    shortName: 'Skyrim',
    nexusDomain: 'skyrim',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Assurez-vous de synchroniser SKSE et les plugins actifs.',
  },
  skyrimvr: {
    name: 'Skyrim VR',
    shortName: 'Skyrim VR',
    nexusDomain: 'skyrimspecialedition',
    pluginExtensions: ['.esp', '.esm', '.esl'],
    coopNote: 'Alignez SKSEVR et les mods de gameplay communs.',
  },
  baldursgate3: {
    name: "Baldur's Gate 3",
    shortName: 'BG3',
    nexusDomain: 'baldursgate3',
    pluginExtensions: ['.pak'],
    coopNote: 'Le multijoueur BG3 bloque la connexion si un seul fichier .pak ou version diffère.',
  },
  stardewvalley: {
    name: 'Stardew Valley',
    shortName: 'Stardew Valley',
    nexusDomain: 'stardewvalley',
    pluginExtensions: ['.dll', 'manifest.json'],
    coopNote: 'Les mods SMAPI ajoutant objets, cartes ou événements doivent être synchronisés.',
  },
  valheim: {
    name: 'Valheim',
    shortName: 'Valheim',
    nexusDomain: 'valheim',
    pluginExtensions: ['.dll'],
    coopNote: 'Les mods BepInEx marqués serveur/coop doivent correspondre exactement.',
  },
  cyberpunk2077: {
    name: 'Cyberpunk 2077',
    shortName: 'Cyberpunk 2077',
    nexusDomain: 'cyberpunk2077',
    pluginExtensions: ['.archive', '.reds', '.lua'],
    coopNote: 'Pratique pour partager exactement le même modpack visuel et gameplay.',
  },
  fallout4: {
    name: 'Fallout 4',
    shortName: 'Fallout 4',
    nexusDomain: 'fallout4',
    pluginExtensions: ['.esp', '.esm', '.esl'],
    coopNote: 'Assurez-vous d’aligner F4SE et les correctifs non officiels.',
  },
  falloutnv: {
    name: 'Fallout: New Vegas',
    shortName: 'Fallout NV',
    nexusDomain: 'newvegas',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Synchronisez NVSE et vos plugins principaux.',
  },
  newvegas: {
    name: 'Fallout: New Vegas',
    shortName: 'Fallout NV',
    nexusDomain: 'newvegas',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Synchronisez NVSE et vos plugins principaux.',
  },
  fallout3: {
    name: 'Fallout 3',
    shortName: 'Fallout 3',
    nexusDomain: 'fallout3',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Alignez FOSE et vos fichiers .esp/.esm.',
  },
  oblivion: {
    name: 'The Elder Scrolls IV: Oblivion',
    shortName: 'Oblivion',
    nexusDomain: 'oblivion',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Vérifiez l’ordre de chargement des fichiers .esp.',
  },
  oblivionremastered: {
    name: 'Oblivion Remastered',
    shortName: 'Oblivion Remastered',
    nexusDomain: 'oblivionremastered',
    pluginExtensions: ['.esp', '.pak'],
    coopNote: 'Synchronisez les plugins .esp et archives .pak.',
  },
  morrowind: {
    name: 'The Elder Scrolls III: Morrowind',
    shortName: 'Morrowind',
    nexusDomain: 'morrowind',
    pluginExtensions: ['.esp', '.esm'],
    coopNote: 'Indispensable pour OpenMW / TES3MP en multijoueur.',
  },
  starfield: {
    name: 'Starfield',
    shortName: 'Starfield',
    nexusDomain: 'starfield',
    pluginExtensions: ['.esm', '.esp', '.ba2'],
    coopNote: 'Alignez SFSE et les fichiers .esm.',
  },
  witcher3: {
    name: 'The Witcher 3: Wild Hunt',
    shortName: 'Witcher 3',
    nexusDomain: 'witcher3',
    pluginExtensions: ['.bundle', '.ws'],
    coopNote: 'Partagez le même modpack et vos scripts fusionnés.',
  },
  eldenring: {
    name: 'Elden Ring',
    shortName: 'Elden Ring',
    nexusDomain: 'eldenring',
    pluginExtensions: ['.dll', '.bin', '.dcx'],
    coopNote: 'Seamless Co-op exige exactement les mêmes mods et versions de regulation.bin.',
  },
  palworld: {
    name: 'Palworld',
    shortName: 'Palworld',
    nexusDomain: 'palworld',
    pluginExtensions: ['.pak', '.lua'],
    coopNote: 'Les mods .pak et UE4SS doivent correspondre entre l’hôte et les joueurs.',
  },
  lethalcompany: {
    name: 'Lethal Company',
    shortName: 'Lethal Company',
    nexusDomain: 'lethalcompany',
    pluginExtensions: ['.dll'],
    coopNote: 'Tous les joueurs doivent posséder exactement les mêmes plugins BepInEx.',
  },
  thesims4: {
    name: 'Les Sims 4',
    shortName: 'Sims 4',
    nexusDomain: 'thesims4',
    pluginExtensions: ['.package', '.ts4script'],
    coopNote: 'Pour S4MP (multijoueur), tous les fichiers .package et .ts4script doivent être identiques.',
  },
  sims4: {
    name: 'Les Sims 4',
    shortName: 'Sims 4',
    nexusDomain: 'thesims4',
    pluginExtensions: ['.package', '.ts4script'],
    coopNote: 'Pour S4MP (multijoueur), tous les fichiers .package et .ts4script doivent être identiques.',
  },
  subnautica: {
    name: 'Subnautica',
    shortName: 'Subnautica',
    nexusDomain: 'subnautica',
    pluginExtensions: ['.dll'],
    coopNote: 'Nitrox Coop exige les mêmes mods BepInEx/Nautilus sur chaque PC.',
  },
  subnauticabelowzero: {
    name: 'Subnautica: Below Zero',
    shortName: 'Subnautica BZ',
    nexusDomain: 'subnauticabelowzero',
    pluginExtensions: ['.dll'],
    coopNote: 'Synchronisez les plugins BepInEx pour éviter les conflits.',
  },
  bladeandsorcery: {
    name: 'Blade & Sorcery',
    shortName: 'Blade & Sorcery',
    nexusDomain: 'bladeandsorcery',
    pluginExtensions: ['.dll', 'manifest.json'],
    coopNote: 'Alignez la version du jeu et des mods.',
  },
  hogwartslegacy: {
    name: 'Hogwarts Legacy',
    shortName: 'Hogwarts Legacy',
    nexusDomain: 'hogwartslegacy',
    pluginExtensions: ['.pak'],
    coopNote: 'Attention aux conflits de fichiers .pak modifiant les mêmes tables.',
  },
  mountandblade2bannerlord: {
    name: 'Mount & Blade II: Bannerlord',
    shortName: 'Bannerlord',
    nexusDomain: 'mountandblade2bannerlord',
    pluginExtensions: ['.dll', 'SubModule.xml'],
    coopNote: 'Synchronisez Harmony, ButterLib et l’ordre des modules.',
  },
  monsterhunterworld: {
    name: 'Monster Hunter: World',
    shortName: 'MH World',
    nexusDomain: 'monsterhunterworld',
    pluginExtensions: ['.dll'],
    coopNote: 'Alignez Stracker’s Loader et les mods de quêtes coop.',
  },
  monsterhunterrise: {
    name: 'Monster Hunter Rise',
    shortName: 'MH Rise',
    nexusDomain: 'monsterhunterrise',
    pluginExtensions: ['.pak', '.lua'],
    coopNote: 'Synchronisez REFramework et les mods de gameplay.',
  },
  monsterhunterwilds: {
    name: 'Monster Hunter Wilds',
    shortName: 'MH Wilds',
    nexusDomain: 'monsterhunterwilds',
    pluginExtensions: ['.pak', '.lua'],
    coopNote: 'Synchronisez REFramework et les mods coop.',
  },
  minecraft: {
    name: 'Minecraft',
    shortName: 'Minecraft',
    nexusDomain: 'minecraft',
    pluginExtensions: ['.jar'],
    coopNote: 'Tous les mods serveur (.jar) doivent correspondre exactement.',
  },
  rimworld: {
    name: 'RimWorld',
    shortName: 'RimWorld',
    nexusDomain: 'rimworld',
    pluginExtensions: ['.dll', 'About.xml'],
    coopNote: 'RimWorld Multiplayer exige exactement la même liste et ordre de mods.',
  },
  nomanssky: {
    name: "No Man's Sky",
    shortName: "No Man's Sky",
    nexusDomain: 'nomanssky',
    pluginExtensions: ['.pak'],
    coopNote: 'Synchronisez vos fichiers .pak pour jouer ensemble.',
  },
  satisfactory: {
    name: 'Satisfactory',
    shortName: 'Satisfactory',
    nexusDomain: 'satisfactory',
    pluginExtensions: ['.pak', '.uplugin'],
    coopNote: 'Tous les joueurs doivent avoir les mêmes mods pour rejoindre la session.',
  },
  projectzomboid: {
    name: 'Project Zomboid',
    shortName: 'Project Zomboid',
    nexusDomain: 'projectzomboid',
    pluginExtensions: ['.lua', 'mod.info'],
    coopNote: 'Les versions de mods doivent être alignées avec l’hôte.',
  },
  terraria: {
    name: 'Terraria',
    shortName: 'Terraria',
    nexusDomain: 'terraria',
    pluginExtensions: ['.tmod'],
    coopNote: 'Synchronisez vos fichiers .tmod.',
  },
  readyornot: {
    name: 'Ready or Not',
    shortName: 'Ready or Not',
    nexusDomain: 'readyornot',
    pluginExtensions: ['.pak'],
    coopNote: 'Les mods de cartes et IA doivent correspondre entre coéquipiers.',
  },
  helldivers2: {
    name: 'Helldivers 2',
    shortName: 'Helldivers 2',
    nexusDomain: 'helldivers2',
    pluginExtensions: ['.patch_0'],
    coopNote: 'Principalement client-side (audio/skins).',
  },
  dragonsdogma2: {
    name: "Dragon's Dogma 2",
    shortName: "Dragon's Dogma 2",
    nexusDomain: 'dragonsdogma2',
    pluginExtensions: ['.pak', '.lua'],
    coopNote: 'Synchronisez REFramework et vos archives .pak.',
  },
  kingdomcomedeliverance: {
    name: 'Kingdom Come: Deliverance',
    shortName: 'KCD',
    nexusDomain: 'kingdomcomedeliverance',
    pluginExtensions: ['.pak'],
    coopNote: 'Vérifiez la compatibilité des fichiers .pak.',
  },
  kingdomcomedeliverance2: {
    name: 'Kingdom Come: Deliverance II',
    shortName: 'KCD II',
    nexusDomain: 'kingdomcomedeliverance2',
    pluginExtensions: ['.pak'],
    coopNote: 'Vérifiez la compatibilité des fichiers .pak.',
  },
  residentevil42023: {
    name: 'Resident Evil 4 Remake',
    shortName: 'RE4 Remake',
    nexusDomain: 'residentevil42023',
    pluginExtensions: ['.pak', '.lua'],
    coopNote: 'Alignez REFramework et les mods partagés.',
  },
  sekiro: {
    name: 'Sekiro: Shadows Die Twice',
    shortName: 'Sekiro',
    nexusDomain: 'sekiro',
    pluginExtensions: ['.dll', '.dcx'],
    coopNote: 'Synchronisez Mod Engine et les mods coop.',
  },
  darksouls3: {
    name: 'Dark Souls III',
    shortName: 'Dark Souls III',
    nexusDomain: 'darksouls3',
    pluginExtensions: ['.dll', '.dcx'],
    coopNote: 'Indispensable pour Seamless Co-op ou les overhauls en duo.',
  },
  factorio: {
    name: 'Factorio',
    shortName: 'Factorio',
    nexusDomain: 'factorio',
    pluginExtensions: ['.zip', '.lua'],
    coopNote: 'Tous les joueurs doivent avoir exactement les mêmes versions.',
  },
  hollowknight: {
    name: 'Hollow Knight',
    shortName: 'Hollow Knight',
    nexusDomain: 'hollowknight',
    pluginExtensions: ['.dll'],
    coopNote: 'Utile pour HKMP / Multiworld.',
  },
  contentwarning: {
    name: 'Content Warning',
    shortName: 'Content Warning',
    nexusDomain: 'contentwarning',
    pluginExtensions: ['.dll'],
    coopNote: 'Tous les joueurs doivent avoir les mêmes plugins BepInEx.',
  },
  repo: {
    name: 'R.E.P.O.',
    shortName: 'R.E.P.O.',
    nexusDomain: 'repo',
    pluginExtensions: ['.dll'],
    coopNote: 'Tous les joueurs doivent synchroniser leurs plugins BepInEx.',
  },
  peak: {
    name: 'PEAK',
    shortName: 'PEAK',
    nexusDomain: 'peak',
    pluginExtensions: ['.dll'],
    coopNote: 'Alignez vos plugins BepInEx pour jouer ensemble.',
  },
};

function prettifyGameId(rawId: string): string {
  return rawId
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function resolveVortexGameProfile(
  rawGameId: string,
  customName?: string,
  stagingPath?: string,
): GameProfile {
  const id = rawGameId.trim().toLowerCase();
  const known = KNOWN_VORTEX_GAMES[id];
  if (known) {
    return {
      id,
      name: customName || known.name,
      shortName: customName || known.shortName,
      nexusDomain: known.nexusDomain,
      defaultVortexPath:
        stagingPath || `C:\\Users\\<Nom>\\AppData\\Roaming\\Vortex\\${id}\\mods`,
      pluginExtensions: known.pluginExtensions,
      coopNote: known.coopNote,
    };
  }

  const pretty = customName || prettifyGameId(rawGameId) || rawGameId;
  return {
    id,
    name: pretty,
    shortName: pretty,
    nexusDomain: id.replace(/[^a-z0-9]/g, ''),
    defaultVortexPath:
      stagingPath || `C:\\Users\\<Nom>\\AppData\\Roaming\\Vortex\\${rawGameId}\\mods`,
    pluginExtensions: [
      '.esp',
      '.esm',
      '.esl',
      '.pak',
      '.dll',
      '.archive',
      '.reds',
      '.lua',
      '.jar',
      '.package',
      '.ts4script',
      '.tmod',
      '.uplugin',
      '.bundle',
      '.dcx',
      '.asi',
      '.ba2',
    ],
    coopNote: 'Jeu détecté dynamiquement depuis votre installation Vortex.',
  };
}

// Fallback defaults used only when no local Vortex installation has been detected yet (e.g. web preview)
export const VORTEX_GAMES: GameProfile[] = [
  resolveVortexGameProfile('skyrimse'),
  resolveVortexGameProfile('baldursgate3'),
  resolveVortexGameProfile('stardewvalley'),
  resolveVortexGameProfile('valheim'),
  resolveVortexGameProfile('cyberpunk2077'),
  resolveVortexGameProfile('fallout4'),
];

export const CATEGORY_LABELS: Record<ModCategory, string> = {
  framework: 'Framework / Core',
  gameplay: 'Gameplay',
  textures: 'Textures & Visuels',
  ui: 'Interface (UI)',
  audio: 'Audio & Sons',
  patch: 'Correctif / Patch',
  cosmetic: 'Cosmétique',
  other: 'Autre',
};

export const CATEGORY_LABELS_EN: Record<ModCategory, string> = {
  framework: 'Framework / Core',
  gameplay: 'Gameplay',
  textures: 'Textures & Visuals',
  ui: 'Interface (UI)',
  audio: 'Audio & Sounds',
  patch: 'Fix / Patch',
  cosmetic: 'Cosmetic',
  other: 'Other',
};

export function getCategoryLabel(category: ModCategory, lang: 'fr' | 'en' = 'fr'): string {
  return lang === 'en' ? CATEGORY_LABELS_EN[category] || category : CATEGORY_LABELS[category] || category;
}

export const PARTICULARITY_FILTERS: Array<{
  id: ParticularityFilter;
  label: string;
  description: string;
}> = [
  { id: 'all', label: 'Tous les mods', description: 'Comparer l’intégralité des mods installés' },
  {
    id: 'coop-required',
    label: 'Coop / Serveur requis',
    description: 'Uniquement les mods obligatoires pour éviter les désynchronisations en multijoueur',
  },
  {
    id: 'client-only',
    label: 'Client-side uniquement',
    description: 'Textures, HUD, sons et shaders locaux sans impact multijoueur',
  },
  { id: 'framework', label: 'Frameworks', description: 'SKSE, SMAPI, BepInEx, Script Extenders' },
  { id: 'gameplay', label: 'Gameplay', description: 'Quêtes, objets, classes, équilibrage' },
  { id: 'textures', label: 'Textures', description: 'Packs HD, éclairage, modèles 3D' },
  { id: 'ui', label: 'Interface', description: 'Menus, inventaires, cartes et HUD' },
  { id: 'patch', label: 'Correctifs', description: 'Correctifs de bugs et compatibilité' },
];

export const PARTICULARITY_FILTERS_EN: Array<{
  id: ParticularityFilter;
  label: string;
  description: string;
}> = [
  { id: 'all', label: 'All mods', description: 'Compare every installed mod' },
  {
    id: 'coop-required',
    label: 'Co-op / Server required',
    description: 'Only required gameplay/framework mods to avoid multiplayer desyncs',
  },
  {
    id: 'client-only',
    label: 'Client-side only',
    description: 'Local textures, HUD, audio and shaders without multiplayer impact',
  },
  { id: 'framework', label: 'Frameworks', description: 'SKSE, SMAPI, BepInEx, Script Extenders' },
  { id: 'gameplay', label: 'Gameplay', description: 'Quests, items, classes, balancing' },
  { id: 'textures', label: 'Textures', description: 'HD packs, lighting, 3D meshes' },
  { id: 'ui', label: 'Interface', description: 'Menus, inventories, maps and HUD' },
  { id: 'patch', label: 'Patches & Fixes', description: 'Bug fixes and compatibility patches' },
];

export function getParticularityFilters(lang: 'fr' | 'en' = 'fr') {
  return lang === 'en' ? PARTICULARITY_FILTERS_EN : PARTICULARITY_FILTERS;
}

export function getGameCoopNote(game: GameProfile, lang: 'fr' | 'en' = 'fr'): string {
  if (lang !== 'en') return game.coopNote;
  const enNotes: Record<string, string> = {
    skyrimse: 'Skyrim Together Reborn requires identical gameplay mods and frameworks.',
    skyrimspecialedition: 'Skyrim Together Reborn requires identical gameplay mods and frameworks.',
    skyrim: 'Make sure SKSE and active plugins match across players.',
    skyrimvr: 'Align SKSEVR and shared gameplay mods.',
    baldursgate3: 'BG3 multiplayer blocks joining if any single .pak file or version differs.',
    stardewvalley: 'SMAPI mods adding items, maps, or events must be synced.',
    valheim: 'Server/co-op BepInEx mods must match exactly.',
    cyberpunk2077: 'Great for sharing the exact same visual and gameplay modpack.',
    fallout4: 'Keep F4SE and unofficial patches aligned.',
    eldenring: 'Seamless Co-op requires matching mods and regulation.bin versions.',
    palworld: '.pak and UE4SS mods must match between host and players.',
    lethalcompany: 'All players must have identical BepInEx plugins.',
    thesims4: 'For S4MP multiplayer, all .package and .ts4script files must match.',
    sims4: 'For S4MP multiplayer, all .package and .ts4script files must match.',
    minecraft: 'All server mods (.jar) must match exactly.',
    rimworld: 'RimWorld Multiplayer requires the exact same mod list and load order.',
  };
  return (
    enNotes[game.id] ||
    'Game dynamically detected from your Vortex installation. Works for syncing any modpack.'
  );
}

export function getSampleProfileMods(gameId: string, variant: 'host' | 'friend' = 'host'): VortexMod[] {
  const now = new Date().toISOString();

  if (gameId === 'baldursgate3') {
    const base: VortexMod[] = [
      {
        id: 'bg3-1',
        name: 'BG3 Script Extender (Norbyte)',
        normalizedName: 'bg3 script extender norbyte',
        version: 'v19.0',
        author: 'Norbyte',
        category: 'framework',
        syncScope: 'coop-required',
        nexusModId: '2172',
        fileName: 'DWrite.dll',
        fileSizeBytes: 4_820_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['ScriptExtender.pak'],
      },
      {
        id: 'bg3-2',
        name: 'ImprovedUI ReleaseReady',
        normalizedName: 'improvedui releaseready',
        version: variant === 'host' ? '4.18.0' : '4.17.2',
        author: 'Djmr',
        category: 'ui',
        syncScope: 'coop-required',
        nexusModId: '366',
        fileName: 'ImprovedUI.pak',
        fileSizeBytes: 12_400_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['ImprovedUI.pak'],
      },
      {
        id: 'bg3-3',
        name: 'Party Limit Begone',
        normalizedName: 'party limit begone',
        version: '2.4.1',
        author: 'SildurFX',
        category: 'gameplay',
        syncScope: 'coop-required',
        nexusModId: '327',
        fileName: 'PartyLimitBegone.pak',
        fileSizeBytes: 1_950_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['PartyLimitBegone.pak'],
      },
      {
        id: 'bg3-4',
        name: '5e Spells',
        normalizedName: '5e spells',
        version: '2.1.4',
        author: 'DiZ91891',
        category: 'gameplay',
        syncScope: 'coop-required',
        nexusModId: '125',
        fileName: '5eSpells.pak',
        fileSizeBytes: 18_700_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['5eSpells.pak'],
      },
      {
        id: 'bg3-5',
        name: 'Native Camera Tweaks',
        normalizedName: 'native camera tweaks',
        version: '2.4.0',
        author: 'Ershin',
        category: 'ui',
        syncScope: 'client-only',
        nexusModId: '945',
        fileName: 'BG3NativeCameraTweaks.dll',
        fileSizeBytes: 940_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
      },
    ];

    if (variant === 'host') {
      base.push(
        {
          id: 'bg3-6',
          name: 'Tav’s Hair Salon',
          normalizedName: 'tavs hair salon',
          version: '1.10',
          author: 'Toarie',
          category: 'cosmetic',
          syncScope: 'coop-required',
          nexusModId: '213',
          fileName: 'TavsHairpack.pak',
          fileSizeBytes: 152_000_000,
          enabled: true,
          installedAt: now,
          source: 'sample',
          plugins: ['TavsHairpack.pak'],
        },
        {
          id: 'bg3-dup',
          name: 'ImprovedUI (Ancienne archive Vortex)',
          normalizedName: 'improvedui',
          version: '4.15.0',
          author: 'Djmr',
          category: 'ui',
          syncScope: 'coop-required',
          nexusModId: '366',
          fileName: 'ImprovedUI_Old.pak',
          fileSizeBytes: 11_900_000,
          enabled: true,
          installedAt: now,
          source: 'sample',
          plugins: ['ImprovedUI.pak'],
        },
      );
    } else {
      base.push({
        id: 'bg3-7',
        name: 'Bags Bags Bags Reforged',
        normalizedName: 'bags bags bags reforged',
        version: '1.5.2',
        author: 'Liareth',
        category: 'gameplay',
        syncScope: 'coop-required',
        nexusModId: '5422',
        fileName: 'BagsBagsBags.pak',
        fileSizeBytes: 3_100_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['BagsBagsBags.pak'],
      });
    }
    return base;
  }

  const base: VortexMod[] = [
    {
      id: 'sky-1',
      name: 'SKSE64 — Skyrim Script Extender',
      normalizedName: 'skse64 skyrim script extender',
      version: '2.2.6',
      author: 'Ianpatt & Behippo',
      category: 'framework',
      syncScope: 'coop-required',
      nexusModId: '30379',
      fileName: 'skse64_2_02_06.7z',
      fileSizeBytes: 2_480_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
    },
    {
      id: 'sky-2',
      name: 'Address Library for SKSE Plugins',
      normalizedName: 'address library for skse plugins',
      version: '11.0',
      author: 'meh321',
      category: 'framework',
      syncScope: 'coop-required',
      nexusModId: '32444',
      fileName: 'All in one (1.6.X)-32444-11-1707902394.zip',
      fileSizeBytes: 16_200_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
    },
    {
      id: 'sky-3',
      name: 'Unofficial Skyrim Special Edition Patch (USSEP)',
      normalizedName: 'unofficial skyrim special edition patch ussep',
      version: variant === 'host' ? '4.3.2' : '4.3.0a',
      author: 'Arthmoor',
      category: 'patch',
      syncScope: 'coop-required',
      nexusModId: '266',
      fileName: 'USSEP-266-4-3-2.7z',
      fileSizeBytes: 312_000_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['Unofficial Skyrim Special Edition Patch.esp'],
    },
    {
      id: 'sky-4',
      name: 'SkyUI',
      normalizedName: 'skyui',
      version: '5.2SE',
      author: 'schlangster',
      category: 'ui',
      syncScope: 'client-only',
      nexusModId: '12604',
      fileName: 'SkyUI_5_2_SE-12604-5-2SE.7z',
      fileSizeBytes: 4_150_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['SkyUI_SE.esp'],
    },
    {
      id: 'sky-5',
      name: 'Skyrim Together Reborn',
      normalizedName: 'skyrim together reborn',
      version: '1.6.0',
      author: 'Tilted Phoques',
      category: 'gameplay',
      syncScope: 'coop-required',
      nexusModId: '69993',
      fileName: 'SkyrimTogetherReborn-69993-1-6-0.zip',
      fileSizeBytes: 48_900_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['SkyrimTogether.esp'],
    },
    {
      id: 'sky-6',
      name: 'Ordinator - Perks of Skyrim',
      normalizedName: 'ordinator perks of skyrim',
      version: '9.31.0',
      author: 'EnaiSiaion',
      category: 'gameplay',
      syncScope: 'coop-required',
      nexusModId: '1137',
      fileName: 'Ordinator-1137-9-31-0.zip',
      fileSizeBytes: 24_600_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['Ordinator - Perks of Skyrim.esp'],
    },
    {
      id: 'sky-7',
      name: 'Static Mesh Improvement Mod (SMIM)',
      normalizedName: 'static mesh improvement mod smim',
      version: '2.08',
      author: 'Brumbek',
      category: 'textures',
      syncScope: 'client-only',
      nexusModId: '659',
      fileName: 'SMIM-659-2-08.7z',
      fileSizeBytes: 942_000_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['SMIM-SE-Merged-All.esp'],
    },
  ];

  if (variant === 'host') {
    base.push(
      {
        id: 'sky-8',
        name: 'Apocalypse - Magic of Skyrim',
        normalizedName: 'apocalypse magic of skyrim',
        version: '9.45.0',
        author: 'EnaiSiaion',
        category: 'gameplay',
        syncScope: 'coop-required',
        nexusModId: '1090',
        fileName: 'Apocalypse-1090-9-45-0.zip',
        fileSizeBytes: 62_300_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['Apocalypse - Magic of Skyrim.esp'],
      },
      {
        id: 'sky-9',
        name: 'Sounds of Skyrim Complete SE',
        normalizedName: 'sounds of skyrim complete se',
        version: '3.0',
        author: 'tony971',
        category: 'audio',
        syncScope: 'client-only',
        nexusModId: '8286',
        fileName: 'SoundsOfSkyrim-8286-3-0.7z',
        fileSizeBytes: 188_000_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['SoS_Complete.esp'],
      },
      {
        id: 'sky-dup',
        name: 'SkyUI 5.1 SE (Ancienne copie Vortex)',
        normalizedName: 'skyui',
        version: '5.1SE',
        author: 'schlangster',
        category: 'ui',
        syncScope: 'client-only',
        nexusModId: '12604',
        fileName: 'SkyUI_5_1_SE-12604-5-1SE.7z',
        fileSizeBytes: 4_020_000,
        enabled: true,
        installedAt: now,
        source: 'sample',
        plugins: ['SkyUI_SE.esp'],
      },
    );
  } else {
    base.push({
      id: 'sky-10',
      name: 'Immersive Citizens - AI Overhaul',
      normalizedName: 'immersive citizens ai overhaul',
      version: '0.4.0.2',
      author: 'Shurah',
      category: 'gameplay',
      syncScope: 'coop-required',
      nexusModId: '173',
      fileName: 'ImmersiveCitizens-173-0-4-0-2.7z',
      fileSizeBytes: 11_800_000,
      enabled: true,
      installedAt: now,
      source: 'sample',
      plugins: ['Immersive Citizens - AI Overhaul.esp'],
    });
  }

  return base;
}

export function generateVortexPowerShellExporter(game: GameProfile): string {
  return `# VortexLink — Script d'export automatique depuis Vortex (Windows)
# Exécutez ce script via PowerShell : clic droit -> "Exécuter avec PowerShell"
$ErrorActionPreference = "SilentlyContinue"
$gameId = "${game.id}"
$defaultPaths = @(
  "$env:APPDATA\\Vortex\\$gameId\\mods",
  "$env:USERPROFILE\\AppData\\Roaming\\Vortex\\$gameId\\mods",
  "D:\\Vortex Mods\\$gameId",
  "C:\\Vortex Mods\\$gameId"
)

$stagingDir = $defaultPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $stagingDir) {
  $stagingDir = Read-Host "Chemin de votre dossier Staging Vortex pour ${game.name}"
}

if (-not (Test-Path $stagingDir)) {
  Write-Host "Dossier introuvable : $stagingDir" -ForegroundColor Red
  exit 1
}

$mods = @()
Get-ChildItem -Path $stagingDir -Directory | ForEach-Object {
  $folderName = $_.Name
  $modId = $null
  $version = "1.0"
  if ($folderName -match "-(\\d+)-([0-9A-Za-z._-]+)-\\d+$") {
    $modId = $Matches[1]
    $version = $Matches[2] -replace "-", "."
  }
  $plugins = @(Get-ChildItem -Path $_.FullName -Recurse -File | Where-Object { $_.Extension -in @('.esp','.esm','.esl','.pak','.dll','.jar','.package') } | Select-Object -ExpandProperty Name)
  $size = (Get-ChildItem -Path $_.FullName -Recurse -File | Measure-Object -Property Length -Sum).Sum

  $mods += [PSCustomObject]@{
    name = $folderName
    version = $version
    nexusModId = $modId
    fileName = $folderName
    fileSizeBytes = if ($size) { $size } else { 0 }
    enabled = $true
    plugins = $plugins
  }
}

$outFile = "$env:USERPROFILE\\Desktop\\vortexlink-$gameId-export.json"
$payload = [PSCustomObject]@{
  exportedAt = (Get-Date).ToString("o")
  gameId = $gameId
  stagingPath = $stagingDir
  mods = $mods
}
$payload | ConvertTo-Json -Depth 5 | Out-File -FilePath $outFile -Encoding UTF8
Write-Host "Export terminé ! Fichier créé sur votre Bureau : $outFile ($($mods.Count) mods)" -ForegroundColor Green
Pause
`;
}

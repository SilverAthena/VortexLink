import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderSearch,
  Layers,
  Lock,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Stethoscope,
  Terminal,
  XCircle,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type { GameProfile, VortexMod } from '../types/vortex';
import type { DeployedModDetail, GameLaunchTestResult } from '../utils/serverConfig';
import { ModGuardAuditPanel } from './ModGuardAuditPanel';

interface GameDiagnosticViewProps {
  game: GameProfile;
  stagingPath: string | null;
  mods: VortexMod[];
  externalFolders?: string[];
  initialMode?: 'guard' | 'launch';
  onLinkExternalFolder?: (folderPath: string) => void;
  onModsChanged?: () => void;
}

interface BisectStepLog {
  step: number;
  testedCount: number;
  status: 'survived' | 'crashed' | 'error';
  message: string;
}

interface BisectVerdict {
  kind: 'single' | 'conflict' | 'baseline-crash' | 'multiple-or-inconclusive';
  modName?: string;
  summary: string;
  details: string;
}

type ChunkGroupingMode = 'smart' | 'quarters' | 'size25' | 'size50';

interface ModChunk {
  id: string;
  label: string;
  badge?: string;
  mods: string[];
}

function buildModChunks(
  deployedMods: string[],
  modDetails: DeployedModDetail[],
  mode: ChunkGroupingMode,
  isEn: boolean,
): ModChunk[] {
  if (deployedMods.length === 0) return [];
  const detailMap = new Map(modDetails.map((d) => [d.name, d]));

  if (mode === 'smart') {
    const codeMods = deployedMods.filter((m) => detailMap.get(m)?.hasCodeOrScript);
    const otherMods = deployedMods.filter((m) => !detailMap.get(m)?.hasCodeOrScript);
    const chunks: ModChunk[] = [];
    if (codeMods.length > 0) {
      chunks.push({
        id: 'chunk-code',
        label: isEn ? 'Priority: Scripts, DLLs & Plugins' : 'Prioritaire : Scripts, DLL & Plugins',
        badge: isEn ? 'Most likely' : 'Le plus fréquent',
        mods: codeMods,
      });
    }
    const batchSize = 45;
    for (let i = 0; i < otherMods.length; i += batchSize) {
      const idx = Math.floor(i / batchSize) + 1;
      chunks.push({
        id: `chunk-assets-${idx}`,
        label: isEn ? `Assets & Archives #${idx}` : `Paquet Archives / Textures #${idx}`,
        mods: otherMods.slice(i, i + batchSize),
      });
    }
    return chunks;
  }

  const chunkSize =
    mode === 'quarters'
      ? Math.max(1, Math.ceil(deployedMods.length / 4))
      : mode === 'size25'
        ? 25
        : 50;

  const chunks: ModChunk[] = [];
  for (let i = 0; i < deployedMods.length; i += chunkSize) {
    const idx = Math.floor(i / chunkSize) + 1;
    chunks.push({
      id: `chunk-${mode}-${idx}`,
      label: isEn ? `Chunk #${idx}` : `Paquet #${idx}`,
      mods: deployedMods.slice(i, i + chunkSize),
    });
  }
  return chunks;
}

const EXE_STORAGE_KEY = 'vortexlink_game_exe_by_game_v1';
const REQ_STORAGE_KEY = 'vortexlink_pinned_requirements_v1';

const CORE_REQUIREMENT_PATTERN =
  /cyber\s*engine\s*tweaks|\bcet\b|red4ext|archivexl|tweakxl|redscript|codeware|native\s*settings|mod\s*settings|input\s*loader|material\s*and\s*texture\s*override|equipment[- ]?ex|virtual\s*atelier|browser\s*extension|audioware|reddata|redhottools|address\s*library|\bskse\b|\bf4se\b|\bsfse\b|\bskyui\b|\bussep\b|\bmcm\b|papyrusutil|jcontainers|spell\s*perk\s*item\s*distributor|\bspid\b|improvedui|\bimpui\b|mod\s*fixer|content\s*patcher|spacecore|xml\s*injector|lot\s*51|bepinex|fabric[-_ ]?api|architectury|cloth[-_ ]?config|geckolib|curios|kotlin\s*for\s*forge|fabric[-_ ]?language[-_ ]?kotlin|ferritecore|lithium|moonlight|bookshelf|\bbalm\b|collective|puzzleslib|forgeconfigapiport|framework|core\s*library|dependency|requirements/i;

function isLikelyCoreRequirement(modName: string): boolean {
  return CORE_REQUIREMENT_PATTERN.test(modName || '');
}

function loadSavedExe(gameId: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(EXE_STORAGE_KEY) || '{}') as Record<string, string>;
    return map[gameId] || '';
  } catch {
    return '';
  }
}

function saveExe(gameId: string, exePath: string): void {
  try {
    const map = JSON.parse(localStorage.getItem(EXE_STORAGE_KEY) || '{}') as Record<string, string>;
    map[gameId] = exePath;
    localStorage.setItem(EXE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function loadSavedRequirements(gameId: string): string[] | null {
  try {
    const map = JSON.parse(localStorage.getItem(REQ_STORAGE_KEY) || '{}') as Record<string, string[]>;
    return Array.isArray(map[gameId]) ? map[gameId] : null;
  } catch {
    return null;
  }
}

function saveRequirements(gameId: string, mods: string[]): void {
  try {
    const map = JSON.parse(localStorage.getItem(REQ_STORAGE_KEY) || '{}') as Record<string, string[]>;
    map[gameId] = mods;
    localStorage.setItem(REQ_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function GameDiagnosticView({
  game,
  stagingPath,
  mods,
  externalFolders = [],
  initialMode = 'guard',
  onLinkExternalFolder,
  onModsChanged,
}: GameDiagnosticViewProps) {
  const { prefs, t } = usePreferences();
  const isEn = prefs.language === 'en';
  const hasNative = Boolean(typeof window !== 'undefined' && window.vortexNative?.runGameLaunchTest);
  const [diagMode, setDiagMode] = useState<'guard' | 'launch'>(initialMode);

  useEffect(() => {
    setDiagMode(initialMode);
  }, [initialMode]);

  const [exePath, setExePath] = useState<string>(() => loadSavedExe(game.id));
  const [candidates, setCandidates] = useState<string[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [durationSec, setDurationSec] = useState<number>(prefs.gameTestDurationSec || 25);
  const [keepOpen, setKeepOpen] = useState<boolean>(prefs.keepGameOpenDefault);

  const [testing, setTesting] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [lastResult, setLastResult] = useState<GameLaunchTestResult | null>(null);

  // 50/50 Bisector & Smart Chunks state
  const [bisecting, setBisecting] = useState(false);
  const [bisectLogs, setBisectLogs] = useState<BisectStepLog[]>([]);
  const [bisectTotalMods, setBisectTotalMods] = useState<number>(0);
  const [bisectVerdict, setBisectVerdict] = useState<BisectVerdict | null>(null);
  const [bisectError, setBisectError] = useState<string | null>(null);
  const [modsTemporarilyMoved, setModsTemporarilyMoved] = useState(false);
  const abortBisectRef = useRef(false);

  // Chunks & Pinned Requirements state
  const [deployedModsList, setDeployedModsList] = useState<string[]>([]);
  const [deployedModDetails, setDeployedModDetails] = useState<DeployedModDetail[]>([]);
  const [pinnedRequirements, setPinnedRequirements] = useState<string[]>(
    () => loadSavedRequirements(game.id) || [],
  );
  const [reqPickerOpen, setReqPickerOpen] = useState(false);
  const [reqSearch, setReqSearch] = useState('');
  const [loadingChunks, setLoadingChunks] = useState(false);
  const [chunkMode, setChunkMode] = useState<ChunkGroupingMode>('smart');
  const [chunkStatus, setChunkStatus] = useState<
    Record<string, 'untested' | 'testing' | 'survived' | 'crashed'>
  >({});
  const [expandedChunkId, setExpandedChunkId] = useState<string | null>(null);

  const activePinnedSet = useMemo(() => new Set(pinnedRequirements), [pinnedRequirements]);

  const testableDeployedMods = useMemo(
    () => deployedModsList.filter((m) => !activePinnedSet.has(m)),
    [deployedModsList, activePinnedSet],
  );

  const chunks = useMemo(
    () => buildModChunks(testableDeployedMods, deployedModDetails, chunkMode, isEn),
    [testableDeployedMods, deployedModDetails, chunkMode, isEn],
  );

  const estimatedBisectLaunches = useMemo(() => {
    const count = testableDeployedMods.length || mods.length;
    if (count < 2) return 0;
    return Math.ceil(Math.log2(count)) + 1;
  }, [testableDeployedMods.length, mods.length]);

  const updatePinnedRequirements = (next: string[]) => {
    const deduped = Array.from(new Set(next)).sort((a, b) => a.localeCompare(b));
    setPinnedRequirements(deduped);
    saveRequirements(game.id, deduped);
    setChunkStatus({});
  };

  const togglePinnedRequirement = (modName: string) => {
    if (activePinnedSet.has(modName)) {
      updatePinnedRequirements(pinnedRequirements.filter((m) => m !== modName));
    } else {
      updatePinnedRequirements([...pinnedRequirements, modName]);
    }
  };

  const handleAutoDetectRequirements = (sourceList?: string[]) => {
    const pool = sourceList || deployedModsList;
    const detected = pool.filter((m) => isLikelyCoreRequirement(m));
    updatePinnedRequirements(detected);
  };

  // Reload saved exe & pinned requirements when switching games
  useEffect(() => {
    setExePath(loadSavedExe(game.id));
    setPinnedRequirements(loadSavedRequirements(game.id) || []);
    setCandidates([]);
    setLastResult(null);
    setBisectVerdict(null);
    setBisectLogs([]);
    setBisectTotalMods(0);
    setBisectError(null);
    setDeployedModsList([]);
    setDeployedModDetails([]);
    setChunkStatus({});
    setExpandedChunkId(null);
    setReqPickerOpen(false);
    setReqSearch('');
  }, [game.id]);

  // Live countdown while test runs
  useEffect(() => {
    if ((!testing && !bisecting) || countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [testing, bisecting, countdown]);

  const handleLoadDeployedChunks = async () => {
    if (!exePath.trim() || !window.vortexNative?.bisectPrepare) return;
    setLoadingChunks(true);
    setBisectError(null);
    try {
      const prep = await window.vortexNative.bisectPrepare(
        stagingPath || '',
        exePath.trim(),
        game.id,
      );
      if (!prep.ok || prep.deployedMods.length === 0) {
        setBisectError(
          prep.error ||
            (isEn
              ? 'No deployed Vortex mods found for this executable.'
              : 'Aucun mod déployé par Vortex trouvé pour cet exécutable.'),
        );
        return;
      }
      setDeployedModsList(prep.deployedMods);
      setDeployedModDetails(prep.modDetails || []);
      setBisectTotalMods(prep.deployedMods.length);
      setChunkStatus({});
      // On first load for this game, automatically pre-pin well-known core frameworks so dependent mods don't false-crash
      if (loadSavedRequirements(game.id) === null) {
        handleAutoDetectRequirements(prep.deployedMods);
      }
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleDetectExe = async () => {
    if (!window.vortexNative?.detectGameExe) return;
    setDetecting(true);
    try {
      const res = await window.vortexNative.detectGameExe(game.id, game.name);
      if (res.ok && res.exePath) {
        setExePath(res.exePath);
        saveExe(game.id, res.exePath);
        setCandidates(res.candidates || [res.exePath]);
      } else {
        setCandidates([]);
      }
    } finally {
      setDetecting(false);
    }
  };

  const handlePickExe = async () => {
    if (!window.vortexNative?.pickGameExe) return;
    const picked = await window.vortexNative.pickGameExe();
    if (picked) {
      setExePath(picked);
      saveExe(game.id, picked);
    }
  };

  const handleRunLaunchTest = async () => {
    if (!window.vortexNative?.runGameLaunchTest || !exePath.trim()) return;
    setTesting(true);
    setCountdown(durationSec);
    setLastResult(null);
    try {
      const res = await window.vortexNative.runGameLaunchTest({
        exePath: exePath.trim(),
        durationSec,
        keepOpen,
        gameId: game.id,
        modNames: mods.map((m) => m.name),
      });
      setLastResult(res);
    } finally {
      setTesting(false);
      setCountdown(0);
    }
  };

  const handleStopGame = async () => {
    abortBisectRef.current = true;
    if (window.vortexNative?.stopGameProcess) {
      await window.vortexNative.stopGameProcess(lastResult?.pid);
    }
    setTesting(false);
    setCountdown(0);
  };

  const handleRestoreAllMods = async () => {
    if (!window.vortexNative?.bisectRestoreAllMods) return;
    const res = await window.vortexNative.bisectRestoreAllMods(stagingPath || '', exePath.trim());
    if (res.ok) {
      setModsTemporarilyMoved(false);
      setBisectLogs((prev) => [
        ...prev,
        {
          step: prev.length + 1,
          testedCount: bisectTotalMods || mods.length,
          status: 'survived',
          message: isEn
            ? `Restored ${res.restoredCount} deployed mod file(s) back to the game folder.`
            : `${res.restoredCount} fichier(s) de mods restauré(s) dans le dossier du jeu.`,
        },
      ]);
    }
  };

  const handleTestChunks = async (targetChunks: ModChunk[]) => {
    if (
      !exePath.trim() ||
      targetChunks.length === 0 ||
      !window.vortexNative?.bisectSetActiveMods ||
      !window.vortexNative?.bisectRestoreAllMods ||
      !window.vortexNative?.runGameLaunchTest
    ) {
      return;
    }

    abortBisectRef.current = false;
    setBisecting(true);
    setBisectError(null);
    setBisectVerdict(null);

    const safeStaging = stagingPath || '';
    const trimmedExe = exePath.trim();
    const stepDuration = Math.max(10, Math.min(25, durationSec));
    const activeReqs = pinnedRequirements.filter((m) => deployedModsList.includes(m));

    try {
      setModsTemporarilyMoved(true);
      for (const chunk of targetChunks) {
        if (abortBisectRef.current) break;

        setChunkStatus((prev) => ({ ...prev, [chunk.id]: 'testing' }));
        const modsForRun = Array.from(new Set([...activeReqs, ...chunk.mods]));
        const moveRes = await window.vortexNative.bisectSetActiveMods(
          safeStaging,
          modsForRun,
          trimmedExe,
          game.id,
        );
        if (!moveRes.ok) {
          setBisectError(
            moveRes.error ||
              (isEn
                ? 'Error while quarantining this mod chunk.'
                : 'Erreur lors de la mise en quarantaine du paquet.'),
          );
          setChunkStatus((prev) => ({ ...prev, [chunk.id]: 'untested' }));
          break;
        }

        setCountdown(stepDuration);
        const res = await window.vortexNative.runGameLaunchTest({
          exePath: trimmedExe,
          durationSec: stepDuration,
          keepOpen: false,
          gameId: game.id,
          modNames: modsForRun,
        });
        setLastResult(res);
        if (abortBisectRef.current) break;

        const crashed = res.status === 'crashed' || res.status === 'spawn-error';
        setChunkStatus((prev) => ({
          ...prev,
          [chunk.id]: crashed ? 'crashed' : 'survived',
        }));

        const reqNote =
          activeReqs.length > 0
            ? isEn
              ? ` + ${activeReqs.length} reqs`
              : ` + ${activeReqs.length} prérequis`
            : '';

        setBisectLogs((prev) => [
          ...prev,
          {
            step: prev.length + 1,
            testedCount: chunk.mods.length,
            status: crashed ? 'crashed' : 'survived',
            message: crashed
              ? isEn
                ? `Chunk "${chunk.label}" (${chunk.mods.length} mods${reqNote}) CRASHED — culprit is inside this chunk!`
                : `Paquet « ${chunk.label} » (${chunk.mods.length} mods${reqNote}) : CRASH détecté — le mod coupable est dans ce paquet !`
              : isEn
                ? `Chunk "${chunk.label}" (${chunk.mods.length} mods${reqNote}) booted cleanly.`
                : `Paquet « ${chunk.label} » (${chunk.mods.length} mods${reqNote}) : démarrage sans crash.`,
          },
        ]);

        // When scanning multiple chunks sequentially, stop as soon as we find the crashing chunk!
        if (crashed && targetChunks.length > 1) {
          setExpandedChunkId(chunk.id);
          break;
        }
      }
    } finally {
      await window.vortexNative.bisectRestoreAllMods(safeStaging, trimmedExe);
      setModsTemporarilyMoved(false);
      setBisecting(false);
      setCountdown(0);
    }
  };

  const handleRunBisect = async (subsetMods?: string[], subsetLabel?: string) => {
    if (
      !exePath.trim() ||
      !window.vortexNative?.bisectPrepare ||
      !window.vortexNative?.bisectSetActiveMods ||
      !window.vortexNative?.bisectRestoreAllMods ||
      !window.vortexNative?.runGameLaunchTest
    ) {
      return;
    }

    abortBisectRef.current = false;
    setBisecting(true);
    setBisectLogs([]);
    setBisectVerdict(null);
    setBisectError(null);

    const safeStaging = stagingPath || '';
    const trimmedExe = exePath.trim();
    const stepDuration = Math.max(10, Math.min(25, durationSec));
    let step = 0;

    const pushLog = (testedCount: number, status: BisectStepLog['status'], message: string) => {
      step += 1;
      const entryStep = step;
      setBisectLogs((prev) => [...prev, { step: entryStep, testedCount, status, message }]);
    };

    try {
      // STEP 0: Read Vortex's real vortex.deployment.json in the game directory
      const prep = await window.vortexNative.bisectPrepare(safeStaging, trimmedExe, game.id);
      if (!prep.ok || prep.deployedMods.length < 2) {
        setBisectError(
          prep.error ||
            (isEn
              ? 'At least 2 deployed Vortex mods are required in the game folder. Click "Deploy Mods" in Vortex first.'
              : 'Il faut au moins 2 mods réellement déployés par Vortex dans le dossier du jeu. Cliquez d’abord sur « Deploy Mods » dans Vortex.'),
        );
        return;
      }

      const allDeployedMods = [...prep.deployedMods];
      setDeployedModsList(allDeployedMods);
      setDeployedModDetails(prep.modDetails || []);

      // Always keep pinned core requirements active so dependent mods don't falsely crash!
      const activeReqs = pinnedRequirements.filter((m) => allDeployedMods.includes(m));
      const activeReqSet = new Set(activeReqs);
      const withReqs = (list: string[]) => Array.from(new Set([...activeReqs, ...list]));

      const targetPool =
        subsetMods && subsetMods.length >= 2
          ? subsetMods.filter((m) => !activeReqSet.has(m))
          : allDeployedMods.filter((m) => !activeReqSet.has(m));

      if (targetPool.length < 2) {
        setBisectError(
          isEn
            ? 'Unpin some requirements so at least 2 mods remain to bisect.'
            : 'Décochez quelques prérequis pour qu’il reste au moins 2 mods à tester.',
        );
        return;
      }
      setBisectTotalMods(targetPool.length);

      // STEP 1: Mandatory baseline test (ONLY pinned requirements active, 0 other mods)
      setModsTemporarilyMoved(true);
      if (!subsetMods) {
        const baseMove = await window.vortexNative.bisectSetActiveMods(
          safeStaging,
          activeReqs,
          trimmedExe,
          game.id,
        );
        if (!baseMove.ok) {
          setBisectError(
            baseMove.error ||
              (isEn
                ? 'Unable to quarantine deployed mods.'
                : 'Impossible de mettre les mods déployés en quarantaine.'),
          );
          return;
        }

        setCountdown(stepDuration);
        const baselineRes = await window.vortexNative.runGameLaunchTest({
          exePath: trimmedExe,
          durationSec: stepDuration,
          keepOpen: false,
          gameId: game.id,
          modNames: activeReqs,
        });
        setLastResult(baselineRes);
        if (abortBisectRef.current) return;

        if (baselineRes.status === 'crashed' || baselineRes.status === 'spawn-error') {
          const hadReqs = activeReqs.length > 0;
          pushLog(
            activeReqs.length,
            'crashed',
            hadReqs
              ? isEn
                ? `Baseline test (${activeReqs.length} pinned requirements ONLY) CRASHED — one of your core frameworks itself is crashing!`
                : `Test de référence (${activeReqs.length} prérequis seuls, 0 autre mod) : CRASH — l’un de vos prérequis / frameworks lui-même est en cause !`
              : isEn
                ? `Baseline test (0 Vortex mods active, ${baseMove.movedFilesCount ?? 0} files quarantined) STILL CRASHED — none of your Vortex mods is the sole cause.`
                : `Test de référence (0 mod Vortex actif, ${baseMove.movedFilesCount ?? 0} fichiers isolés) : CRASH quand même — le problème ne vient pas d’un mod Vortex isolé.`,
          );
          setBisectVerdict({
            kind: 'baseline-crash',
            summary: hadReqs
              ? isEn
                ? `The game already crashes with ONLY your ${activeReqs.length} pinned requirement(s) active`
                : `Le jeu crash déjà avec uniquement vos ${activeReqs.length} prérequis épinglés`
              : isEn
                ? 'The game still crashes even with ALL Vortex mods disabled (0 mods active)'
                : 'Le jeu crash même avec TOUS les mods Vortex désactivés (0 mod actif)',
            details: hadReqs
              ? isEn
                ? 'One of your core requirements (e.g., RED4ext, CET, ArchiveXL, TweakXL, Redscript, SKSE) is likely outdated for your current game version. Unpin requirements and run 50/50 on them to pinpoint which framework is broken.'
                : 'L’un de vos frameworks/prérequis épinglés (ex : RED4ext, CET, ArchiveXL, TweakXL, Redscript, SKSE) n’est probablement plus à jour pour votre version du jeu. Décochez les prérequis dans le panneau ci-dessous puis relancez pour identifier le framework en cause.'
              : isEn
                ? 'Because the crash happens with 0 Vortex mods deployed, the culprit is outside Vortex (an unmanaged DLL/script extender like RED4ext, CET, SKSE, ReShade, corrupted r6/cache, outdated game patch, or missing Steam/launcher context). Check the log excerpts above or verify game files in Steam/GOG.'
                : 'Comme le crash arrive encore avec 0 mod Vortex actif, la cause est en dehors des mods Vortex : fichier/DLL manuel resté dans le dossier du jeu (RED4ext, Cyber Engine Tweaks, SKSE, ReShade), cache corrompu (ex : r6\\cache), mise à jour du jeu incompatible avec un outil installé manuellement, ou vérification des fichiers du jeu nécessaire dans Steam/GOG.',
          });
          return;
        }

        pushLog(
          activeReqs.length,
          'survived',
          activeReqs.length > 0
            ? isEn
              ? `Baseline test (${activeReqs.length} pinned requirements only) booted cleanly! Keeping them active while bisecting the remaining ${targetPool.length} mods.`
              : `Test de référence (${activeReqs.length} prérequis seuls) réussi ! Ils resteront actifs pendant la recherche sur les ${targetPool.length} autres mods.`
            : isEn
              ? `Baseline test (0 Vortex mods) booted cleanly! Confirmed the crash is caused by one of your ${allDeployedMods.length} deployed mods.`
              : `Test de référence (0 mod Vortex) réussi ! Confirmé : le crash vient bien d’un de vos ${allDeployedMods.length} mods déployés.`,
        );
      } else if (subsetLabel) {
        pushLog(
          targetPool.length,
          'survived',
          isEn
            ? `Targeted 50/50 search inside "${subsetLabel}" (${targetPool.length} mods${activeReqs.length > 0 ? ` + ${activeReqs.length} pinned requirements` : ''}).`
            : `Recherche 50/50 ciblée dans « ${subsetLabel} » (${targetPool.length} mods${activeReqs.length > 0 ? ` + ${activeReqs.length} prérequis toujours actifs` : ''}).`,
        );
      }

      // STEP 2: Real 50/50 Bisection on actually deployed Vortex mods (always keeping pinned requirements active)
      let suspects = [...targetPool];

      while (suspects.length > 1 && !abortBisectRef.current) {
        const mid = Math.ceil(suspects.length / 2);
        const firstHalf = suspects.slice(0, mid);
        const secondHalf = suspects.slice(mid);
        const modsForStep = withReqs(firstHalf);

        const moveRes = await window.vortexNative.bisectSetActiveMods(
          safeStaging,
          modsForStep,
          trimmedExe,
          game.id,
        );
        if (!moveRes.ok) {
          setBisectError(
            moveRes.error ||
              (isEn
                ? 'Error while quarantining deployed mods.'
                : 'Erreur lors de la quarantaine des mods déployés.'),
          );
          return;
        }

        setCountdown(stepDuration);
        const testRes = await window.vortexNative.runGameLaunchTest({
          exePath: trimmedExe,
          durationSec: stepDuration,
          keepOpen: false,
          gameId: game.id,
          modNames: modsForStep,
        });
        setLastResult(testRes);

        if (abortBisectRef.current) return;

        if (testRes.status === 'crashed' || testRes.status === 'spawn-error') {
          pushLog(
            firstHalf.length,
            'crashed',
            isEn
              ? `Crash detected with first half (${firstHalf.length} mods${activeReqs.length > 0 ? ` + ${activeReqs.length} reqs` : ''}) — narrowing down inside this group.`
              : `Crash détecté avec la 1re moitié (${firstHalf.length} mods${activeReqs.length > 0 ? ` + ${activeReqs.length} prérequis` : ''}) — le coupable est dans ce groupe.`,
          );
          suspects = firstHalf;
        } else {
          pushLog(
            firstHalf.length,
            'survived',
            isEn
              ? `Game booted cleanly with first half (${firstHalf.length} mods) — switching to second half (${secondHalf.length} mods).`
              : `Le jeu a démarré sans crash avec la 1re moitié (${firstHalf.length} mods) — passage à la 2e moitié (${secondHalf.length} mods).`,
          );
          suspects = secondHalf;
        }
      }

      // STEP 3: Mandatory Double Verification before accusing ANY single mod!
      if (!abortBisectRef.current && suspects.length === 1) {
        const candidate = suspects[0];

        // 3a. Verify candidate ALONE (+ pinned requirements so it has its dependencies!)
        const candidateWithReqs = withReqs([candidate]);
        await window.vortexNative.bisectSetActiveMods(
          safeStaging,
          candidateWithReqs,
          trimmedExe,
          game.id,
        );
        setCountdown(stepDuration);
        const aloneRes = await window.vortexNative.runGameLaunchTest({
          exePath: trimmedExe,
          durationSec: stepDuration,
          keepOpen: false,
          gameId: game.id,
          modNames: candidateWithReqs,
        });
        setLastResult(aloneRes);
        if (abortBisectRef.current) return;

        const crashesAlone = aloneRes.status === 'crashed' || aloneRes.status === 'spawn-error';

        // 3b. Verify ALL mods EXCEPT candidate (proves whether disabling it actually fixes the game!)
        const allExceptCandidate = allDeployedMods.filter((m) => m !== candidate);
        await window.vortexNative.bisectSetActiveMods(
          safeStaging,
          allExceptCandidate,
          trimmedExe,
          game.id,
        );
        setCountdown(stepDuration);
        const withoutRes = await window.vortexNative.runGameLaunchTest({
          exePath: trimmedExe,
          durationSec: stepDuration,
          keepOpen: false,
          gameId: game.id,
          modNames: allExceptCandidate,
        });
        setLastResult(withoutRes);
        if (abortBisectRef.current) return;

        const survivesWithout = withoutRes.status === 'survived';

        if (crashesAlone && survivesWithout) {
          pushLog(
            1,
            'crashed',
            isEn
              ? `Double-verified: "${candidate}" crashes alone AND disabling it lets the full modlist launch!`
              : `Double confirmation : « ${candidate} » fait crasher seul ET le jeu démarre avec tous vos autres mods sans lui !`,
          );
          setBisectVerdict({
            kind: 'single',
            modName: candidate,
            summary: isEn
              ? 'Confirmed crashing mod (double-verified)'
              : 'Mod coupable confirmé (double vérification réussie)',
            details: isEn
              ? 'All your mods have been restored cleanly. Disable or update this exact mod in Vortex, click Deploy Mods, and your game will launch.'
              : 'Tous vos mods ont été restaurés. Désactivez ou mettez à jour ce mod précis dans Vortex puis cliquez sur « Deploy Mods » pour régler le crash.',
          });
        } else if (survivesWithout) {
          pushLog(
            allExceptCandidate.length,
            'survived',
            isEn
              ? `Verified conflict: disabling "${candidate}" lets all ${allExceptCandidate.length} other mods launch cleanly.`
              : `Conflit confirmé : en désactivant « ${candidate} », vos ${allExceptCandidate.length} autres mods démarrent sans crash.`,
          );
          setBisectVerdict({
            kind: 'conflict',
            modName: candidate,
            summary: isEn
              ? 'Mod conflict isolated — disabling this mod fixes launch'
              : 'Conflit de mod isolé — désactiver ce mod débloque le lancement',
            details: isEn
              ? 'This mod does not crash alone, which means it conflicts with another mod (or is missing a dependency) in your setup. Disabling it allowed all other mods to launch cleanly.'
              : 'Ce mod ne fait pas crasher tout seul : il entre en conflit avec un autre mod (ou manque une dépendance). Le désactiver a permis à tous vos autres mods de démarrer correctement.',
          });
        } else {
          pushLog(
            allExceptCandidate.length,
            'crashed',
            isEn
              ? `Even without "${candidate}", the full modlist still crashed — multiple crashing mods or a multi-mod conflict is present.`
              : `Même sans « ${candidate} », le jeu crash encore avec le reste — il y a plusieurs mods défectueux ou un conflit entre plusieurs mods.`,
          );
          setBisectVerdict({
            kind: 'multiple-or-inconclusive',
            modName: crashesAlone ? candidate : undefined,
            summary: isEn
              ? 'Multiple crashing mods or multi-mod conflict detected'
              : 'Plusieurs mods en cause ou conflit entre plusieurs mods détecté',
            details: crashesAlone
              ? isEn
                ? `"${candidate}" crashed on its own, BUT another mod in the remaining list ALSO crashes the game. Disable "${candidate}" in Vortex, deploy, then re-run the 50/50 test to find the second culprit.`
                : `« ${candidate} » fait crasher le jeu, MAIS un autre mod parmi les restants fait également crasher. Désactivez d’abord « ${candidate} » dans Vortex (puis Deploy), et relancez le test 50/50 pour trouver le suivant.`
              : isEn
                ? 'Neither half pointed to a single broken mod — the crash is triggered only when two or more mods from different groups are combined (or a missing dependency between mods). Check the crash log excerpts above for clues.'
                : 'Le crash ne vient pas d’un seul mod isolé mais d’une combinaison entre 2 mods (ou d’une dépendance manquante entre deux groupes). Vérifiez les extraits de logs ci-dessus (RED4ext, Redscript, CET ou SKSE) pour voir le fichier exact en erreur.',
          });
        }
      }
    } finally {
      // Always restore all quarantined deployed files cleanly at the end of bisect
      await window.vortexNative.bisectRestoreAllMods(safeStaging, trimmedExe);
      setModsTemporarilyMoved(false);
      setBisecting(false);
      setCountdown(0);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Mode Switcher: Safe Update Shield & In-Game Audit vs Launch Test & 50/50 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#111827] border border-slate-800/80"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={diagMode === 'guard'}
            onClick={() => setDiagMode('guard')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              diagMode === 'guard'
                ? 'bg-[#1D283D] text-emerald-300 border border-emerald-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            {isEn
              ? 'Safe Update Shield & In-Game Audit'
              : 'Bouclier MàJ & Vérification en jeu'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={diagMode === 'launch'}
            onClick={() => setDiagMode('launch')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              diagMode === 'launch'
                ? 'bg-[#1D283D] text-amber-300 border border-amber-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
            {isEn
              ? 'Launch Test & 50/50 Crash Finder'
              : 'Test de lancement & 50/50 Anti-Crash'}
          </button>
        </div>
      </div>

      {diagMode === 'guard' ? (
        <ModGuardAuditPanel
          game={game}
          stagingPath={stagingPath}
          externalFolders={externalFolders}
          onLinkExternalFolder={onLinkExternalFolder}
          onModsChanged={onModsChanged}
        />
      ) : (
        <>
      {/* Intro & Executable Picker */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-amber-400 text-xs font-medium">
            <Stethoscope className="w-4 h-4" />
            <span>{game.name}</span>
          </div>
          <h2 className="font-display text-lg font-bold text-slate-100">{t('gameDiagTitle')}</h2>
          <p className="text-xs text-slate-400 leading-relaxed max-w-3xl">
            {t('gameDiagSubtitle')}
          </p>
        </div>

        {!hasNative && (
          <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-amber-500/35 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{t('desktopOnlyDiagNote')}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-7">
            <label className="block text-xs text-slate-400 mb-1.5">{t('gameExeLabel')}</label>
            <input
              type="text"
              value={exePath}
              onChange={(e) => {
                setExePath(e.target.value);
                saveExe(game.id, e.target.value);
              }}
              placeholder={
                isEn
                  ? 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\...\\game.exe'
                  : 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\...\\skse64_loader.exe'
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div className="lg:col-span-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasNative || detecting}
              onClick={() => void handleDetectExe()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 text-amber-400" />
              {detecting ? (isEn ? 'Scanning...' : 'Recherche...') : t('detectExeBtn')}
            </button>
            <button
              type="button"
              disabled={!hasNative}
              onClick={() => void handlePickExe()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <FolderSearch className="w-3.5 h-3.5 text-slate-400" />
              {t('pickExeBtn')}
            </button>
          </div>
        </div>

        {candidates.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">{isEn ? 'Detected:' : 'Détectés :'}</span>
            {candidates.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setExePath(c);
                  saveExe(game.id, c);
                }}
                className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                  exePath === c
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {c.split(/[\\/]/).pop()}
              </button>
            ))}
          </div>
        )}

        {/* Controls bar */}
        <div className="pt-2 border-t border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={keepOpen}
                onChange={(e) => setKeepOpen(e.target.checked)}
                className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
              />
              {t('keepOpenToggle')}
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-400">
              <span>{isEn ? 'Stability window:' : 'Durée du test :'}</span>
              <select
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="px-2.5 py-1 rounded-md bg-[#0B0F17] border border-slate-800 font-mono text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
              >
                <option value={10}>10 s</option>
                <option value={15}>15 s</option>
                <option value={25}>25 s</option>
                <option value={40}>40 s</option>
                <option value={60}>60 s</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {testing || bisecting ? (
              <button
                type="button"
                onClick={() => void handleStopGame()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-semibold text-xs transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                {t('stopGameBtn')}
                {countdown > 0 && <span className="font-mono tabular-nums">({countdown}s)</span>}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!hasNative || !exePath.trim()}
                  onClick={() => void handleRunLaunchTest()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {t('launchTestBtn')}
                </button>
                <button
                  type="button"
                  disabled={!hasNative || !exePath.trim()}
                  onClick={() => void handleRunBisect()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] disabled:opacity-40 border border-slate-700 text-slate-100 font-medium text-xs transition-colors whitespace-nowrap"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                  {t('bisectBtn')}
                  {estimatedBisectLaunches > 0 && (
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      (~{estimatedBisectLaunches} {isEn ? 'runs max' : 'tests max'})
                    </span>
                  )}
                </button>
              </>
            )}

            {modsTemporarilyMoved && (
              <button
                type="button"
                onClick={() => void handleRestoreAllMods()}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-medium text-xs whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('restoreAllModsBtn')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Smart Chunks Testing Section */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Layers className="w-4 h-4 text-amber-400" />
              <span>
                {isEn ? 'Test by Mod Chunks (Groups)' : 'Tester par paquets de mods (Chunks)'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {isEn
                ? 'Split your deployed mods into smaller groups (with Scripts/DLLs first) to test one chunk at a time or isolate inside a specific chunk in just a few launches.'
                : 'Découpez vos mods déployés en paquets (avec Scripts & DLL en premier) pour tester un paquet en 1 lancement ou lancer le 50/50 uniquement dans le paquet qui crash.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={chunkMode}
              onChange={(e) => {
                setChunkMode(e.target.value as ChunkGroupingMode);
                setChunkStatus({});
              }}
              disabled={testing || bisecting}
              className="px-2.5 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-amber-500/70"
            >
              <option value="smart">
                {isEn ? 'Scripts/DLL first + chunks of 45' : 'Scripts/DLL en 1er + paquets de 45'}
              </option>
              <option value="quarters">
                {isEn ? '4 equal chunks' : '4 paquets égaux'}
              </option>
              <option value="size25">
                {isEn ? 'Chunks of 25 mods' : 'Paquets de 25 mods'}
              </option>
              <option value="size50">
                {isEn ? 'Chunks of 50 mods' : 'Paquets de 50 mods'}
              </option>
            </select>

            <button
              type="button"
              disabled={!hasNative || !exePath.trim() || loadingChunks || testing || bisecting}
              onClick={() => void handleLoadDeployedChunks()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              {loadingChunks
                ? isEn
                  ? 'Loading...'
                  : 'Chargement...'
                : deployedModsList.length > 0
                  ? isEn
                    ? 'Refresh chunks'
                    : 'Actualiser les paquets'
                  : isEn
                    ? 'Load mod chunks'
                    : 'Charger les paquets'}
            </button>

            {chunks.length > 0 && (
              <button
                type="button"
                disabled={!hasNative || !exePath.trim() || testing || bisecting}
                onClick={() => void handleTestChunks(chunks)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {isEn
                  ? `Test chunks 1 by 1 (${chunks.length})`
                  : `Tester les ${chunks.length} paquets`}
              </button>
            )}
          </div>
        </div>

        {/* Pinned Core Requirements (always kept active during chunks & 50/50 tests) */}
        {deployedModsList.length > 0 && (
          <div className="rounded-lg bg-[#0B0F17] border border-slate-800/90 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setReqPickerOpen((v) => !v)}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 hover:text-white"
              >
                {reqPickerOpen ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                )}
                <Lock className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {isEn
                    ? `Core requirements always kept active (${pinnedRequirements.length})`
                    : `Mods prérequis toujours gardés actifs (${pinnedRequirements.length})`}
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testing || bisecting}
                  onClick={() => handleAutoDetectRequirements()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#161F30] hover:bg-[#1E293B] disabled:opacity-40 border border-slate-700 text-[11px] font-medium text-amber-300"
                >
                  <Sparkles className="w-3 h-3" />
                  {isEn ? 'Auto-detect frameworks' : 'Auto-détecter les prérequis'}
                </button>
                {pinnedRequirements.length > 0 && (
                  <button
                    type="button"
                    disabled={testing || bisecting}
                    onClick={() => updatePinnedRequirements([])}
                    className="px-2.5 py-1 rounded-md bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200"
                  >
                    {isEn ? 'Unpin all' : 'Tout décocher'}
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {isEn
                ? 'Core frameworks (RED4ext, CET, ArchiveXL, TweakXL, Redscript, Codeware, SKSE, etc.) stay enabled during every chunk and 50/50 step so dependent mods do not falsely crash.'
                : 'Ces prérequis (RED4ext, CET, ArchiveXL, TweakXL, Redscript, Codeware, SKSE, etc.) restent toujours actifs pendant chaque test de paquet ou 50/50 pour éviter qu’un mod ne crash à cause d’une dépendance manquante.'}
            </p>

            {pinnedRequirements.length > 0 && !reqPickerOpen && (
              <div className="flex flex-wrap gap-1.5">
                {pinnedRequirements.slice(0, 12).map((req) => (
                  <span
                    key={req}
                    className="px-2 py-0.5 rounded bg-[#161F30] border border-slate-700/80 font-mono text-[11px] text-slate-200"
                  >
                    {req}
                  </span>
                ))}
                {pinnedRequirements.length > 12 && (
                  <span className="text-[11px] text-slate-400 self-center">
                    +{pinnedRequirements.length - 12}
                  </span>
                )}
              </div>
            )}

            {reqPickerOpen && (
              <div className="space-y-2 pt-1">
                <input
                  type="text"
                  value={reqSearch}
                  onChange={(e) => setReqSearch(e.target.value)}
                  placeholder={
                    isEn
                      ? 'Filter deployed mods to pin/unpin as requirements...'
                      : 'Rechercher un mod à épingler comme prérequis...'
                  }
                  className="w-full px-3 py-1.5 rounded-md bg-[#111827] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
                />
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/60 border border-slate-800/80 rounded-md bg-[#111827]">
                  {deployedModsList
                    .filter((m) => !reqSearch.trim() || m.toLowerCase().includes(reqSearch.trim().toLowerCase()))
                    .map((modName) => {
                      const checked = activePinnedSet.has(modName);
                      return (
                        <label
                          key={modName}
                          className="flex items-center gap-2.5 px-3 py-1.5 text-xs hover:bg-[#161F30] cursor-pointer select-none"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={testing || bisecting}
                            onChange={() => togglePinnedRequirement(modName)}
                            className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500 shrink-0"
                          />
                          <span
                            className={`font-mono text-[11px] truncate ${
                              checked ? 'text-amber-300 font-semibold' : 'text-slate-300'
                            }`}
                          >
                            {modName}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        {chunks.length > 0 && (
          <div className="divide-y divide-slate-800/80 border border-slate-800/80 rounded-lg overflow-hidden bg-[#0E1420]">
            {chunks.map((chunk) => {
              const status = chunkStatus[chunk.id] || 'untested';
              const isExpanded = expandedChunkId === chunk.id;
              const chunkBisectRuns = Math.ceil(Math.log2(Math.max(2, chunk.mods.length)));
              return (
                <div key={chunk.id} className="px-4 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => setExpandedChunkId(isExpanded ? null : chunk.id)}
                        className="text-slate-400 hover:text-slate-200 shrink-0"
                        aria-label={isEn ? 'Toggle mod list' : 'Afficher les mods du paquet'}
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-100">{chunk.label}</span>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {chunk.mods.length} mods
                          </span>
                          {chunk.badge && (
                            <span className="text-[11px] text-amber-400 font-medium">
                              · {chunk.badge}
                            </span>
                          )}
                          {status === 'survived' && (
                            <span className="font-mono text-[11px] text-emerald-400 font-semibold">
                              · OK
                            </span>
                          )}
                          {status === 'crashed' && (
                            <span className="font-mono text-[11px] text-red-400 font-semibold">
                              · CRASH
                            </span>
                          )}
                          {status === 'testing' && (
                            <span className="font-mono text-[11px] text-amber-300">
                              · {isEn ? 'Testing...' : 'Test en cours...'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!hasNative || testing || bisecting}
                        onClick={() => void handleTestChunks([chunk])}
                        className="px-2.5 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] disabled:opacity-40 border border-slate-700 text-[11px] font-medium text-slate-200 whitespace-nowrap"
                      >
                        {isEn ? 'Test chunk (1 run)' : 'Tester ce paquet (1 lancement)'}
                      </button>
                      {chunk.mods.length >= 2 && (
                        <button
                          type="button"
                          disabled={!hasNative || testing || bisecting}
                          onClick={() => void handleRunBisect(chunk.mods, chunk.label)}
                          className={`px-2.5 py-1.5 rounded-md disabled:opacity-40 text-[11px] font-semibold whitespace-nowrap ${
                            status === 'crashed'
                              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                              : 'bg-[#0B0F17] hover:bg-[#161F30] border border-slate-700 text-amber-300'
                          }`}
                        >
                          {isEn
                            ? `50/50 inside (~${chunkBisectRuns} runs)`
                            : `50/50 dedans (~${chunkBisectRuns} tests)`}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pl-6 pt-1 max-h-40 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-1 font-mono text-[11px] text-slate-400">
                      {chunk.mods.map((modName) => (
                        <div key={modName} className="truncate">
                          {modName}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live Test Result & Crash Log Analysis */}
      {lastResult && (
        <section
          className={`bg-[#111827] border rounded-xl p-5 space-y-4 ${
            lastResult.ok ? 'border-emerald-500/35' : 'border-red-500/40'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {lastResult.ok ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-red-400 shrink-0" />
              )}
              <div>
                <h3 className="font-display text-sm font-bold text-slate-100">
                  {lastResult.ok
                    ? lastResult.keptOpen
                      ? isEn
                        ? 'Launch verified — game kept open so you can play'
                        : 'Lancement validé — jeu laissé ouvert pour jouer'
                      : isEn
                        ? 'Launch verified — game automatically closed cleanly'
                        : 'Lancement validé — jeu refermé automatiquement'
                    : isEn
                      ? 'Crash or launch failure detected'
                      : 'Crash ou échec de démarrage détecté'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                  {isEn ? 'Duration' : 'Durée'} : {lastResult.elapsedSec}s
                  {lastResult.exitCode !== undefined && lastResult.exitCode !== null
                    ? ` · Exit code ${lastResult.exitCode}`
                    : ''}
                  {lastResult.error ? ` · ${lastResult.error}` : ''}
                </p>
              </div>
            </div>

            {lastResult.keptOpen && lastResult.pid && (
              <button
                type="button"
                onClick={() => void handleStopGame()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-slate-800 border border-slate-700 text-xs text-slate-200"
              >
                <Square className="w-3 h-3 text-red-400" />
                {t('stopGameBtn')}
              </button>
            )}
          </div>

          {lastResult.suspectMods.length > 0 && (
            <div className="p-3.5 rounded-lg bg-red-950/25 border border-red-500/30 space-y-1.5">
              <p className="text-xs font-semibold text-red-200">
                {isEn
                  ? 'Mods mentioned in recent crash logs:'
                  : 'Mods cités dans les logs d’erreur récents :'}
              </p>
              <div className="flex flex-wrap gap-2">
                {lastResult.suspectMods.map((name) => (
                  <span
                    key={name}
                    className="px-2.5 py-1 rounded bg-[#0B0F17] border border-red-500/35 font-mono text-xs text-red-200"
                  >
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {lastResult.crashLogSnippets.length > 0 && (
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Terminal className="w-3.5 h-3.5 text-amber-400" />
                <span>{isEn ? 'Recent log excerpts' : 'Extraits des logs récents'}</span>
              </div>
              <div className="space-y-1.5 font-mono text-[11px] text-slate-400 max-h-44 overflow-y-auto">
                {lastResult.crashLogSnippets.map((line, idx) => (
                  <p key={idx} className="break-all">
                    {line}
                  </p>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Verified Bisection Verdict Banner */}
      {bisectVerdict && (
        <section
          className={`border rounded-xl p-5 space-y-2 ${
            bisectVerdict.kind === 'baseline-crash'
              ? 'bg-red-950/25 border-red-500/45'
              : 'bg-amber-950/25 border-amber-500/45'
          }`}
        >
          <div
            className={`flex items-center gap-2 text-xs font-semibold ${
              bisectVerdict.kind === 'baseline-crash' ? 'text-red-300' : 'text-amber-400'
            }`}
          >
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{bisectVerdict.summary}</span>
          </div>
          {bisectVerdict.modName && (
            <p className="font-mono text-base font-bold text-slate-100">{bisectVerdict.modName}</p>
          )}
          <p className="text-xs text-slate-300 leading-relaxed">{bisectVerdict.details}</p>
        </section>
      )}

      {bisectError && (
        <div className="p-4 rounded-xl bg-red-950/25 border border-red-500/35 text-xs text-red-200">
          {bisectError}
        </div>
      )}

      {bisectLogs.length > 0 && (
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-[#0E1420] border-b border-slate-800/80 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">
              {isEn ? '50/50 Bisection Progress' : 'Journal de la recherche 50/50'}
            </span>
            <span className="font-mono text-slate-500 tabular-nums">
              {bisectTotalMods || mods.length}{' '}
              {isEn ? 'deployed mods' : 'mods déployés'}
            </span>
          </div>
          <div className="divide-y divide-slate-800/70 text-xs">
            {bisectLogs.map((entry) => (
              <div key={entry.step} className="px-5 py-3 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-slate-500 shrink-0">#{entry.step}</span>
                  <span className="text-slate-200">{entry.message}</span>
                </div>
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    entry.status === 'crashed' ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {entry.status === 'crashed' ? 'CRASH' : 'OK'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
}

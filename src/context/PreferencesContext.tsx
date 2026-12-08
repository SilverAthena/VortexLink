import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { TRANSLATIONS, type AppLanguage, type TranslationKey } from '../i18n/translations';

export interface ThemeColors {
  bg: string;
  surface: string;
  surface2: string;
  elevated: string;
  accent: string;
  text: string;
}

export interface ChatThemeColors {
  useCustom: boolean;
  panelBg: string;
  inputBg: string;
  selfBubbleBg: string;
  selfBubbleText: string;
  friendBubbleBg: string;
  friendBubbleText: string;
  accent: string;
}

export function deriveChatColorsFromTheme(colors: ThemeColors): Omit<ChatThemeColors, 'useCustom'> {
  return {
    panelBg: colors.surface,
    inputBg: colors.surface2,
    selfBubbleBg: blendHex(colors.accent, colors.surface, 0.22),
    selfBubbleText: colors.text,
    friendBubbleBg: colors.elevated,
    friendBubbleText: colors.text,
    accent: colors.accent,
  };
}

export interface ThemePreset {
  id: string;
  nameFr: string;
  nameEn: string;
  colors: ThemeColors;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'vortex-amber',
    nameFr: 'Obsidienne Ambre (Défaut)',
    nameEn: 'Obsidian Amber (Default)',
    colors: {
      bg: '#0B0F17',
      surface: '#111827',
      surface2: '#0E1420',
      elevated: '#161F30',
      accent: '#F59E0B',
      text: '#E6ECF5',
    },
  },
  {
    id: 'midnight-cyan',
    nameFr: 'Minuit Cyan',
    nameEn: 'Midnight Cyan',
    colors: {
      bg: '#080E16',
      surface: '#0F1B2B',
      surface2: '#0B1522',
      elevated: '#16253A',
      accent: '#38BDF8',
      text: '#E6F1FA',
    },
  },
  {
    id: 'emerald-forge',
    nameFr: 'Émeraude Sombre',
    nameEn: 'Dark Emerald',
    colors: {
      bg: '#09120F',
      surface: '#101F1A',
      surface2: '#0C1814',
      elevated: '#162B24',
      accent: '#10B981',
      text: '#E5F5EE',
    },
  },
  {
    id: 'amethyst-dusk',
    nameFr: 'Améthyste Crépuscule',
    nameEn: 'Amethyst Dusk',
    colors: {
      bg: '#0E0B16',
      surface: '#171226',
      surface2: '#130F20',
      elevated: '#211A36',
      accent: '#A855F7',
      text: '#F0EBFA',
    },
  },
  {
    id: 'crimson-steel',
    nameFr: 'Acier Carmin',
    nameEn: 'Crimson Steel',
    colors: {
      bg: '#120B0D',
      surface: '#1D1216',
      surface2: '#170E11',
      elevated: '#29191F',
      accent: '#F43F5E',
      text: '#F8ECEF',
    },
  },
  {
    id: 'nordic-slate',
    nameFr: 'Ardoise Nordique',
    nameEn: 'Nordic Slate',
    colors: {
      bg: '#12161F',
      surface: '#1A202D',
      surface2: '#161B26',
      elevated: '#232B3C',
      accent: '#88C0D0',
      text: '#ECEFF4',
    },
  },
];

export type FontChoiceId = 'jakarta' | 'inter' | 'space' | 'outfit' | 'mono';

export interface FontOption {
  id: FontChoiceId;
  label: string;
  labelEn: string;
  uiStack: string;
  displayStack: string;
}

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans (Défaut)',
    labelEn: 'Plus Jakarta Sans (Default)',
    uiStack: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    displayStack: '"Bricolage Grotesque", "Plus Jakarta Sans", sans-serif',
  },
  {
    id: 'inter',
    label: 'Inter (Neutre & précis)',
    labelEn: 'Inter (Neutral & crisp)',
    uiStack: '"Inter", ui-sans-serif, system-ui, sans-serif',
    displayStack: '"Inter", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'space',
    label: 'Space Grotesk (Géométrique)',
    labelEn: 'Space Grotesk (Geometric)',
    uiStack: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
    displayStack: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'outfit',
    label: 'Outfit (Doux & moderne)',
    labelEn: 'Outfit (Soft & modern)',
    uiStack: '"Outfit", ui-sans-serif, system-ui, sans-serif',
    displayStack: '"Outfit", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: 'mono',
    label: 'JetBrains Mono (Style terminal)',
    labelEn: 'JetBrains Mono (Terminal style)',
    uiStack: '"JetBrains Mono", ui-monospace, monospace',
    displayStack: '"JetBrains Mono", ui-monospace, monospace',
  },
];

export type DensityScale = 'compact' | 'normal' | 'comfortable';
export type AutoDownloadMode = 'api-or-nxm' | 'nxm-queue' | 'links';
export type LogoColorPresetId =
  | 'auto'
  | 'amber'
  | 'cyan'
  | 'emerald'
  | 'violet'
  | 'rose'
  | 'crimson'
  | 'gold'
  | 'silver'
  | 'custom';

export interface AppPreferences {
  language: AppLanguage;
  themePresetId: string;
  colors: ThemeColors;
  chatColors: ChatThemeColors;
  logoColorPreset: LogoColorPresetId;
  logoCustomColor: string;
  fontId: FontChoiceId;
  density: DensityScale;
  nexusApiKey: string;
  autoDownloadMode: AutoDownloadMode;
  ignoreClientSideDefault: boolean;
  notificationsEnabled: boolean;
  chatSoundEnabled: boolean;
  autoOpenChatOnMessage: boolean;
  autoReceiveCoopDownloads: boolean;
  gameTestDurationSec: number;
  keepGameOpenDefault: boolean;
}

const STORAGE_KEY = 'vortexlink_preferences_v1';

export const DEFAULT_PREFERENCES: AppPreferences = {
  language: 'fr',
  themePresetId: 'vortex-amber',
  colors: { ...THEME_PRESETS[0].colors },
  chatColors: {
    useCustom: false,
    ...deriveChatColorsFromTheme(THEME_PRESETS[0].colors),
  },
  logoColorPreset: 'auto',
  logoCustomColor: '#F59E0B',
  fontId: 'jakarta',
  density: 'normal',
  nexusApiKey: '',
  autoDownloadMode: 'api-or-nxm',
  ignoreClientSideDefault: false,
  notificationsEnabled: true,
  chatSoundEnabled: true,
  autoOpenChatOnMessage: false,
  autoReceiveCoopDownloads: true,
  gameTestDurationSec: 25,
  keepGameOpenDefault: false,
};

function getContrastTextColor(hex: string): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return '#0F172A';
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.52 ? '#0B0F17' : '#F8FAFC';
}

function blendHex(hexA: string, hexB: string, ratioA: number): string {
  const a = hexA.replace('#', '');
  const b = hexB.replace('#', '');
  if (a.length !== 6 || b.length !== 6) return hexB;
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(parseInt(a.slice(0, 2), 16) * ratioA + parseInt(b.slice(0, 2), 16) * (1 - ratioA));
  const g = clamp(parseInt(a.slice(2, 4), 16) * ratioA + parseInt(b.slice(2, 4), 16) * (1 - ratioA));
  const bl = clamp(parseInt(a.slice(4, 6), 16) * ratioA + parseInt(b.slice(4, 6), 16) * (1 - ratioA));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function lightenHex(hex: string, amount = 18): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return hex;
  const clamp = (n: number) => Math.max(0, Math.min(255, n));
  const r = clamp(parseInt(cleaned.slice(0, 2), 16) + amount);
  const g = clamp(parseInt(cleaned.slice(2, 4), 16) + amount);
  const b = clamp(parseInt(cleaned.slice(4, 6), 16) + amount);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function playSubtleChime(enabled: boolean): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

interface PreferencesContextValue {
  prefs: AppPreferences;
  updatePrefs: (patch: Partial<AppPreferences>) => void;
  resetAppearance: () => void;
  t: (key: TranslationKey) => string;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<AppPreferences>(() => {
    const vortexDefaultLang =
      typeof window !== 'undefined' ? window.__VORTEXLINK_CONFIG__?.initialLanguage : undefined;
    const baseDefaults: AppPreferences = vortexDefaultLang
      ? { ...DEFAULT_PREFERENCES, language: vortexDefaultLang }
      : DEFAULT_PREFERENCES;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return baseDefaults;
      const parsed = JSON.parse(raw) as Partial<AppPreferences>;
      const mergedColors: ThemeColors = {
        ...baseDefaults.colors,
        ...(parsed.colors || {}),
      };
      const derivedChat = deriveChatColorsFromTheme(mergedColors);
      return {
        ...baseDefaults,
        ...parsed,
        colors: mergedColors,
        chatColors: {
          useCustom: Boolean(parsed.chatColors?.useCustom),
          ...derivedChat,
          ...(parsed.chatColors || {}),
        },
      };
    } catch {
      return baseDefaults;
    }
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  }, [prefs]);

  // Apply CSS custom properties live to documentElement
  useEffect(() => {
    const root = document.documentElement;
    const font = FONT_OPTIONS.find((f) => f.id === prefs.fontId) || FONT_OPTIONS[0];
    const scale =
      prefs.density === 'compact' ? '0.93' : prefs.density === 'comfortable' ? '1.07' : '1';
    const resolvedChat = prefs.chatColors?.useCustom
      ? prefs.chatColors
      : { useCustom: false, ...deriveChatColorsFromTheme(prefs.colors) };

    root.lang = prefs.language;
    root.style.setProperty('--vl-bg', prefs.colors.bg);
    root.style.setProperty('--vl-surface', prefs.colors.surface);
    root.style.setProperty('--vl-surface-2', prefs.colors.surface2);
    root.style.setProperty('--vl-elevated', prefs.colors.elevated);
    root.style.setProperty('--vl-accent', prefs.colors.accent);
    root.style.setProperty('--vl-accent-hover', lightenHex(prefs.colors.accent, 22));
    root.style.setProperty('--vl-accent-text', getContrastTextColor(prefs.colors.accent));
    root.style.setProperty('--vl-text', prefs.colors.text);
    root.style.setProperty('--vl-font-ui', font.uiStack);
    root.style.setProperty('--vl-font-display', font.displayStack);
    root.style.setProperty('--vl-font-scale', scale);

    // Chat-specific theme tokens (automatically follow main theme unless customized)
    root.style.setProperty('--vl-chat-bg', resolvedChat.panelBg);
    root.style.setProperty('--vl-chat-input-bg', resolvedChat.inputBg);
    root.style.setProperty('--vl-chat-self-bg', resolvedChat.selfBubbleBg);
    root.style.setProperty('--vl-chat-self-text', resolvedChat.selfBubbleText);
    root.style.setProperty('--vl-chat-friend-bg', resolvedChat.friendBubbleBg);
    root.style.setProperty('--vl-chat-friend-text', resolvedChat.friendBubbleText);
    root.style.setProperty('--vl-chat-accent', resolvedChat.accent);
    root.style.setProperty('--vl-chat-accent-hover', lightenHex(resolvedChat.accent, 22));
    root.style.setProperty('--vl-chat-accent-text', getContrastTextColor(resolvedChat.accent));
  }, [prefs.colors, prefs.chatColors, prefs.fontId, prefs.density, prefs.language]);

  const updatePrefs = useCallback((patch: Partial<AppPreferences>) => {
    setPrefs((prev) => ({
      ...prev,
      ...patch,
      colors: patch.colors ? { ...prev.colors, ...patch.colors } : prev.colors,
      chatColors: patch.chatColors ? { ...prev.chatColors, ...patch.chatColors } : prev.chatColors,
    }));
  }, []);

  const resetAppearance = useCallback(() => {
    setPrefs((prev) => ({
      ...prev,
      themePresetId: DEFAULT_PREFERENCES.themePresetId,
      colors: { ...DEFAULT_PREFERENCES.colors },
      chatColors: { ...DEFAULT_PREFERENCES.chatColors },
      logoColorPreset: DEFAULT_PREFERENCES.logoColorPreset,
      logoCustomColor: DEFAULT_PREFERENCES.logoCustomColor,
      fontId: DEFAULT_PREFERENCES.fontId,
      density: DEFAULT_PREFERENCES.density,
    }));
  }, []);

  const t = useCallback(
    (key: TranslationKey): string => {
      return TRANSLATIONS[prefs.language]?.[key] || TRANSLATIONS.fr[key] || key;
    },
    [prefs.language],
  );

  const value = useMemo(
    () => ({ prefs, updatePrefs, resetAppearance, t }),
    [prefs, updatePrefs, resetAppearance, t],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider');
  }
  return ctx;
}

import { usePreferences, type LogoColorPresetId } from '../context/PreferencesContext';

export interface LogoColorPreset {
  id: Exclude<LogoColorPresetId, 'auto' | 'custom'>;
  nameFr: string;
  nameEn: string;
  swatch: string;
  filter: string;
}

export const LOGO_COLOR_PRESETS: LogoColorPreset[] = [
  {
    id: 'amber',
    nameFr: 'Ambre (Défaut)',
    nameEn: 'Amber (Default)',
    swatch: '#F59E0B',
    filter: 'none',
  },
  {
    id: 'cyan',
    nameFr: 'Cyan Glace',
    nameEn: 'Ice Cyan',
    swatch: '#38BDF8',
    filter: 'hue-rotate(168deg) saturate(1.15) brightness(1.06)',
  },
  {
    id: 'emerald',
    nameFr: 'Émeraude',
    nameEn: 'Emerald',
    swatch: '#10B981',
    filter: 'hue-rotate(122deg) saturate(1.05) brightness(1.02)',
  },
  {
    id: 'violet',
    nameFr: 'Améthyste',
    nameEn: 'Amethyst',
    swatch: '#A855F7',
    filter: 'hue-rotate(240deg) saturate(1.18) brightness(1.08)',
  },
  {
    id: 'rose',
    nameFr: 'Rose Néon',
    nameEn: 'Neon Rose',
    swatch: '#F43F5E',
    filter: 'hue-rotate(306deg) saturate(1.2) brightness(1.05)',
  },
  {
    id: 'crimson',
    nameFr: 'Rouge Carmin',
    nameEn: 'Crimson Red',
    swatch: '#EF4444',
    filter: 'hue-rotate(332deg) saturate(1.25) brightness(1.0)',
  },
  {
    id: 'gold',
    nameFr: 'Or Solaire',
    nameEn: 'Solar Gold',
    swatch: '#FACC15',
    filter: 'hue-rotate(16deg) saturate(1.15) brightness(1.14)',
  },
  {
    id: 'silver',
    nameFr: 'Platine',
    nameEn: 'Platinum',
    swatch: '#E2E8F0',
    filter: 'grayscale(1) brightness(1.28) contrast(1.12)',
  },
];

function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(cleaned)) return null;
  const r = parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = parseInt(cleaned.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function computeFilterForHex(hex: string): string {
  const hsl = hexToHsl(hex);
  if (!hsl) return 'none';
  // Original icon.png swirl is vibrant amber/orange (~34 deg hue, ~92% sat, ~52% light)
  if (hsl.s < 14) {
    const bright = Math.max(0.75, Math.min(1.45, 0.72 + (hsl.l / 100) * 0.72));
    return `grayscale(1) brightness(${bright.toFixed(2)}) contrast(1.12)`;
  }
  const deltaHue = Math.round(((hsl.h - 34) % 360 + 360) % 360);
  const satFactor = Math.max(0.45, Math.min(1.45, hsl.s / 85));
  const brightFactor = Math.max(0.75, Math.min(1.3, 0.76 + (hsl.l / 100) * 0.56));
  return `hue-rotate(${deltaHue}deg) saturate(${satFactor.toFixed(2)}) brightness(${brightFactor.toFixed(2)})`;
}

export function computeLogoCssFilter(
  preset: LogoColorPresetId,
  customHex: string,
  themeAccentHex: string,
): string {
  if (preset === 'auto') {
    return computeFilterForHex(themeAccentHex);
  }
  if (preset === 'custom') {
    return computeFilterForHex(customHex);
  }
  const found = LOGO_COLOR_PRESETS.find((p) => p.id === preset);
  return found ? found.filter : 'none';
}

interface VortexLogoProps {
  className?: string;
  presetOverride?: LogoColorPresetId;
  customColorOverride?: string;
  themeAccentOverride?: string;
}

export function VortexLogo({
  className = 'w-7 h-7 rounded-md shrink-0 object-cover',
  presetOverride,
  customColorOverride,
  themeAccentOverride,
}: VortexLogoProps) {
  const { prefs } = usePreferences();
  const preset = presetOverride ?? prefs.logoColorPreset;
  const customHex = customColorOverride ?? prefs.logoCustomColor;
  const accentHex = themeAccentOverride ?? prefs.colors.accent;
  const filter = computeLogoCssFilter(preset, customHex, accentHex);

  return (
    <img
      src="./icon.png"
      alt="Logo VortexLink"
      referrerPolicy="no-referrer"
      className={className}
      style={filter === 'none' ? undefined : { filter }}
    />
  );
}

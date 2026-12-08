import { useState } from 'react';
import {
  ArrowDownCircle,
  Bell,
  Bug,
  Check,
  Download,
  Globe,
  KeyRound,
  Loader2,
  MessageSquare,
  Palette,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Type,
} from 'lucide-react';
import {
  DEFAULT_PREFERENCES,
  FONT_OPTIONS,
  THEME_PRESETS,
  deriveChatColorsFromTheme,
  usePreferences,
  type AutoDownloadMode,
  type ChatThemeColors,
  type DensityScale,
  type FontChoiceId,
  type LogoColorPresetId,
  type ThemeColors,
} from '../context/PreferencesContext';
import {
  getApiBaseUrl,
  isDesktopRuntime,
  type UpdateCheckResult,
  type UpdateProgressInfo,
} from '../utils/serverConfig';
import { formatFileSize } from '../utils/vortexParser';
import { LOGO_COLOR_PRESETS, VortexLogo } from './VortexLogo';

interface SettingsViewProps {
  displayName: string;
  activeGameName: string;
  modCount: number;
  serverConnected: boolean;
  onNotify: (msg: string) => void;
  appVersion: string;
  updateState: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  updateProgress: UpdateProgressInfo | null;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export function SettingsView({
  displayName,
  activeGameName,
  modCount,
  serverConnected,
  onNotify,
  appVersion,
  updateState,
  checkingUpdate,
  installingUpdate,
  updateProgress,
  onCheckUpdate,
  onInstallUpdate,
}: SettingsViewProps) {
  const { prefs, updatePrefs, resetAppearance, t } = usePreferences();
  const isEn = prefs.language === 'en';
  const isDesktop = isDesktopRuntime();

  // Draft appearance state for live preview BEFORE applying
  const [draftPresetId, setDraftPresetId] = useState(prefs.themePresetId);
  const [draftColors, setDraftColors] = useState<ThemeColors>({ ...prefs.colors });
  const [draftChatColors, setDraftChatColors] = useState<ChatThemeColors>({ ...prefs.chatColors });
  const [draftLogoPreset, setDraftLogoPreset] = useState<LogoColorPresetId>(prefs.logoColorPreset);
  const [draftLogoCustom, setDraftLogoCustom] = useState<string>(prefs.logoCustomColor);
  const [draftFontId, setDraftFontId] = useState<FontChoiceId>(prefs.fontId);
  const [draftDensity, setDraftDensity] = useState<DensityScale>(prefs.density);

  // Bug report form state
  const [bugCategory, setBugCategory] = useState('comparison');
  const [bugText, setBugText] = useState('');
  const [includeTech, setIncludeTech] = useState(true);
  const [sendingBug, setSendingBug] = useState(false);
  const [bugFeedback, setBugFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const selectedDraftFont =
    FONT_OPTIONS.find((f) => f.id === draftFontId) || FONT_OPTIONS[0];
  const draftScale =
    draftDensity === 'compact' ? 0.93 : draftDensity === 'comfortable' ? 1.06 : 1;

  const previewChatColors = draftChatColors.useCustom
    ? draftChatColors
    : { useCustom: false, ...deriveChatColorsFromTheme(draftColors) };

  const hasUnsavedAppearance =
    draftPresetId !== prefs.themePresetId ||
    draftLogoPreset !== prefs.logoColorPreset ||
    draftLogoCustom !== prefs.logoCustomColor ||
    draftFontId !== prefs.fontId ||
    draftDensity !== prefs.density ||
    JSON.stringify(draftColors) !== JSON.stringify(prefs.colors) ||
    JSON.stringify(draftChatColors) !== JSON.stringify(prefs.chatColors);

  const handlePickPreset = (presetId: string) => {
    const found = THEME_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setDraftPresetId(found.id);
    setDraftColors({ ...found.colors });
    if (!draftChatColors.useCustom) {
      setDraftChatColors({
        useCustom: false,
        ...deriveChatColorsFromTheme(found.colors),
      });
    }
  };

  const handleColorChange = (key: keyof ThemeColors, value: string) => {
    setDraftPresetId('custom');
    setDraftColors((prev) => {
      const next = { ...prev, [key]: value };
      if (!draftChatColors.useCustom) {
        setDraftChatColors({
          useCustom: false,
          ...deriveChatColorsFromTheme(next),
        });
      }
      return next;
    });
  };

  const handleChatColorChange = (
    key: Exclude<keyof ChatThemeColors, 'useCustom'>,
    value: string,
  ) => {
    setDraftChatColors((prev) => ({
      ...(prev.useCustom ? prev : { useCustom: true, ...deriveChatColorsFromTheme(draftColors) }),
      useCustom: true,
      [key]: value,
    }));
  };

  const handleToggleCustomChat = (useCustom: boolean) => {
    if (useCustom) {
      setDraftChatColors((prev) => ({
        ...deriveChatColorsFromTheme(draftColors),
        ...prev,
        useCustom: true,
      }));
    } else {
      setDraftChatColors({
        useCustom: false,
        ...deriveChatColorsFromTheme(draftColors),
      });
    }
  };

  const handleSyncChatToTheme = () => {
    setDraftChatColors({
      useCustom: false,
      ...deriveChatColorsFromTheme(draftColors),
    });
  };

  const handleApplyAppearance = () => {
    updatePrefs({
      themePresetId: draftPresetId,
      colors: { ...draftColors },
      chatColors: { ...draftChatColors },
      logoColorPreset: draftLogoPreset,
      logoCustomColor: draftLogoCustom,
      fontId: draftFontId,
      density: draftDensity,
    });
    onNotify(t('themeApplied'));
  };

  const handleResetAppearance = () => {
    resetAppearance();
    setDraftPresetId(DEFAULT_PREFERENCES.themePresetId);
    setDraftColors({ ...DEFAULT_PREFERENCES.colors });
    setDraftChatColors({ ...DEFAULT_PREFERENCES.chatColors });
    setDraftLogoPreset(DEFAULT_PREFERENCES.logoColorPreset);
    setDraftLogoCustom(DEFAULT_PREFERENCES.logoCustomColor);
    setDraftFontId(DEFAULT_PREFERENCES.fontId);
    setDraftDensity(DEFAULT_PREFERENCES.density);
    onNotify(
      isEn ? 'Default theme and font restored.' : 'Thème et police par défaut restaurés.',
    );
  };

  const handleSendBugReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bugText.trim().length < 4) return;
    setSendingBug(true);
    setBugFeedback(null);
    try {
      const apiBase = getApiBaseUrl();
      const context = includeTech
        ? `Jeu=${activeGameName} | Mods=${modCount} | P2P=${serverConnected ? 'OK' : 'Offline'} | Lang=${prefs.language}`
        : undefined;
      const res = await fetch(`${apiBase}/api/bug-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reporter: displayName,
          category: bugCategory,
          description: bugText.trim(),
          context,
        }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      setBugText('');
      setBugFeedback({ ok: true, text: t('bugSentSuccess') });
    } catch {
      setBugFeedback({
        ok: false,
        text: isEn
          ? 'Could not reach the private server right now. Check P2P connection and retry.'
          : 'Impossible de joindre votre serveur privé pour le moment. Vérifiez la connexion P2P et réessayez.',
      });
    } finally {
      setSendingBug(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Language */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Globe className="w-4 h-4 text-amber-400" />
            <span>{t('languageSection')}</span>
          </div>
          <p className="text-xs text-slate-400">{t('languageDesc')}</p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800 shrink-0">
          {(
            [
              ['fr', 'Français'],
              ['en', 'English'],
            ] as const
          ).map(([lang, label]) => (
            <button
              key={lang}
              type="button"
              onClick={() => updatePrefs({ language: lang })}
              className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                prefs.language === lang
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* 2. Appearance: Custom Color Menus, Presets, Fonts + Live Preview */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Palette className="w-4 h-4 text-amber-400" />
              <span>{t('themeSection')}</span>
            </div>
            <p className="text-xs text-slate-400">{t('themeDesc')}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetAppearance}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-[#161F30] border border-slate-800 text-xs font-medium text-slate-300 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('resetThemeBtn')}
            </button>
            <button
              type="button"
              onClick={handleApplyAppearance}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              {t('applyThemeBtn')}
              {hasUnsavedAppearance && ' *'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left column: Presets, custom color pickers, font & density */}
          <div className="xl:col-span-7 space-y-5">
            {/* Quick presets */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-300">
                {isEn ? 'Base palettes' : 'Palettes de départ'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {THEME_PRESETS.map((preset) => {
                  const active = draftPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePickPreset(preset.id)}
                      className={`p-2.5 rounded-lg border text-left transition-colors ${
                        active
                          ? 'bg-[#161F30] border-amber-500/60'
                          : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 mb-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-white/15"
                          style={{ backgroundColor: preset.colors.bg }}
                        />
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-white/15"
                          style={{ backgroundColor: preset.colors.surface }}
                        />
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-white/15"
                          style={{ backgroundColor: preset.colors.accent }}
                        />
                      </div>
                      <span className="block text-[11px] font-medium text-slate-200 truncate">
                        {isEn ? preset.nameEn : preset.nameFr}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Color Pickers */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-300">
                {isEn ? 'Custom color menus' : 'Menus de couleurs personnalisées'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    ['accent', t('colorAccent')],
                    ['bg', t('colorBg')],
                    ['surface', t('colorSurface')],
                    ['elevated', t('colorElevated')],
                    ['text', t('colorText')],
                  ] as Array<[keyof ThemeColors, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 cursor-pointer hover:border-slate-700"
                  >
                    <div className="min-w-0">
                      <span className="block text-[11px] text-slate-300 truncate">{label}</span>
                      <span className="block font-mono text-[10px] text-slate-500 uppercase">
                        {draftColors[key]}
                      </span>
                    </div>
                    <input
                      type="color"
                      value={draftColors[key]}
                      onChange={(e) => handleColorChange(key, e.target.value)}
                      className="w-7 h-7 rounded cursor-pointer bg-transparent border-0 shrink-0"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Logo Color Selector */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-300">
                  {isEn ? 'Logo color' : 'Couleur du logo'}
                </p>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer hover:text-slate-200">
                  <span>{isEn ? 'Custom:' : 'Libre :'}</span>
                  <input
                    type="color"
                    value={draftLogoCustom}
                    onChange={(e) => {
                      setDraftLogoCustom(e.target.value);
                      setDraftLogoPreset('custom');
                    }}
                    className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => setDraftLogoPreset('auto')}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                    draftLogoPreset === 'auto'
                      ? 'bg-[#161F30] border-amber-500/70'
                      : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <VortexLogo
                    presetOverride="auto"
                    themeAccentOverride={draftColors.accent}
                    className="w-5 h-5 rounded shrink-0 object-cover"
                  />
                  <span className="text-[11px] font-medium text-slate-200 truncate">
                    {isEn ? 'Theme' : 'Thème'}
                  </span>
                </button>
                {LOGO_COLOR_PRESETS.map((logoOpt) => {
                  const active = draftLogoPreset === logoOpt.id;
                  return (
                    <button
                      key={logoOpt.id}
                      type="button"
                      onClick={() => setDraftLogoPreset(logoOpt.id)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        active
                          ? 'bg-[#161F30] border-amber-500/70'
                          : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <VortexLogo
                        presetOverride={logoOpt.id}
                        className="w-5 h-5 rounded shrink-0 object-cover"
                      />
                      <span className="text-[11px] font-medium text-slate-200 truncate">
                        {isEn ? logoOpt.nameEn.split(' ')[0] : logoOpt.nameFr.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setDraftLogoPreset('custom')}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                    draftLogoPreset === 'custom'
                      ? 'bg-[#161F30] border-amber-500/70'
                      : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <VortexLogo
                    presetOverride="custom"
                    customColorOverride={draftLogoCustom}
                    className="w-5 h-5 rounded shrink-0 object-cover"
                  />
                  <span className="text-[11px] font-medium text-slate-200 truncate">
                    {isEn ? 'Custom' : 'Perso'}
                  </span>
                </button>
              </div>
            </div>

            {/* Dedicated Chat Color Customization */}
            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <MessageSquare className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isEn ? 'Custom chat colors' : 'Couleurs personnalisées du tchat'}</span>
                </div>
                <div className="flex items-center gap-2">
                  {draftChatColors.useCustom && (
                    <button
                      type="button"
                      onClick={handleSyncChatToTheme}
                      className="text-[11px] text-slate-400 hover:text-amber-300 underline underline-offset-2"
                    >
                      {isEn ? 'Match main theme' : 'Synchroniser avec le thème'}
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftChatColors.useCustom}
                      onChange={(e) => handleToggleCustomChat(e.target.checked)}
                      className="rounded accent-amber-500"
                    />
                    <span>{isEn ? 'Custom' : 'Personnaliser'}</span>
                  </label>
                </div>
              </div>

              {!draftChatColors.useCustom ? (
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {isEn
                    ? 'The chat automatically follows your main theme colors above. Check "Custom" to pick separate colors for bubbles, background, and chat accent.'
                    : 'Le tchat suit automatiquement les couleurs de votre thème principal. Cochez « Personnaliser » pour choisir des couleurs propres au tchat (bulles, fond, texte et accent).'}
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['panelBg', isEn ? 'Chat background' : 'Fond du tchat'],
                      ['inputBg', isEn ? 'Header & input bar' : 'Barre & saisie'],
                      ['accent', isEn ? 'Chat accent' : 'Accent du tchat'],
                      ['selfBubbleBg', isEn ? 'My bubble' : 'Mes bulles (fond)'],
                      ['selfBubbleText', isEn ? 'My text' : 'Mes bulles (texte)'],
                      ['friendBubbleBg', isEn ? 'Friend bubble' : 'Bulles ami (fond)'],
                      ['friendBubbleText', isEn ? 'Friend text' : 'Bulles ami (texte)'],
                    ] as Array<[Exclude<keyof ChatThemeColors, 'useCustom'>, string]>
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-800 cursor-pointer hover:border-slate-700"
                    >
                      <div className="min-w-0">
                        <span className="block text-[11px] text-slate-300 truncate">{label}</span>
                        <span className="block font-mono text-[10px] text-slate-500 uppercase">
                          {previewChatColors[key]}
                        </span>
                      </div>
                      <input
                        type="color"
                        value={previewChatColors[key]}
                        onChange={(e) => handleChatColorChange(key, e.target.value)}
                        className="w-6 h-6 rounded cursor-pointer bg-transparent border-0 shrink-0"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Fonts & Scale */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1.5">
                  <Type className="w-3.5 h-3.5" />
                  {t('fontFamilyLabel')}
                </label>
                <select
                  value={draftFontId}
                  onChange={(e) => setDraftFontId(e.target.value as FontChoiceId)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {isEn ? f.labelEn : f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1.5">{t('densityLabel')}</label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800">
                  {(
                    [
                      ['compact', t('densityCompact')],
                      ['normal', t('densityNormal')],
                      ['comfortable', t('densityComfortable')],
                    ] as Array<[DensityScale, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDraftDensity(id)}
                      className={`py-1.5 rounded text-[11px] font-medium transition-colors ${
                        draftDensity === id
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right column: LIVE INTERACTIVE PREVIEW BEFORE APPLYING */}
          <div className="xl:col-span-5 flex flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">{t('previewTitle')}</span>
              <span className="text-[11px] text-slate-500">{t('previewSubtitle')}</span>
            </div>

            <div
              className="flex-1 rounded-xl border border-slate-700/80 overflow-hidden shadow-lg flex flex-col"
              style={{
                backgroundColor: draftColors.bg,
                color: draftColors.text,
                fontFamily: selectedDraftFont.uiStack,
                fontSize: `${14 * draftScale}px`,
              }}
            >
              {/* Mock Mini Topbar */}
              <div
                className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2"
                style={{ backgroundColor: draftColors.surface }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <VortexLogo
                    presetOverride={draftLogoPreset}
                    customColorOverride={draftLogoCustom}
                    themeAccentOverride={draftColors.accent}
                    className="w-6 h-6 rounded-md shrink-0 object-cover"
                  />
                  <span
                    className="font-bold tracking-tight"
                    style={{ fontFamily: selectedDraftFont.displayStack }}
                  >
                    VortexLink
                  </span>
                </div>
                <span
                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold"
                  style={{ backgroundColor: draftColors.accent, color: '#0B0F17' }}
                >
                  {t('connectVortex')}
                </span>
              </div>

              {/* Mock Mini Content */}
              <div className="p-4 space-y-3 flex-1">
                <div
                  className="p-3 rounded-lg border border-white/10 space-y-2"
                  style={{ backgroundColor: draftColors.surface }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">SkyUI Special Edition</span>
                    <span className="font-mono text-[11px]" style={{ color: draftColors.accent }}>
                      v5.2SE
                    </span>
                  </div>
                  <div
                    className="p-2 rounded text-[11px] opacity-85"
                    style={{ backgroundColor: draftColors.elevated }}
                  >
                    {isEn
                      ? 'Synced with your friend · 191 mods verified'
                      : 'Synchronisé avec votre amie · 191 mods vérifiés'}
                  </div>
                </div>

                {/* Mini Chat Preview */}
                <div
                  className="rounded-lg border border-white/10 overflow-hidden"
                  style={{ backgroundColor: previewChatColors.panelBg }}
                >
                  <div
                    className="px-3 py-1.5 border-b border-white/10 flex items-center justify-between text-[11px]"
                    style={{ backgroundColor: previewChatColors.inputBg }}
                  >
                    <span className="font-semibold flex items-center gap-1.5">
                      <MessageSquare className="w-3 h-3" style={{ color: previewChatColors.accent }} />
                      {isEn ? 'Chat preview' : 'Aperçu du tchat'}
                    </span>
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  </div>
                  <div className="p-3 space-y-2 text-[11px]">
                    <div className="flex justify-start">
                      <div
                        className="px-2.5 py-1.5 rounded-lg max-w-[82%] border border-white/10"
                        style={{
                          backgroundColor: previewChatColors.friendBubbleBg,
                          color: previewChatColors.friendBubbleText,
                        }}
                      >
                        {isEn ? 'Ready to launch our modded co-op?' : 'Prête à lancer la partie moddée ?'}
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <div
                        className="px-2.5 py-1.5 rounded-lg max-w-[82%]"
                        style={{
                          backgroundColor: previewChatColors.selfBubbleBg,
                          color: previewChatColors.selfBubbleText,
                          border: `1px solid ${previewChatColors.accent}66`,
                        }}
                      >
                        {isEn ? 'Yes! All mods synced.' : 'Oui ! Tous les mods sont synchro.'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Auto-Download, Nexus API Key & Smart Preferences */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <SlidersHorizontal className="w-4 h-4 text-amber-400" />
          <span>{t('syncPrefsSection')}</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              {t('nexusApiKeyLabel')}
            </label>
            <input
              type="password"
              value={prefs.nexusApiKey}
              onChange={(e) => updatePrefs({ nexusApiKey: e.target.value })}
              placeholder="••••••••••••••••••••••••••••••"
              className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 font-mono text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
            <p className="text-[11px] text-slate-500 leading-relaxed">{t('nexusApiKeyHelp')}</p>
          </div>

          <div className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <Download className="w-3.5 h-3.5 text-amber-400" />
              {t('autoSyncModeLabel')}
            </label>
            <select
              value={prefs.autoDownloadMode}
              onChange={(e) =>
                updatePrefs({ autoDownloadMode: e.target.value as AutoDownloadMode })
              }
              className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
            >
              <option value="api-or-nxm">{t('autoSyncApiFirst')}</option>
              <option value="nxm-queue">{t('autoSyncNxmQueue')}</option>
              <option value="links">{t('autoSyncLinks')}</option>
            </select>
            <div className="pt-2">
              <label className="block text-[11px] text-slate-400 mb-1">
                {t('gameTestDurationLabel')}
              </label>
              <select
                value={prefs.gameTestDurationSec}
                onChange={(e) => updatePrefs({ gameTestDurationSec: Number(e.target.value) })}
                className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800 font-mono text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
              >
                <option value={15}>15 s</option>
                <option value={25}>25 s</option>
                <option value={40}>40 s</option>
                <option value={60}>60 s</option>
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.notificationsEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                updatePrefs({ notificationsEnabled: next });
                if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
                  void Notification.requestPermission();
                }
              }}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span className="flex items-start gap-1.5">
              <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{t('notificationsEnabledLabel')}</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.autoReceiveCoopDownloads}
              onChange={(e) => updatePrefs({ autoReceiveCoopDownloads: e.target.checked })}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span>{t('autoReceiveCoopDownloadsLabel')}</span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.ignoreClientSideDefault}
              onChange={(e) => updatePrefs({ ignoreClientSideDefault: e.target.checked })}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span>{t('ignoreClientDefault')}</span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.chatSoundEnabled}
              onChange={(e) => updatePrefs({ chatSoundEnabled: e.target.checked })}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span>{t('chatSoundsLabel')}</span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.autoOpenChatOnMessage}
              onChange={(e) => updatePrefs({ autoOpenChatOnMessage: e.target.checked })}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span>{t('autoOpenChatLabel')}</span>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-800/80 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.keepGameOpenDefault}
              onChange={(e) => updatePrefs({ keepGameOpenDefault: e.target.checked })}
              className="mt-0.5 rounded accent-amber-500"
            />
            <span>{t('keepGameOpenDefaultLabel')}</span>
          </label>
        </div>
      </section>

      {/* 3b. Software Updates (Wispbyte Auto-Updater) */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <ArrowDownCircle className="w-4 h-4 text-amber-400" />
              <span>{t('updateSectionTitle')}</span>
            </div>
            <p className="text-xs text-slate-400">{t('updateSectionDesc')}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-1.5 rounded-md bg-[#0B0F17] border border-slate-800 font-mono text-xs text-slate-300">
              {t('currentVersionLabel')} : v{appVersion}
            </span>
            <button
              type="button"
              disabled={checkingUpdate || installingUpdate}
              onClick={() => void onCheckUpdate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin text-amber-400' : ''}`} />
              {checkingUpdate ? t('checkingUpdate') : t('checkUpdatesBtn')}
            </button>
          </div>
        </div>

        {updateState && (
          <div className="p-4 rounded-xl bg-[#0B0F17] border border-slate-800 space-y-3">
            {updateState.error ? (
              <p className="text-xs text-red-400">
                {isEn ? 'Update check failed:' : 'Erreur de vérification :'} {updateState.error}
              </p>
            ) : updateState.updateAvailable && updateState.latest ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-amber-400">
                      {t('updateReadyTitle')} : v{updateState.latest.version}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
                      {updateState.latest.fileName} · {formatFileSize(updateState.latest.sizeBytes, prefs.language)}
                    </p>
                  </div>

                  {isDesktop ? (
                    <button
                      type="button"
                      disabled={installingUpdate}
                      onClick={() => void onInstallUpdate()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {installingUpdate ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {installingUpdate
                        ? isEn
                          ? 'Updating...'
                          : 'Mise à jour en cours...'
                        : t('installUpdateBtn')}
                    </button>
                  ) : (
                    <a
                      href={`${getApiBaseUrl()}/api/updates/download`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isEn ? 'Download .exe' : 'Télécharger le .exe'}
                    </a>
                  )}
                </div>

                {updateState.latest.notes && (
                  <p className="text-xs text-slate-300 whitespace-pre-wrap bg-[#111827] border border-slate-800 rounded-lg p-3">
                    {updateState.latest.notes}
                  </p>
                )}

                {!isDesktop && <p className="text-[11px] text-slate-500">{t('updateWebNote')}</p>}
              </div>
            ) : (
              <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                {t('upToDateMsg')} (v{appVersion})
              </p>
            )}

            {updateProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span>
                    {updateProgress.phase === 'downloading' &&
                      (isEn ? 'Downloading new version...' : 'Téléchargement de la nouvelle version...')}
                    {updateProgress.phase === 'verifying' &&
                      (isEn ? 'Verifying integrity (SHA-256)...' : 'Vérification de l’intégrité (SHA-256)...')}
                    {updateProgress.phase === 'installing' &&
                      (isEn
                        ? 'Replacing executable & restarting VortexLink...'
                        : 'Remplacement du logiciel et redémarrage automatique...')}
                    {updateProgress.phase === 'error' && (updateProgress.detail || 'Error')}
                  </span>
                  <span className="font-mono tabular-nums">{updateProgress.percent}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      updateProgress.phase === 'error' ? 'bg-red-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.max(4, updateProgress.percent)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Quiet Bug Reporting */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Bug className="w-4 h-4 text-amber-400" />
            <span>{t('bugReportSection')}</span>
          </div>
          <p className="text-xs text-slate-400">{t('bugReportDesc')}</p>
        </div>

        <form onSubmit={(e) => void handleSendBugReport(e)} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                {t('bugCategoryLabel')}
              </label>
              <select
                value={bugCategory}
                onChange={(e) => setBugCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
              >
                <option value="comparison">
                  {isEn ? 'Mod comparison / matching' : 'Comparaison de mods'}
                </option>
                <option value="download">
                  {isEn ? 'Auto-download / Nexus links' : 'Téléchargement / liens Nexus'}
                </option>
                <option value="game-launch">
                  {isEn ? 'Game launch diagnostic' : 'Diagnostic lancement du jeu'}
                </option>
                <option value="p2p">{isEn ? 'P2P connection / chat' : 'Connexion P2P / tchat'}</option>
                <option value="ui">{isEn ? 'Interface / theme' : 'Interface / thème'}</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs text-slate-400 mb-1.5">
                {t('bugSummaryLabel')}
              </label>
              <textarea
                rows={3}
                value={bugText}
                onChange={(e) => setBugText(e.target.value)}
                placeholder={t('bugSummaryPlaceholder')}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70 resize-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={includeTech}
                onChange={(e) => setIncludeTech(e.target.checked)}
                className="rounded accent-amber-500"
              />
              {t('bugIncludeTech')}
            </label>

            <button
              type="submit"
              disabled={sendingBug || bugText.trim().length < 4}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingBug ? t('bugSending') : t('bugSendBtn')}
            </button>
          </div>

          {bugFeedback && (
            <p className={`text-xs ${bugFeedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
              {bugFeedback.text}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PowerOff,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type { DuplicateGroup, GameProfile } from '../types/vortex';
import { formatFileSize, formatModVersion } from '../utils/vortexParser';

interface DuplicatesViewProps {
  game: GameProfile;
  duplicates: DuplicateGroup[];
  dismissedDuplicates: DuplicateGroup[];
  onDismissDuplicate: (groupId: string) => void;
  onRestoreDuplicate: (groupId: string) => void;
  onToggleModEnabled: (modId: string) => void;
  onDeleteMod: (modId: string) => void;
}

export function DuplicatesView({
  game,
  duplicates,
  dismissedDuplicates,
  onDismissDuplicate,
  onRestoreDuplicate,
  onToggleModEnabled,
  onDeleteMod,
}: DuplicatesViewProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const lang = prefs.language;
  const [showDismissed, setShowDismissed] = useState(false);

  return (
    <div className="space-y-5">
      {duplicates.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-12 text-center space-y-3">
          <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
          <h2 className="font-display text-lg font-bold text-slate-100">
            {isEn
              ? `No conflicts or duplicates to review for ${game.name}`
              : `Aucun conflit ou doublon à vérifier pour ${game.name}`}
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {isEn
              ? `VortexLink automatically checks duplicate Nexus Mods IDs, conflicting plugin files (${game.pluginExtensions.join(', ')}), and redundant archives.`
              : `VortexLink vérifie automatiquement les identifiants Nexus Mods en double, les fichiers plugins en conflit (${game.pluginExtensions.join(', ')}) et les archives redondantes.`}
          </p>
        </div>
      ) : (
        <>
          <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-100">
                {isEn
                  ? `Duplicates & Conflicts Inspector — ${game.name}`
                  : `Inspecteur de doublons & conflits — ${game.name}`}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                <span className="font-mono tabular-nums text-amber-400 font-semibold">
                  {duplicates.length}
                </span>{' '}
                {isEn ? (
                  <>
                    group(s) to check. If a group is just a dependency, patch, or optional file from
                    the same mod, simply click <strong>“Looks good”</strong>.
                  </>
                ) : (
                  <>
                    groupe(s) à vérifier. Si un groupe correspond à une dépendance, un patch ou un
                    fichier optionnel du mod principal, cliquez simplement sur{' '}
                    <strong>« Tout est bon »</strong>.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            {duplicates.map((group) => (
              <section
                key={group.id}
                className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-3.5 bg-[#0E1420] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          group.severity === 'high' ? 'text-red-400' : 'text-amber-400'
                        }`}
                      />
                      <span className="text-sm font-semibold text-slate-100">
                        {group.reasonLabel}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span
                        className={`text-xs font-medium ${
                          group.severity === 'high' ? 'text-red-400' : 'text-amber-400'
                        }`}
                      >
                        {group.severity === 'high'
                          ? isEn
                            ? 'Check recommended'
                            : 'À vérifier'
                          : isEn
                            ? 'Likely duplicate'
                            : 'Doublon probable'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{group.detail}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDismissDuplicate(group.id)}
                    title={
                      isEn
                        ? 'Mark this group as expected (e.g., patch or dependency from the same Nexus mod)'
                        : 'Marquer ce groupe comme normal (ex : patch ou dépendance du même mod Nexus)'
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {isEn ? 'Looks good' : 'Tout est bon'}
                  </button>
                </div>

                <div className="divide-y divide-slate-800/70">
                  {group.mods.map((mod) => (
                    <div
                      key={mod.id}
                      className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs ${
                        !mod.enabled ? 'opacity-55' : ''
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-100 truncate">{mod.name}</span>
                          <span className="font-mono text-amber-400 tabular-nums shrink-0">
                            {formatModVersion(mod.version, mod.versionUnknown)}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className={mod.enabled ? 'text-emerald-400' : 'text-slate-500'}>
                            {mod.enabled
                              ? isEn
                                ? 'Enabled'
                                : 'Activé'
                              : isEn
                                ? 'Disabled'
                                : 'Désactivé'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {mod.fileName || mod.author}
                          {mod.nexusModId ? ` · Nexus #${mod.nexusModId}` : ''}
                          {mod.fileSizeBytes ? ` · ${formatFileSize(mod.fileSizeBytes, lang)}` : ''}
                          {mod.plugins && mod.plugins.length > 0
                            ? ` · ${mod.plugins.join(', ')}`
                            : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleModEnabled(mod.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                        >
                          <PowerOff className="w-3.5 h-3.5 text-amber-400" />
                          {mod.enabled
                            ? isEn
                              ? 'Disable'
                              : 'Désactiver'
                            : isEn
                              ? 'Re-enable'
                              : 'Réactiver'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMod(mod.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-medium text-red-300 transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {isEn ? 'Remove' : 'Supprimer'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      {/* Dismissed / validated groups section */}
      {dismissedDuplicates.length > 0 && (
        <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDismissed((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-xs font-medium text-slate-300 hover:bg-[#161F30]/60 transition-colors"
          >
            <span className="flex items-center gap-2">
              {showDismissed ? (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400" />
              )}
              <span>
                {isEn
                  ? `Groups marked “Looks good” (${dismissedDuplicates.length})`
                  : `Groupes marqués « Tout est bon » (${dismissedDuplicates.length})`}
              </span>
            </span>
            <span className="text-[11px] text-slate-500">
              {showDismissed ? (isEn ? 'Hide' : 'Masquer') : isEn ? 'Show' : 'Afficher'}
            </span>
          </button>

          {showDismissed && (
            <div className="divide-y divide-slate-800/70 border-t border-slate-800/80">
              {dismissedDuplicates.map((group) => (
                <div
                  key={group.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-medium text-slate-200">
                      {group.reasonLabel} ·{' '}
                      <span className="text-emerald-400 font-normal">
                        {isEn ? 'Approved' : 'Validé'}
                      </span>
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 truncate">
                      {group.mods
                        .map((m) => `${m.name} (${formatModVersion(m.version, m.versionUnknown)})`)
                        .join('  /  ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreDuplicate(group.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {isEn ? 'Restore' : 'Rétablir'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

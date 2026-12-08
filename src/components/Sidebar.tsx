import { useState } from 'react';
import {
  ArrowDownCircle,
  Check,
  Copy,
  DownloadCloud,
  FolderSync,
  GitCompareArrows,
  Layers,
  Loader2,
  Pencil,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Users,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type { FriendPeer, IncomingInvite } from '../types/vortex';
import type { UpdateCheckResult } from '../utils/serverConfig';
import { VortexLogo } from './VortexLogo';

export type ActiveTab =
  | 'mods'
  | 'compare'
  | 'coop-download'
  | 'duplicates'
  | 'game-diagnostic'
  | 'friends'
  | 'settings';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  peerId: string;
  displayName: string;
  onUpdateDisplayName: (name: string) => void;
  serverConnected: boolean;
  onRetryConnection?: () => void;
  modCount: number;
  duplicateCount: number;
  coopQueueCount?: number;
  friends: FriendPeer[];
  incomingInvites: IncomingInvite[];
  pendingCompareCount: number;
  connectedFolderLabel: string | null;
  onOpenVortexModal: () => void;
  appVersion: string;
  updateState: UpdateCheckResult | null;
  checkingUpdate: boolean;
  onTriggerUpdateAction: () => void;
  showOwnerBuildLink?: boolean;
  onBrandSecretClick?: () => void;
  onOpenOwnerBuildModal?: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  peerId,
  displayName,
  onUpdateDisplayName,
  serverConnected,
  onRetryConnection,
  modCount,
  duplicateCount,
  coopQueueCount = 0,
  friends,
  incomingInvites,
  pendingCompareCount,
  connectedFolderLabel,
  onOpenVortexModal,
  appVersion,
  updateState,
  checkingUpdate,
  onTriggerUpdateAction,
  showOwnerBuildLink,
  onBrandSecretClick,
  onOpenOwnerBuildModal,
}: SidebarProps) {
  const { t } = usePreferences();
  const [copied, setCopied] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(displayName);

  const onlineFriendsCount = friends.filter((f) => f.status === 'accepted' && f.online).length;
  const acceptedCount = friends.filter((f) => f.status === 'accepted').length;

  const handleCopyPeerId = async () => {
    try {
      await navigator.clipboard.writeText(peerId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const commitDisplayName = () => {
    const cleaned = draftName.trim();
    if (cleaned) {
      onUpdateDisplayName(cleaned);
    } else {
      setDraftName(displayName);
    }
    setEditingName(false);
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof Layers;
    meta?: string;
    alert?: boolean;
  }> = [
    {
      id: 'mods',
      label: t('navMods'),
      icon: Layers,
      meta: String(modCount),
    },
    {
      id: 'compare',
      label: t('navCompare'),
      icon: GitCompareArrows,
      meta: pendingCompareCount > 0 ? `${pendingCompareCount} ${t('navPending')}` : undefined,
      alert: pendingCompareCount > 0,
    },
    {
      id: 'coop-download',
      label: t('navCoopDownload'),
      icon: DownloadCloud,
      meta: coopQueueCount > 0 ? String(coopQueueCount) : undefined,
      alert: coopQueueCount > 0,
    },
    {
      id: 'duplicates',
      label: t('navDuplicates'),
      icon: ShieldAlert,
      meta: duplicateCount > 0 ? String(duplicateCount) : '0',
      alert: duplicateCount > 0,
    },
    {
      id: 'game-diagnostic',
      label: t('navGameDiag'),
      icon: Stethoscope,
    },
    {
      id: 'friends',
      label: t('navFriends'),
      icon: Users,
      meta:
        incomingInvites.length > 0
          ? `+${incomingInvites.length}`
          : `${onlineFriendsCount}/${acceptedCount}`,
      alert: incomingInvites.length > 0,
    },
    {
      id: 'settings',
      label: t('navSettings'),
      icon: Settings,
    },
  ];

  const hasUpdate = Boolean(updateState?.updateAvailable && updateState.latest);

  return (
    <aside className="w-[264px] shrink-0 bg-[#111827] border-r border-slate-800/80 flex flex-col justify-between select-none">
      <div>
        {/* Brand wordmark + logo */}
        <div className="h-14 px-5 flex items-center justify-between gap-2 border-b border-slate-800/80">
          <div
            onClick={onBrandSecretClick}
            className="flex items-center gap-2.5 min-w-0 cursor-default"
          >
            <VortexLogo className="w-7 h-7 rounded-md shrink-0 object-cover" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap">
              VortexLink
            </span>
          </div>
          <span className="font-mono text-[10px] text-slate-500">v{appVersion}</span>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1" aria-label="Navigation principale">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70 ${
                  isActive
                    ? 'bg-[#1B2436] text-amber-400'
                    : 'text-slate-300 hover:bg-[#161F30] hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-400'}`} />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </span>
                {item.meta !== undefined && (
                  <span
                    className={`font-mono text-xs tabular-nums shrink-0 ${
                      item.alert
                        ? 'text-amber-400 font-semibold'
                        : isActive
                          ? 'text-amber-300/80'
                          : 'text-slate-500'
                    }`}
                  >
                    {item.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Vortex folder bridge summary */}
        <div className="mx-3 mt-3 pt-3 border-t border-slate-800/80">
          <p className="px-2 text-xs font-medium text-slate-400 mb-2">{t('vortexSource')}</p>
          <button
            type="button"
            onClick={onOpenVortexModal}
            className="w-full text-left px-3 py-2.5 rounded-lg bg-[#0E1420] border border-slate-800/90 hover:border-slate-700 transition-colors group"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200 truncate">
                {connectedFolderLabel || t('noFolderLinked')}
              </span>
              <FolderSync className="w-3.5 h-3.5 text-amber-400 shrink-0 group-hover:translate-x-0.5 transition-transform" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1 truncate">
              {connectedFolderLabel ? t('clickToResync') : t('scanOrImport')}
            </p>
          </button>
        </div>

        {/* Software Update Button (Wispbyte) */}
        <div className="mx-3 mt-2.5">
          <button
            type="button"
            onClick={onTriggerUpdateAction}
            disabled={checkingUpdate}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
              hasUpdate
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300 hover:bg-amber-500/25'
                : 'bg-[#0E1420] border-slate-800/90 text-slate-300 hover:border-slate-700 hover:text-slate-100'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {checkingUpdate ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
              ) : (
                <ArrowDownCircle
                  className={`w-3.5 h-3.5 shrink-0 ${hasUpdate ? 'text-amber-400' : 'text-slate-400'}`}
                />
              )}
              <span className="truncate">
                {checkingUpdate
                  ? t('checkingUpdate')
                  : hasUpdate
                    ? `${t('updateBtnLabel')} v${updateState?.latest?.version}`
                    : t('updateBtnLabel')}
              </span>
            </span>
            {hasUpdate && (
              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Private Peer ID Card */}
      <div className="p-3 border-t border-slate-800/80 bg-[#0E1420]/70">
        <div className="px-1 pb-2 flex items-center justify-between gap-2">
          {editingName ? (
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitDisplayName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitDisplayName();
                if (e.key === 'Escape') {
                  setDraftName(displayName);
                  setEditingName(false);
                }
              }}
              maxLength={32}
              autoFocus
              aria-label={t('editNicknameTitle')}
              className="w-full bg-[#161F30] border border-amber-500/60 rounded px-2 py-1 text-xs text-slate-100 focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftName(displayName);
                setEditingName(true);
              }}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-200 hover:text-amber-400 transition-colors min-w-0"
              title={t('editNicknameTitle')}
            >
              <span className="truncate">{displayName}</span>
              <Pencil className="w-3 h-3 text-slate-500 shrink-0" />
            </button>
          )}
          {serverConnected ? (
            <span className="flex items-center gap-1.5 text-[11px] text-slate-400 shrink-0">
              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
              {t('p2pReady')}
            </span>
          ) : (
            <button
              type="button"
              onClick={onRetryConnection}
              title={t('retryConnectionTitle')}
              className="flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-amber-300 transition-colors shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
              {t('reconnecting')}
            </button>
          )}
        </div>

        <div className="rounded-lg bg-[#0B0F17] border border-slate-800/90 p-2.5">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] text-slate-500">{t('yourPrivatePeerId')}</span>
            <button
              type="button"
              onClick={handleCopyPeerId}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3" />
                  {t('copied')}
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  {t('copy')}
                </>
              )}
            </button>
          </div>
          <p className="font-mono text-xs text-slate-100 tracking-wide select-all truncate">
            {peerId}
          </p>
        </div>

        <p className="mt-2 px-1 text-[11px] leading-relaxed text-slate-500">
          {t('strictPrivacyNote')}
        </p>

        {showOwnerBuildLink && onOpenOwnerBuildModal && (
          <button
            type="button"
            onClick={onOpenOwnerBuildModal}
            className="mt-2.5 w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/35 text-[11px] font-semibold text-amber-300 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
              Mode Admin actif
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          </button>
        )}
      </div>
    </aside>
  );
}

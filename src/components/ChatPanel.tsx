import { Fragment, useEffect, useRef, useState } from 'react';
import {
  CornerUpLeft,
  Download,
  DownloadCloud,
  ExternalLink,
  GitCompareArrows,
  ImagePlus,
  Link2,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import type {
  ChatAttachment,
  ChatImageAttachment,
  ChatMessage,
  ChatModLinkAttachment,
  ChatReplyRef,
  FriendPeer,
} from '../types/vortex';
import { formatFileSize } from '../utils/vortexParser';

interface ChatPanelProps {
  open: boolean;
  onClose: () => void;
  friends: FriendPeer[];
  selectedFriendId: string;
  onSelectFriend: (peerId: string) => void;
  selfPeerId: string;
  messages: ChatMessage[];
  typingPeers: Record<string, boolean>;
  onSendMessage: (
    peerId: string,
    text: string,
    options?: {
      replyTo?: ChatReplyRef;
      attachment?: ChatAttachment;
    },
  ) => void;
  onTypingChange: (peerId: string, isTyping: boolean) => void;
  onOpenSyncToken: (token: string) => void;
  onJumpToFriends: () => void;
  onJumpToCoopDownload?: () => void;
  onAddLinkToCoopDownload?: (peerId: string, url: string, title?: string) => void;
}

const URL_TOKEN_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|nxm:\/\/[a-z0-9_-]+\/mods\/\d+(?:\/files\/\d+)?)/gi;

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeNxmUrl(raw: string): boolean {
  return /^nxm:\/\/[a-z0-9_-]+\/mods\/\d+(?:\/files\/\d+)?$/i.test(raw.trim());
}

function isSafeImageDataUrl(raw: string): boolean {
  return (
    typeof raw === 'string' &&
    raw.length <= 700_000 &&
    /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(raw)
  );
}

export function detectSpecialLink(text: string): ChatModLinkAttachment | null {
  const matches = text.match(URL_TOKEN_REGEX);
  if (!matches || matches.length === 0) return null;

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?)]+$/, '');
    // 1. Vortex nxm:// link
    const nxmMatch = cleaned.match(/^nxm:\/\/([a-z0-9_-]+)\/mods\/(\d+)/i);
    if (nxmMatch && isSafeNxmUrl(cleaned)) {
      return {
        kind: 'mod-link',
        url: cleaned,
        site: 'vortex-nxm',
        title: `Mod Vortex #${nxmMatch[2]} (${nxmMatch[1]})`,
        nexusDomain: nxmMatch[1],
        nexusModId: nxmMatch[2],
      };
    }

    if (!isSafeExternalUrl(cleaned)) continue;
    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      continue;
    }

    // 2. VortexLink ?sync=<48-hex> link
    const syncToken = parsed.searchParams.get('sync');
    if (syncToken && /^[a-f0-9]{48}$/i.test(syncToken)) {
      return {
        kind: 'mod-link',
        url: cleaned,
        site: 'sync-link',
        title: 'Pack de synchronisation VortexLink',
      };
    }

    // 3. Nexus Mods mod page
    const nexusMatch = parsed.pathname.match(/^\/([a-z0-9_-]+)\/mods\/(\d+)/i);
    if (parsed.hostname.toLowerCase().includes('nexusmods.com') && nexusMatch) {
      return {
        kind: 'mod-link',
        url: cleaned,
        site: 'nexus',
        title: `Nexus Mods #${nexusMatch[2]} (${nexusMatch[1]})`,
        nexusDomain: nexusMatch[1],
        nexusModId: nexusMatch[2],
      };
    }

    // 4. GitHub release/repo
    if (parsed.hostname.toLowerCase().includes('github.com')) {
      const segs = parsed.pathname.split('/').filter(Boolean);
      return {
        kind: 'mod-link',
        url: cleaned,
        site: 'github',
        title: segs.length >= 2 ? `GitHub · ${segs[0]}/${segs[1]}` : 'GitHub',
      };
    }

    // 5. Steam Workshop
    if (parsed.hostname.toLowerCase().includes('steamcommunity.com') && parsed.pathname.includes('filedetails')) {
      return {
        kind: 'mod-link',
        url: cleaned,
        site: 'steam',
        title: 'Steam Workshop',
      };
    }
  }
  return null;
}

async function compressImageFileToDataUrl(file: File): Promise<ChatImageAttachment | null> {
  if (!file.type.startsWith('image/')) return null;
  return await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = () => {
        const maxDim = 1080;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        // Try WebP first, fall back to JPEG, stepping quality down if needed so WebRTC DataChannel stays fast
        let dataUrl = canvas.toDataURL('image/webp', 0.78);
        if (!dataUrl.startsWith('data:image/webp') || dataUrl.length > 260_000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.76);
        }
        if (dataUrl.length > 360_000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.56);
        }
        if (!isSafeImageDataUrl(dataUrl)) {
          resolve(null);
          return;
        }
        resolve({
          kind: 'image',
          dataUrl,
          fileName: file.name || 'image.jpg',
          width,
          height,
        });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function renderTextWithLinks(text: string) {
  const parts = text.split(URL_TOKEN_REGEX);
  return parts.map((part, idx) => {
    if (isSafeExternalUrl(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="vl-chat-accent-text hover:opacity-85 underline underline-offset-2 break-all"
        >
          {part}
        </a>
      );
    }
    if (isSafeNxmUrl(part)) {
      return (
        <a
          key={idx}
          href={part}
          className="vl-chat-accent-text hover:opacity-85 underline underline-offset-2 break-all font-mono"
        >
          {part}
        </a>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function ChatPanel({
  open,
  onClose,
  friends,
  selectedFriendId,
  onSelectFriend,
  selfPeerId,
  messages,
  typingPeers,
  onSendMessage,
  onTypingChange,
  onOpenSyncToken,
  onJumpToFriends,
  onJumpToCoopDownload,
  onAddLinkToCoopDownload,
}: ChatPanelProps) {
  const { prefs } = usePreferences();
  const isEn = prefs.language === 'en';
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatReplyRef | null>(null);
  const [pendingImage, setPendingImage] = useState<ChatImageAttachment | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const acceptedFriends = friends.filter((f) => f.status === 'accepted');
  const activeFriend =
    acceptedFriends.find((f) => f.peerId === selectedFriendId) || acceptedFriends[0] || null;

  const conversation = activeFriend
    ? messages.filter((m) => m.peerId === activeFriend.peerId)
    : [];

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [conversation.length, activeFriend?.peerId, open]);

  if (!open) return null;

  const detectedDraftLink = draft.trim() ? detectSpecialLink(draft) : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFriend) return;
    const text = draft.trim();
    if (!text && !pendingImage) return;

    const autoLinkAttachment = !pendingImage && text ? detectSpecialLink(text) : null;
    onSendMessage(activeFriend.peerId, text, {
      replyTo: replyTo || undefined,
      attachment: pendingImage || autoLinkAttachment || undefined,
    });
    setDraft('');
    setReplyTo(null);
    setPendingImage(null);
    setImageError(null);
    onTypingChange(activeFriend.peerId, false);
  };

  const handleInputChange = (value: string) => {
    setDraft(value);
    if (!activeFriend || !activeFriend.online) return;
    onTypingChange(activeFriend.peerId, value.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      onTypingChange(activeFriend.peerId, false);
    }, 2000);
  };

  const handleSelectImageFile = async (file: File | null | undefined) => {
    if (!file) return;
    setImageError(null);
    const compressed = await compressImageFileToDataUrl(file);
    if (!compressed) {
      setImageError(
        isEn
          ? 'Unsupported or unreadable image file.'
          : 'Image non supportée ou impossible à préparer.',
      );
      return;
    }
    setPendingImage(compressed);
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        await handleSelectImageFile(file);
        return;
      }
    }
  };

  const startReply = (msg: ChatMessage, isSelf: boolean) => {
    const preview =
      msg.text.trim() ||
      (msg.attachment?.kind === 'image'
        ? isEn
          ? '[Image]'
          : '[Image]'
        : msg.attachment?.kind === 'mod-link'
          ? msg.attachment.title
          : msg.attachment?.kind === 'sync-pack'
            ? msg.attachment.gameName
            : isEn
              ? 'Attachment'
              : 'Pièce jointe');
    setReplyTo({
      messageId: msg.id,
      senderName: isSelf ? (isEn ? 'You' : 'Vous') : msg.senderName,
      previewText: preview.slice(0, 120),
      hasImage: msg.attachment?.kind === 'image',
    });
  };

  const renderLinkCard = (link: ChatModLinkAttachment) => {
    const syncToken =
      link.site === 'sync-link'
        ? (() => {
            try {
              return new URL(link.url).searchParams.get('sync') || '';
            } catch {
              return '';
            }
          })()
        : '';

    return (
      <div className="mt-2 pt-2 border-t border-white/15 space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold vl-chat-accent-text">
          <Link2 className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{link.title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {link.site === 'sync-link' && syncToken && (
            <button
              type="button"
              onClick={() => onOpenSyncToken(syncToken)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded vl-chat-accent-btn font-semibold text-[11px]"
            >
              <Download className="w-3 h-3" />
              {isEn ? 'Open sync pack' : 'Ouvrir le pack'}
            </button>
          )}
          {link.nexusDomain && link.nexusModId && (
            <a
              href={`nxm://${encodeURIComponent(link.nexusDomain)}/mods/${encodeURIComponent(link.nexusModId)}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded vl-chat-accent-btn font-semibold text-[11px]"
            >
              <Download className="w-3 h-3" />
              Vortex (nxm)
            </a>
          )}
          {isSafeExternalUrl(link.url) && (
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px]"
            >
              {link.site === 'nexus'
                ? 'Nexus'
                : link.site === 'github'
                  ? 'GitHub'
                  : link.site === 'steam'
                    ? 'Steam'
                    : isEn
                      ? 'Open'
                      : 'Ouvrir'}
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {activeFriend && onAddLinkToCoopDownload && isSafeExternalUrl(link.url) && (
            <button
              type="button"
              onClick={() => onAddLinkToCoopDownload(activeFriend.peerId, link.url, link.title)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-sky-300 text-[11px]"
              title={isEn ? 'Add to Download Together' : 'Ajouter à Télécharger ensemble'}
            >
              <DownloadCloud className="w-3 h-3" />
              {isEn ? 'Co-op' : 'Ensemble'}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className="vl-chat-panel w-[360px] shrink-0 border-l border-slate-800/80 flex flex-col h-full">
      {/* Header */}
      <div className="h-14 px-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 vl-chat-accent-text shrink-0" />
          <span className="font-display text-sm font-bold truncate">
            {isEn ? 'Private P2P Chat' : 'Tchat P2P privé'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/10 transition-colors"
          aria-label={isEn ? 'Close chat' : 'Fermer le tchat'}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Friend conversation selector */}
      {acceptedFriends.length > 0 ? (
        <div className="vl-chat-bar px-4 py-3 border-b border-slate-800/80">
          <label className="block text-[11px] text-slate-400 mb-1.5">
            {isEn ? 'Chatting with' : 'Discussion avec'}
          </label>
          <select
            value={activeFriend?.peerId || ''}
            onChange={(e) => {
              onSelectFriend(e.target.value);
              setReplyTo(null);
            }}
            className="vl-chat-input w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-medium text-slate-100 focus:outline-none"
          >
            {acceptedFriends.map((f) => (
              <option key={f.peerId} value={f.peerId}>
                {f.nickname} ({f.online ? (isEn ? 'Online' : 'En ligne') : isEn ? 'Offline' : 'Hors ligne'})
                {f.unreadCount > 0 ? ` — ${f.unreadCount} ${isEn ? 'unread' : 'non lu(s)'}` : ''}
              </option>
            ))}
          </select>

          {activeFriend && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    activeFriend.online ? 'bg-emerald-500' : 'bg-slate-600'
                  }`}
                />
                {activeFriend.online
                  ? activeFriend.transport === 'webrtc'
                    ? 'Direct P2P (WebRTC)'
                    : isEn
                      ? 'Connected (Private Relay)'
                      : 'Connecté (Relais privé)'
                  : isEn
                    ? 'Offline'
                    : 'Hors ligne'}
              </span>
              <span className="font-mono text-slate-500 truncate max-w-[140px]">
                {activeFriend.peerId}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <MessageSquare className="w-8 h-8 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            {isEn ? 'No connected friend' : 'Aucun ami connecté'}
          </p>
          <p className="text-xs text-slate-500 leading-relaxed">
            {isEn
              ? 'Add your friend using their private Peer ID to chat, share images, and sync mods together.'
              : 'Ajoutez votre amie avec son Peer ID privé pour discuter, envoyer des images et synchroniser vos mods.'}
          </p>
          <button
            type="button"
            onClick={onJumpToFriends}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
          >
            {isEn ? 'Add a Peer ID' : 'Ajouter un Peer ID'}
          </button>
        </div>
      )}

      {/* Messages feed */}
      {activeFriend && (
        <>
          <div ref={listRef} className="flex-1 overflow-y-auto p-4 space-y-3">
            {conversation.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2">
                <p className="text-xs font-medium text-slate-300">
                  {isEn ? `Private channel with ${activeFriend.nickname}` : `Canal privé avec ${activeFriend.nickname}`}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {isEn
                    ? 'Send messages, reply to specific messages, paste images, or share Nexus Mods links directly.'
                    : 'Échangez vos messages, répondez à un message précis, collez des images ou envoyez directement des liens Nexus Mods.'}
                </p>
              </div>
            ) : (
              conversation.map((msg) => {
                const isSelf = msg.senderPeerId === selfPeerId;
                const time = new Date(msg.timestamp).toLocaleTimeString(isEn ? 'en-US' : 'fr-FR', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const fallbackLink =
                  !msg.attachment && msg.text ? detectSpecialLink(msg.text) : null;

                return (
                  <div
                    key={msg.id}
                    className={`group flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 mb-1 px-1">
                      <span>{isSelf ? (isEn ? 'You' : 'Vous') : msg.senderName}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{time}</span>
                      <button
                        type="button"
                        onClick={() => startReply(msg, isSelf)}
                        className="opacity-60 group-hover:opacity-100 text-slate-400 hover:text-amber-400 transition-opacity p-0.5"
                        title={isEn ? 'Reply to this message' : 'Répondre à ce message'}
                        aria-label={isEn ? 'Reply' : 'Répondre'}
                      >
                        <CornerUpLeft className="w-3 h-3" />
                      </button>
                    </div>

                    <div
                      className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        isSelf ? 'vl-chat-bubble-self' : 'vl-chat-bubble-friend'
                      }`}
                    >
                      {/* Quoted reply header */}
                      {msg.replyTo && (
                        <div className="vl-chat-quote mb-2 pl-2.5 py-1 rounded-r text-[11px]">
                          <p className="font-semibold vl-chat-accent-text truncate">
                            {msg.replyTo.senderName}
                          </p>
                          <p className="opacity-75 truncate">{msg.replyTo.previewText}</p>
                        </div>
                      )}

                      {msg.text && (
                        <p className="whitespace-pre-wrap break-words">
                          {renderTextWithLinks(msg.text)}
                        </p>
                      )}

                      {/* Image attachment */}
                      {msg.attachment?.kind === 'image' && isSafeImageDataUrl(msg.attachment.dataUrl) && (
                        <div className={msg.text ? 'mt-2' : ''}>
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage(
                                msg.attachment?.kind === 'image' ? msg.attachment.dataUrl : null,
                              )
                            }
                            className="block rounded-lg overflow-hidden border border-slate-700/70 hover:border-amber-400/60 transition-colors"
                          >
                            <img
                              src={msg.attachment.dataUrl}
                              alt={msg.attachment.fileName || 'Image'}
                              className="max-h-56 max-w-full object-contain bg-black/30"
                            />
                          </button>
                        </div>
                      )}

                      {/* Recognized Mod / Nexus / Sync Link card */}
                      {msg.attachment?.kind === 'mod-link' && renderLinkCard(msg.attachment)}
                      {fallbackLink && renderLinkCard(fallbackLink)}

                      {/* Co-op Download attachment */}
                      {msg.attachment?.kind === 'coop-download' && (
                        <div className="mt-2 pt-2 border-t border-slate-700/60 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-sky-300 font-semibold text-[11px]">
                            <DownloadCloud className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{msg.attachment.modName}</span>
                          </div>
                          <p className="text-[11px] text-slate-400">
                            {msg.attachment.gameName}
                            {msg.attachment.sizeBytes
                              ? ` · ${formatFileSize(msg.attachment.sizeBytes, prefs.language)}`
                              : ''}
                          </p>
                          {onJumpToCoopDownload && (
                            <button
                              type="button"
                              onClick={onJumpToCoopDownload}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-[11px] font-medium"
                            >
                              {isEn ? 'Open Download Together' : 'Voir dans Télécharger ensemble'}
                            </button>
                          )}
                        </div>
                      )}

                      {msg.attachment?.kind === 'sync-pack' && (
                        <div className="mt-2 pt-2 border-t border-white/15 space-y-2">
                          <div className="font-medium vl-chat-accent-text">
                            {isEn ? 'Quick sync pack' : 'Pack rapide'} · {msg.attachment.gameName}
                          </div>
                          <div className="text-[11px] opacity-75">
                            {msg.attachment.directionLabel} ({msg.attachment.modCount} mods)
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSyncToken(
                                msg.attachment!.kind === 'sync-pack' ? msg.attachment!.token : '',
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md vl-chat-accent-btn font-semibold text-[11px] transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {isEn ? 'Open sync link' : 'Ouvrir le lien de synchro'}
                          </button>
                        </div>
                      )}

                      {msg.attachment?.kind === 'compare-summary' && (
                        <div className="mt-2 pt-2 border-t border-white/15 text-[11px] flex items-center gap-2">
                          <GitCompareArrows className="w-3.5 h-3.5 vl-chat-accent-text shrink-0" />
                          <span>
                            {msg.attachment.gameName} : {msg.attachment.commonCount}{' '}
                            {isEn ? 'common' : 'communs'} · {msg.attachment.diffCount}{' '}
                            {isEn ? 'different' : 'différents'} · {msg.attachment.conflictCount}{' '}
                            {isEn ? 'conflicts' : 'conflits'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {typingPeers[activeFriend.peerId] && (
              <div className="text-[11px] text-slate-400 italic px-1">
                {activeFriend.nickname} {isEn ? 'is typing...' : 'écrit...'}
              </div>
            )}
          </div>

          {/* Input composer */}
          <form onSubmit={handleSubmit} className="vl-chat-bar p-3 border-t border-slate-800/80 space-y-2">
            {!activeFriend.online && (
              <p className="text-[11px] text-slate-500">
                {isEn
                  ? `${activeFriend.nickname} is offline. Connect at the same time to chat over P2P.`
                  : `${activeFriend.nickname} est hors ligne. Connectez-vous en même temps pour discuter en P2P.`}
              </p>
            )}

            {/* Reply preview strip */}
            {replyTo && (
              <div className="vl-chat-quote flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px]">
                <div className="min-w-0">
                  <span className="font-semibold vl-chat-accent-text">
                    {isEn ? `Replying to ${replyTo.senderName}` : `Répondre à ${replyTo.senderName}`}
                  </span>
                  <p className="opacity-75 truncate">{replyTo.previewText}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="p-1 text-slate-400 hover:text-slate-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Pending image preview */}
            {pendingImage && (
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#161F30] border border-slate-700">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pendingImage.dataUrl}
                    alt="Preview"
                    className="w-12 h-12 rounded object-cover border border-slate-700 shrink-0"
                  />
                  <span className="text-[11px] text-slate-300 truncate">
                    {pendingImage.fileName || 'Image'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImage(null)}
                  className="p-1 text-slate-400 hover:text-red-300 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Live link recognition hint */}
            {!pendingImage && detectedDraftLink && (
              <div className="vl-chat-link-hint flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] truncate">
                <Link2 className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {isEn ? 'Recognized link:' : 'Lien reconnu :'} {detectedDraftLink.title}
                </span>
              </div>
            )}

            {imageError && <p className="text-[11px] text-red-400">{imageError}</p>}

            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  void handleSelectImageFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={!activeFriend.online}
                onClick={() => fileInputRef.current?.click()}
                className="p-2 rounded-lg bg-[#0B0F17] hover:bg-[#161F30] border border-slate-800 text-slate-400 hover:text-amber-400 transition-colors disabled:opacity-40"
                title={isEn ? 'Send an image (or paste with Ctrl+V)' : 'Envoyer une image (ou coller avec Ctrl+V)'}
                aria-label={isEn ? 'Attach image' : 'Joindre une image'}
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => handleInputChange(e.target.value)}
                onPaste={(e) => void handlePaste(e)}
                disabled={!activeFriend.online}
                placeholder={
                  activeFriend.online
                    ? isEn
                      ? `Message ${activeFriend.nickname} (links & Ctrl+V images)...`
                      : `Écrire à ${activeFriend.nickname} (liens & Ctrl+V images)...`
                    : isEn
                      ? 'Waiting for P2P connection...'
                      : 'En attente de connexion P2P...'
                }
                className="vl-chat-input flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!activeFriend.online || (!draft.trim() && !pendingImage)}
                className="vl-chat-accent-btn p-2 rounded-lg transition-colors disabled:opacity-40"
                aria-label={isEn ? 'Send message' : 'Envoyer le message'}
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute top-4 right-4 p-2 rounded-lg bg-slate-900/90 text-slate-200 hover:text-white"
            aria-label={isEn ? 'Close image' : 'Fermer l’image'}
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage}
            alt="Full preview"
            className="max-h-[90vh] max-w-[92vw] rounded-lg shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </aside>
  );
}

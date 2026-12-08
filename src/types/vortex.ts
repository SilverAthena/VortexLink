export type ModCategory =
  | 'framework'
  | 'gameplay'
  | 'textures'
  | 'ui'
  | 'audio'
  | 'patch'
  | 'cosmetic'
  | 'other';

export type SyncScope = 'coop-required' | 'client-only';

export type ParticularityFilter =
  | 'all'
  | 'coop-required'
  | 'client-only'
  | 'framework'
  | 'gameplay'
  | 'textures'
  | 'ui'
  | 'audio'
  | 'patch';

export interface GameProfile {
  id: string;
  name: string;
  shortName: string;
  nexusDomain: string;
  defaultVortexPath: string;
  pluginExtensions: string[];
  coopNote: string;
}

export interface VortexMod {
  id: string;
  name: string;
  normalizedName: string;
  version: string;
  versionUnknown?: boolean;
  author: string;
  category: ModCategory;
  syncScope: SyncScope;
  nexusModId?: string;
  nexusFileId?: string;
  downloadUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  downloadedAt?: number;
  enabled: boolean;
  installedAt: string;
  source: 'vortex-scan' | 'vortex-import' | 'external-folder' | 'manual' | 'sample';
  sourceFolder?: string;
  loader?: string;
  modInternalId?: string;
  plugins?: string[];
  notes?: string;
}

export interface ModTransferProgress {
  transferId: string;
  modKey: string;
  direction: 'download' | 'upload';
  peerId: string;
  peerName: string;
  gameId: string;
  modName: string;
  archiveName?: string;
  source?: 'vortex-download' | 'staging-zip' | 'local-file';
  status: 'requesting' | 'packaging' | 'transferring' | 'saving' | 'done' | 'error' | 'cancelled';
  receivedChunks: number;
  totalChunks: number;
  bytesTransferred: number;
  totalBytes: number;
  savedPath?: string;
  downloadsDir?: string;
  error?: string;
  updatedAt: number;
}

export interface DuplicateGroup {
  id: string;
  reason: 'same-nexus-id' | 'duplicate-plugin' | 'similar-name';
  reasonLabel: string;
  detail: string;
  severity: 'high' | 'medium';
  mods: VortexMod[];
}

export interface FriendPeer {
  peerId: string;
  nickname: string;
  remoteDisplayName?: string;
  status: 'accepted' | 'pending-outgoing' | 'pending-incoming';
  online: boolean;
  transport: 'webrtc' | 'relay' | 'offline';
  addedAt: number;
  unreadCount: number;
}

export interface IncomingInvite {
  id: string;
  fromPeerId: string;
  fromDisplayName: string;
  toPeerId: string;
  createdAt: number;
}

export interface ComparisonSessionRequest {
  requestId: string;
  fromPeerId: string;
  fromDisplayName: string;
  gameId: string;
  gameName: string;
  filter: ParticularityFilter;
  includeDisabled: boolean;
  modCount: number;
  mods: VortexMod[];
  createdAt: number;
}

export interface ModVersionConflict {
  key: string;
  localMod: VortexMod;
  remoteMod: VortexMod;
}

export interface ComparisonResult {
  sessionId: string;
  friendPeerId: string;
  friendName: string;
  gameId: string;
  gameName: string;
  nexusDomain: string;
  filterUsed: ParticularityFilter;
  completedAt: number;
  common: Array<{ local: VortexMod; remote: VortexMod }>;
  versionConflicts: ModVersionConflict[];
  missingLocal: VortexMod[];
  missingRemote: VortexMod[];
  localDuplicates: DuplicateGroup[];
  remoteDuplicates: DuplicateGroup[];
  localCount: number;
  remoteCount: number;
}

export interface ChatReplyRef {
  messageId: string;
  senderName: string;
  previewText: string;
  hasImage?: boolean;
}

export interface ChatSyncAttachment {
  kind: 'sync-pack';
  token: string;
  gameName: string;
  directionLabel: string;
  modCount: number;
}

export interface ChatCompareAttachment {
  kind: 'compare-summary';
  gameName: string;
  commonCount: number;
  diffCount: number;
  conflictCount: number;
}

export interface ChatImageAttachment {
  kind: 'image';
  dataUrl: string;
  fileName?: string;
  width?: number;
  height?: number;
}

export interface ChatModLinkAttachment {
  kind: 'mod-link';
  url: string;
  site: 'nexus' | 'github' | 'steam' | 'vortex-nxm' | 'sync-link' | 'web';
  title: string;
  nexusDomain?: string;
  nexusModId?: string;
}

export interface ChatCoopDownloadAttachment {
  kind: 'coop-download';
  itemId: string;
  gameId: string;
  gameName: string;
  modName: string;
  archiveName?: string;
  sizeBytes?: number;
}

export type ChatAttachment =
  | ChatSyncAttachment
  | ChatCompareAttachment
  | ChatImageAttachment
  | ChatModLinkAttachment
  | ChatCoopDownloadAttachment;

export interface ChatMessage {
  id: string;
  peerId: string; // conversation partner peerId
  senderPeerId: string;
  senderName: string;
  text: string;
  timestamp: number;
  transport?: 'webrtc' | 'relay';
  replyTo?: ChatReplyRef;
  attachment?: ChatAttachment;
}

export interface CoopDownloadItem {
  id: string;
  gameId: string;
  gameName: string;
  nexusDomain: string;
  modName: string;
  archiveName?: string;
  localFilePath?: string;
  nexusModId?: string;
  version?: string;
  url?: string;
  sizeBytes?: number;
  originPeerId: string;
  originName: string;
  targetPeerId: string;
  targetName: string;
  createdAt: number;
  localStatus: 'ready' | 'downloading' | 'saved' | 'error';
  remoteStatus: 'waiting' | 'sending' | 'received' | 'error';
  transferId?: string;
  error?: string;
}

export interface SyncPackModItem {
  name: string;
  version: string;
  author?: string;
  category: string;
  syncScope: string;
  nexusModId?: string;
  nexusFileId?: string;
  downloadUrl?: string;
  reason: 'missing' | 'version-mismatch';
  currentVersion?: string;
}

export interface SyncPackData {
  token: string;
  createdAt: number;
  createdBy: string;
  gameId: string;
  gameName: string;
  nexusDomain: string;
  directionLabel: string;
  mods: SyncPackModItem[];
}

export type P2PPacket =
  | {
      kind: 'chat:message';
      messageId: string;
      text: string;
      timestamp: number;
      senderName: string;
      replyTo?: ChatReplyRef;
      attachment?: ChatAttachment;
    }
  | {
      kind: 'chat:typing';
      isTyping: boolean;
    }
  | {
      kind: 'compare:request';
      request: ComparisonSessionRequest;
    }
  | {
      kind: 'compare:accept';
      requestId: string;
      gameId: string;
      responderName: string;
      filter: ParticularityFilter;
      mods: VortexMod[];
    }
  | {
      kind: 'compare:decline';
      requestId: string;
      reason?: string;
    }
  | {
      kind: 'compare:refresh-request';
      sessionId: string;
      gameId: string;
      filter: ParticularityFilter;
      includeDisabled: boolean;
      requesterName: string;
      mods: VortexMod[];
    }
  | {
      kind: 'compare:refresh-response';
      sessionId: string;
      gameId: string;
      filter: ParticularityFilter;
      responderName: string;
      mods: VortexMod[];
    }
  | {
      kind: 'coop-dl:announce';
      item: {
        id: string;
        gameId: string;
        gameName: string;
        nexusDomain: string;
        modName: string;
        archiveName?: string;
        nexusModId?: string;
        version?: string;
        url?: string;
        sizeBytes?: number;
        hasFile: boolean;
        autoPull?: boolean;
        createdAt: number;
      };
      senderName: string;
    }
  | {
      kind: 'coop-dl:status';
      itemId: string;
      status: 'waiting' | 'sending' | 'received' | 'error';
      error?: string;
    }
  | {
      kind: 'mod-transfer:request';
      transferId: string;
      gameId: string;
      nexusDomain: string;
      modName: string;
      fileName?: string;
      nexusModId?: string;
      version?: string;
      coopItemId?: string;
      archiveName?: string;
    }
  | {
      kind: 'mod-transfer:meta';
      transferId: string;
      ok: boolean;
      modName: string;
      archiveName?: string;
      sizeBytes?: number;
      totalChunks?: number;
      chunkSize?: number;
      downloadedAt?: number;
      source?: 'vortex-download' | 'staging-zip' | 'local-file';
      error?: string;
    }
  | {
      kind: 'mod-transfer:chunk';
      transferId: string;
      chunkIndex: number;
      totalChunks: number;
      dataBase64: string;
    }
  | {
      kind: 'mod-transfer:ack';
      transferId: string;
      chunkIndex: number;
    }
  | {
      kind: 'mod-transfer:cancel';
      transferId: string;
      reason?: string;
    };

import type { IncomingInvite, P2PPacket } from '../types/vortex';
import { getApiBaseUrl, getWebSocketUrl, isDesktopRuntime } from '../utils/serverConfig';

export interface P2PDiagnosticEvent {
  id: string;
  timestamp: number;
  level: 'info' | 'success' | 'warn' | 'error';
  phase: 'connect' | 'open' | 'registered' | 'error' | 'close' | 'watchdog' | 'reconnect' | 'reset';
  message: string;
  detail?: string;
  code?: number;
}

export interface P2PSocketSnapshot {
  wsUrl: string;
  apiUrl: string;
  readyState: 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED' | 'NONE';
  reconnectAttempt: number;
  lastHandshakeLatencyMs: number | null;
  lastCloseCode: number | null;
  lastCloseReason: string | null;
  lastErrorSummary: string | null;
  connectedSince: number | null;
  isDesktop: boolean;
  configuredServerUrl: string;
}

export interface ConnectionDiagnosticReport {
  ranAt: number;
  targetApiUrl: string;
  targetWsUrl: string;
  relayHttp: {
    ok: boolean;
    status: number | null;
    latencyMs: number | null;
    detail: string;
  };
  wsHandshake: {
    ok: boolean;
    openLatencyMs: number | null;
    handshakeLatencyMs: number | null;
    closeCode: number | null;
    detail: string;
  };
  webrtcStun: {
    ok: boolean;
    latencyMs: number | null;
    candidateTypes: string[];
    detail: string;
  };
  diagnosis: string;
}

export function explainWsCloseCode(code: number, reason?: string): string {
  const suffix = reason ? ` (${reason})` : '';
  switch (code) {
    case 1000:
      return `Fermeture normale (1000)${suffix}.`;
    case 1001:
      return `Serveur ou client en cours de fermeture/redémarrage (1001)${suffix}.`;
    case 1002:
      return `Erreur de protocole WebSocket (1002)${suffix}.`;
    case 1005:
      return `Connexion fermée sans code de statut (1005)${suffix}.`;
    case 1006:
      return `Fermeture anormale (1006) — impossible d’établir ou de maintenir la liaison WSS (pare-feu/antivirus, proxy, erreur TLS/SSL, mauvaise URL ou serveur Wispbyte hors ligne/bloqué).`;
    case 1008:
      return `Connexion refusée par la politique du serveur (1008)${suffix}.`;
    case 1011:
      return `Erreur interne côté serveur relais (1011)${suffix}.`;
    case 1015:
      return `Échec du handshake TLS/SSL (1015) — certificat rejeté ou intercepté sur ce PC.`;
    case 4000:
      return `Session remplacée (4000) — un autre onglet ou une autre fenêtre utilise déjà exactement ce Peer ID.`;
    default:
      return `Socket fermé avec le code ${code}${suffix}.`;
  }
}

export interface P2PClientCallbacks {
  onServerConnectionChange: (connected: boolean) => void;
  onOnlineFriendsList: (friends: Array<{ peerId: string; displayName: string }>) => void;
  onFriendPresence: (peerId: string, online: boolean, displayName?: string) => void;
  onFriendTransportChange: (peerId: string, transport: 'webrtc' | 'relay' | 'offline') => void;
  onInviteReceived: (invite: IncomingInvite) => void;
  onInviteAck: (targetPeerId: string, status: 'delivered' | 'queued' | 'invalid') => void;
  onFriendAccepted: (peerId: string, displayName: string, online: boolean) => void;
  onFriendDeclined: (peerId: string) => void;
  onPacketReceived: (fromPeerId: string, packet: P2PPacket, transport: 'webrtc' | 'relay') => void;
  onDeliveryFailed: (targetPeerId: string, reason: string) => void;
  onDiagnosticUpdate?: (snapshot: P2PSocketSnapshot, logs: P2PDiagnosticEvent[]) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

interface PeerRtcState {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  makingOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  openWaiters: Array<(opened: boolean) => void>;
}

export class VortexP2PClient {
  private ws: WebSocket | null = null;
  private peerId: string;
  private displayName: string;
  private acceptedFriends: string[] = [];
  private callbacks: P2PClientCallbacks;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private connectWatchdog: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private destroyed = false;
  private rtcPeers = new Map<string, PeerRtcState>();
  private diagnosticLogs: P2PDiagnosticEvent[] = [];
  private connectStartedAt = 0;
  private registerSentAt = 0;
  private lastHandshakeLatencyMs: number | null = null;
  private lastCloseCode: number | null = null;
  private lastCloseReason: string | null = null;
  private lastErrorSummary: string | null = null;
  private connectedSince: number | null = null;

  constructor(
    peerId: string,
    displayName: string,
    acceptedFriends: string[],
    callbacks: P2PClientCallbacks,
  ) {
    this.peerId = peerId;
    this.displayName = displayName;
    this.acceptedFriends = acceptedFriends;
    this.callbacks = callbacks;
  }

  public getDiagnosticSnapshot(): P2PSocketSnapshot {
    const stateMap: Record<number, P2PSocketSnapshot['readyState']> = {
      [WebSocket.CONNECTING]: 'CONNECTING',
      [WebSocket.OPEN]: 'OPEN',
      [WebSocket.CLOSING]: 'CLOSING',
      [WebSocket.CLOSED]: 'CLOSED',
    };
    const configured =
      (typeof window !== 'undefined' && window.__VORTEXLINK_CONFIG__?.serverUrl) ||
      (import.meta.env.VITE_SIGNALING_URL as string | undefined) ||
      '(auto)';
    return {
      wsUrl: getWebSocketUrl(),
      apiUrl: getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : ''),
      readyState: this.ws ? stateMap[this.ws.readyState] || 'CLOSED' : 'NONE',
      reconnectAttempt: this.reconnectAttempt,
      lastHandshakeLatencyMs: this.lastHandshakeLatencyMs,
      lastCloseCode: this.lastCloseCode,
      lastCloseReason: this.lastCloseReason,
      lastErrorSummary: this.lastErrorSummary,
      connectedSince: this.connectedSince,
      isDesktop: isDesktopRuntime(),
      configuredServerUrl: String(configured),
    };
  }

  public getDiagnosticLogs(): P2PDiagnosticEvent[] {
    return [...this.diagnosticLogs];
  }

  private pushDiagnostic(
    level: P2PDiagnosticEvent['level'],
    phase: P2PDiagnosticEvent['phase'],
    message: string,
    detail?: string,
    code?: number,
  ): void {
    const entry: P2PDiagnosticEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      level,
      phase,
      message,
      detail,
      code,
    };
    this.diagnosticLogs = [...this.diagnosticLogs.slice(-39), entry];
    this.callbacks.onDiagnosticUpdate?.(this.getDiagnosticSnapshot(), this.getDiagnosticLogs());
  }

  public forceReset(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    for (const peerId of Array.from(this.rtcPeers.keys())) {
      this.closeRtcPeer(peerId);
    }
    this.cleanupWs();
    this.reconnectAttempt = 0;
    this.connectedSince = null;
    this.callbacks.onServerConnectionChange(false);
    this.pushDiagnostic(
      'warn',
      'reset',
      'Réinitialisation manuelle du socket P2P demandée par l’utilisateur.',
      'Fermeture des canaux WebSocket/WebRTC et remise à zéro du compteur de reconnexion.',
    );
    this.connect();
  }

  public connect(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    this.cleanupWs();

    const wsUrl = getWebSocketUrl();
    this.connectStartedAt = performance.now();
    this.pushDiagnostic(
      'info',
      'connect',
      `Tentative de connexion WebSocket (#${this.reconnectAttempt + 1})`,
      `Cible : ${wsUrl}`,
    );

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      // Guard against sockets stuck indefinitely in CONNECTING state
      this.connectWatchdog = setTimeout(() => {
        if (this.ws === ws && ws.readyState === WebSocket.CONNECTING) {
          this.lastErrorSummary = `Délai d’attente dépassé (10s) lors de la connexion à ${wsUrl}.`;
          this.pushDiagnostic(
            'error',
            'watchdog',
            'Timeout de connexion WebSocket après 10s (bloqué en CONNECTING).',
            `Le serveur ${wsUrl} n’a pas complété le handshake TLS/WebSocket à temps.`,
          );
          try {
            ws.close();
          } catch {
            // Ignore
          }
        }
      }, 10000);

      ws.onopen = () => {
        if (this.connectWatchdog) {
          clearTimeout(this.connectWatchdog);
          this.connectWatchdog = null;
        }
        const openMs = Math.round(performance.now() - this.connectStartedAt);
        this.reconnectAttempt = 0;
        this.connectedSince = Date.now();
        this.lastErrorSummary = null;
        this.callbacks.onServerConnectionChange(true);
        this.registerSentAt = performance.now();
        this.pushDiagnostic(
          'success',
          'open',
          `Socket WebSocket ouvert en ${openMs} ms — envoi du handshake P2P.`,
          `Peer ID : ${this.peerId}`,
        );
        this.sendWs({
          type: 'register',
          peerId: this.peerId,
          displayName: this.displayName,
          acceptedFriends: this.acceptedFriends,
        });
        // Keep Cloudflare/Wispbyte WebSocket tunnel alive (100s idle proxy limit)
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
          this.sendWs({ type: 'ping', ts: Date.now() });
        }, 25000);
      };

      ws.onmessage = (event) => {
        this.handleWsMessage(String(event.data));
      };

      ws.onclose = (event) => {
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (this.connectWatchdog) {
          clearTimeout(this.connectWatchdog);
          this.connectWatchdog = null;
        }
        const elapsedMs = Math.round(performance.now() - this.connectStartedAt);
        this.connectedSince = null;
        this.lastCloseCode = event.code;
        this.lastCloseReason = event.reason || null;
        const explanation = explainWsCloseCode(event.code, event.reason);
        this.lastErrorSummary = explanation;
        this.callbacks.onServerConnectionChange(false);
        this.pushDiagnostic(
          event.code === 1000 ? 'info' : 'error',
          'close',
          `Connexion fermée après ${elapsedMs} ms (code ${event.code}, clean=${event.wasClean}).`,
          `${explanation} | Cible : ${wsUrl}`,
          event.code,
        );
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        const elapsedMs = Math.round(performance.now() - this.connectStartedAt);
        this.pushDiagnostic(
          'error',
          'error',
          `Erreur réseau WebSocket détectée (${elapsedMs} ms).`,
          `Impossible de joindre ${wsUrl} — vérifiez le pare-feu Windows, le certificat SSL ou l’état du serveur Wispbyte.`,
        );
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.lastErrorSummary = `Exception lors de l’ouverture WebSocket : ${errMsg}`;
      this.callbacks.onServerConnectionChange(false);
      this.pushDiagnostic(
        'error',
        'error',
        `Exception à la création du WebSocket : ${errMsg}`,
        `URL rejetée : ${wsUrl}`,
      );
      this.scheduleReconnect();
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    for (const peerId of Array.from(this.rtcPeers.keys())) {
      this.closeRtcPeer(peerId);
    }
    this.cleanupWs();
  }

  public updateIdentity(peerId: string, displayName: string, acceptedFriends: string[]): void {
    const idChanged = this.peerId !== peerId;
    this.peerId = peerId;
    this.displayName = displayName;
    this.acceptedFriends = acceptedFriends;

    if (idChanged) {
      for (const id of Array.from(this.rtcPeers.keys())) {
        this.closeRtcPeer(id);
      }
      this.connect();
      return;
    }

    this.sendWs({
      type: 'profile:update',
      displayName: this.displayName,
    });
    this.sendWs({
      type: 'friends:sync',
      acceptedFriends: this.acceptedFriends,
    });
  }

  public syncAcceptedFriends(acceptedFriends: string[]): void {
    this.acceptedFriends = acceptedFriends;
    this.sendWs({
      type: 'friends:sync',
      acceptedFriends,
    });
  }

  public sendFriendInvite(targetPeerId: string): void {
    if (!this.acceptedFriends.includes(targetPeerId)) {
      this.acceptedFriends = [...this.acceptedFriends, targetPeerId];
    }
    this.sendWs({
      type: 'friend:invite',
      targetPeerId,
    });
  }

  public acceptFriendInvite(targetPeerId: string): void {
    if (!this.acceptedFriends.includes(targetPeerId)) {
      this.acceptedFriends = [...this.acceptedFriends, targetPeerId];
    }
    this.sendWs({
      type: 'friend:accept',
      targetPeerId,
    });
  }

  public declineFriendInvite(targetPeerId: string): void {
    this.sendWs({
      type: 'friend:decline',
      targetPeerId,
    });
  }

  public removeFriend(targetPeerId: string): void {
    this.acceptedFriends = this.acceptedFriends.filter((id) => id !== targetPeerId);
    this.closeRtcPeer(targetPeerId);
    this.sendWs({
      type: 'friend:remove',
      targetPeerId,
    });
  }

  /**
   * Returns true when a direct PC-to-PC WebRTC DataChannel is currently open with this friend.
   */
  public isDirectP2POpen(targetPeerId: string): boolean {
    const rtc = this.rtcPeers.get(targetPeerId);
    return Boolean(rtc?.dc && rtc.dc.readyState === 'open');
  }

  /**
   * Actively establishes or waits for a direct WebRTC DataChannel with a friend.
   * Used before streaming mod archive chunks so heavy files NEVER transit through the signaling server.
   */
  public async ensureDirectP2P(targetPeerId: string, timeoutMs = 9000): Promise<boolean> {
    if (typeof RTCPeerConnection === 'undefined') return false;
    if (this.isDirectP2POpen(targetPeerId)) return true;

    const existing = this.rtcPeers.get(targetPeerId);
    if (
      existing &&
      (existing.pc.connectionState === 'failed' ||
        existing.pc.connectionState === 'closed' ||
        existing.pc.iceConnectionState === 'failed')
    ) {
      this.closeRtcPeer(targetPeerId);
    }

    if (!this.rtcPeers.has(targetPeerId)) {
      if (this.peerId.localeCompare(targetPeerId) > 0) {
        this.initiateWebRTCOffer(targetPeerId);
      } else {
        // Ask the higher Peer ID to initiate an offer cleanly (avoids glare)
        this.createRtcPeer(targetPeerId);
        this.sendWs({
          type: 'p2p:signal',
          targetPeerId,
          signalType: 'request-offer',
          payload: null,
        });
      }
    }

    const state = this.rtcPeers.get(targetPeerId);
    if (!state) return false;
    if (state.dc && state.dc.readyState === 'open') return true;

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const idx = state.openWaiters.indexOf(done);
        if (idx >= 0) state.openWaiters.splice(idx, 1);
        resolve(ok);
      };
      const timer = setTimeout(() => done(this.isDirectP2POpen(targetPeerId)), timeoutMs);
      state.openWaiters.push(done);
    });
  }

  /**
   * Sends a heavy packet STRICTLY over the direct WebRTC DataChannel (never relayed through the server).
   */
  public sendDirectOnlyPacket(targetPeerId: string, packet: P2PPacket): boolean {
    const rtc = this.rtcPeers.get(targetPeerId);
    if (rtc?.dc && rtc.dc.readyState === 'open') {
      try {
        rtc.dc.send(JSON.stringify(packet));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Sends a P2P packet to an accepted friend.
   * Uses the direct WebRTC DataChannel when open; lightweight signaling/chat may fall back
   * to the private relay, while heavy mod file chunks are STRICTLY direct WebRTC only.
   */
  public sendPacket(targetPeerId: string, packet: P2PPacket): 'webrtc' | 'relay' | 'blocked' {
    const rtc = this.rtcPeers.get(targetPeerId);
    if (rtc?.dc && rtc.dc.readyState === 'open') {
      try {
        rtc.dc.send(JSON.stringify(packet));
        return 'webrtc';
      } catch {
        // Fall through below
      }
    }

    // Never push binary/base64 mod archive chunks over the signaling server relay
    if (packet.kind === 'mod-transfer:chunk') {
      return 'blocked';
    }

    this.sendWs({
      type: 'p2p:relay',
      targetPeerId,
      packet,
    });
    return 'relay';
  }

  /**
   * Yields briefly when the WebRTC DataChannel send buffer is full
   * so large chunked mod transfers stream smoothly without overflowing buffers.
   */
  public async waitForChannelReady(targetPeerId: string): Promise<void> {
    const rtc = this.rtcPeers.get(targetPeerId);
    if (rtc?.dc && rtc.dc.readyState === 'open') {
      const dc = rtc.dc;
      if (dc.bufferedAmount <= 512 * 1024) return;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          dc.removeEventListener('bufferedamountlow', finish);
          resolve();
        };
        const timer = setTimeout(finish, 400);
        try {
          dc.bufferedAmountLowThreshold = 256 * 1024;
          dc.addEventListener('bufferedamountlow', finish, { once: true });
        } catch {
          // Fallback to timer
        }
      });
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = Math.min(1000 * Math.pow(1.6, this.reconnectAttempt), 10000);
    this.reconnectAttempt += 1;
    this.pushDiagnostic(
      'warn',
      'reconnect',
      `Nouvelle tentative programmée dans ${(delay / 1000).toFixed(1)} s (essai #${this.reconnectAttempt}).`,
    );
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private cleanupWs(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }

  private sendWs(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private handleWsMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'registered': {
        const handshakeMs =
          this.registerSentAt > 0
            ? Math.max(1, Math.round(performance.now() - this.registerSentAt))
            : null;
        this.lastHandshakeLatencyMs = handshakeMs;
        const onlineFriends = Array.isArray(msg.onlineFriends)
          ? (msg.onlineFriends as Array<{ peerId: string; displayName: string }>)
          : [];
        this.pushDiagnostic(
          'success',
          'registered',
          `Handshake P2P confirmé${handshakeMs !== null ? ` en ${handshakeMs} ms` : ''}.`,
          `${onlineFriends.length} amie(s) actuellement en ligne.`,
        );
        this.callbacks.onOnlineFriendsList(onlineFriends);
        for (const f of onlineFriends) {
          this.maybeInitiateWebRTC(f.peerId);
        }
        break;
      }

      case 'friend:presence': {
        const peerId = String(msg.peerId || '');
        const online = Boolean(msg.online);
        const displayName = typeof msg.displayName === 'string' ? msg.displayName : undefined;
        this.callbacks.onFriendPresence(peerId, online, displayName);
        if (online) {
          this.maybeInitiateWebRTC(peerId);
        } else {
          this.closeRtcPeer(peerId);
          this.callbacks.onFriendTransportChange(peerId, 'offline');
        }
        break;
      }

      case 'friend:invite-received': {
        const invite = msg.invite as IncomingInvite;
        if (invite?.fromPeerId) {
          this.callbacks.onInviteReceived(invite);
        }
        break;
      }

      case 'friend:invite-ack': {
        const targetPeerId = String(msg.targetPeerId || '');
        const status = msg.status as 'delivered' | 'queued' | 'invalid';
        this.callbacks.onInviteAck(targetPeerId, status);
        break;
      }

      case 'friend:accepted': {
        const peerId = String(msg.peerId || '');
        const displayName = String(msg.displayName || 'Amie');
        const online = Boolean(msg.online);
        this.callbacks.onFriendAccepted(peerId, displayName, online);
        if (online) {
          this.maybeInitiateWebRTC(peerId);
        }
        break;
      }

      case 'friend:declined': {
        const peerId = String(msg.peerId || '');
        this.callbacks.onFriendDeclined(peerId);
        break;
      }

      case 'p2p:signal': {
        const fromPeerId = String(msg.fromPeerId || '');
        const signalType = String(msg.signalType || '');
        void this.handleRtcSignal(fromPeerId, signalType, msg.payload);
        break;
      }

      case 'p2p:relay': {
        const fromPeerId = String(msg.fromPeerId || '');
        const packet = msg.packet as P2PPacket;
        if (fromPeerId && packet?.kind) {
          this.callbacks.onPacketReceived(fromPeerId, packet, 'relay');
        }
        break;
      }

      case 'p2p:delivery-failed': {
        const targetPeerId = String(msg.targetPeerId || '');
        const reason = String(msg.reason || 'offline');
        this.callbacks.onDeliveryFailed(targetPeerId, reason);
        break;
      }
    }
  }

  private maybeInitiateWebRTC(friendPeerId: string): void {
    if (typeof RTCPeerConnection === 'undefined') return;
    if (this.rtcPeers.has(friendPeerId)) return;
    // Deterministic initiator to prevent glare: lexicographically higher Peer ID initiates
    if (this.peerId.localeCompare(friendPeerId) <= 0) return;
    this.initiateWebRTCOffer(friendPeerId);
  }

  private initiateWebRTCOffer(friendPeerId: string): void {
    if (typeof RTCPeerConnection === 'undefined') return;
    const existing = this.rtcPeers.get(friendPeerId);
    if (existing?.dc && existing.dc.readyState === 'open') return;
    if (existing) {
      this.closeRtcPeer(friendPeerId);
    }

    const state = this.createRtcPeer(friendPeerId);
    const dc = state.pc.createDataChannel('vortexlink-p2p', { ordered: true });
    state.dc = dc;
    this.wireDataChannel(friendPeerId, dc);

    void (async () => {
      try {
        state.makingOffer = true;
        const offer = await state.pc.createOffer();
        await state.pc.setLocalDescription(offer);
        this.sendWs({
          type: 'p2p:signal',
          targetPeerId: friendPeerId,
          signalType: 'offer',
          payload: state.pc.localDescription,
        });
      } catch {
        // Handshake failed; waiters will time out cleanly
      } finally {
        state.makingOffer = false;
      }
    })();
  }

  private createRtcPeer(friendPeerId: string): PeerRtcState {
    const existing = this.rtcPeers.get(friendPeerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const state: PeerRtcState = {
      pc,
      dc: null,
      makingOffer: false,
      pendingCandidates: [],
      openWaiters: [],
    };
    this.rtcPeers.set(friendPeerId, state);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendWs({
          type: 'p2p:signal',
          targetPeerId: friendPeerId,
          signalType: 'ice',
          payload: event.candidate,
        });
      }
    };

    pc.ondatachannel = (event) => {
      state.dc = event.channel;
      this.wireDataChannel(friendPeerId, event.channel);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closeRtcPeer(friendPeerId);
        this.callbacks.onFriendTransportChange(friendPeerId, 'relay');
      }
    };

    return state;
  }

  private resolvePeerOpenWaiters(state: PeerRtcState, opened: boolean): void {
    const waiters = state.openWaiters.splice(0, state.openWaiters.length);
    for (const fn of waiters) {
      try {
        fn(opened);
      } catch {
        // Ignore waiter errors
      }
    }
  }

  private wireDataChannel(friendPeerId: string, dc: RTCDataChannel): void {
    dc.onopen = () => {
      const state = this.rtcPeers.get(friendPeerId);
      if (state) this.resolvePeerOpenWaiters(state, true);
      this.callbacks.onFriendTransportChange(friendPeerId, 'webrtc');
    };

    dc.onclose = () => {
      const state = this.rtcPeers.get(friendPeerId);
      if (state) this.resolvePeerOpenWaiters(state, false);
      this.callbacks.onFriendTransportChange(friendPeerId, 'relay');
    };

    dc.onmessage = (event) => {
      try {
        const packet = JSON.parse(String(event.data)) as P2PPacket;
        if (packet?.kind) {
          this.callbacks.onPacketReceived(friendPeerId, packet, 'webrtc');
        }
      } catch {
        // Ignore malformed packets
      }
    };
  }

  private async flushPendingCandidates(state: PeerRtcState): Promise<void> {
    if (!state.pc.remoteDescription || state.pendingCandidates.length === 0) return;
    const queued = state.pendingCandidates.splice(0, state.pendingCandidates.length);
    for (const candidate of queued) {
      try {
        await state.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE candidates
      }
    }
  }

  private async handleRtcSignal(
    fromPeerId: string,
    signalType: string,
    payload: unknown,
  ): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      if (signalType === 'request-offer') {
        if (!this.isDirectP2POpen(fromPeerId)) {
          this.initiateWebRTCOffer(fromPeerId);
        }
        return;
      }

      const state = this.createRtcPeer(fromPeerId);
      if (signalType === 'offer') {
        const polite = this.peerId.localeCompare(fromPeerId) < 0;
        const offerCollision = state.makingOffer || state.pc.signalingState !== 'stable';
        if (offerCollision && !polite) {
          return;
        }
        await state.pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
        await this.flushPendingCandidates(state);
        const answer = await state.pc.createAnswer();
        await state.pc.setLocalDescription(answer);
        this.sendWs({
          type: 'p2p:signal',
          targetPeerId: fromPeerId,
          signalType: 'answer',
          payload: state.pc.localDescription,
        });
      } else if (signalType === 'answer') {
        if (state.pc.signalingState === 'have-local-offer') {
          await state.pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
          await this.flushPendingCandidates(state);
        }
      } else if (signalType === 'ice' && payload) {
        const candidateInit = payload as RTCIceCandidateInit;
        if (state.pc.remoteDescription) {
          await state.pc.addIceCandidate(new RTCIceCandidate(candidateInit));
        } else {
          state.pendingCandidates.push(candidateInit);
        }
      }
    } catch {
      // Ignore transient signaling errors
    }
  }

  private closeRtcPeer(friendPeerId: string): void {
    const state = this.rtcPeers.get(friendPeerId);
    if (!state) return;
    this.resolvePeerOpenWaiters(state, false);
    try {
      state.dc?.close();
      state.pc.close();
    } catch {
      // Ignore cleanup errors
    }
    this.rtcPeers.delete(friendPeerId);
  }
}

export function generatePeerId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `VTX-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

export async function runConnectionDiagnostic(): Promise<ConnectionDiagnosticReport> {
  const targetApiUrl =
    getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : '');
  const targetWsUrl = getWebSocketUrl();

  // 1. Test HTTP relay reachability (/api/health)
  const relayHttp: ConnectionDiagnosticReport['relayHttp'] = {
    ok: false,
    status: null,
    latencyMs: null,
    detail: '',
  };

  const healthUrl = `${targetApiUrl.replace(/\/+$/, '')}/api/health`;
  const httpStart = performance.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    relayHttp.latencyMs = Math.max(1, Math.round(performance.now() - httpStart));
    relayHttp.status = res.status;
    if (res.ok) {
      const text = await res.text().catch(() => '');
      relayHttp.ok = true;
      relayHttp.detail = `HTTP ${res.status} OK (${relayHttp.latencyMs} ms)${text ? ` · ${text.slice(0, 80)}` : ''}`;
    } else {
      relayHttp.detail = `Réponse HTTP ${res.status} (${res.statusText || 'Erreur'}) depuis ${healthUrl}.`;
    }
  } catch (err) {
    relayHttp.latencyMs = Math.round(performance.now() - httpStart);
    const msg = err instanceof Error ? err.message : String(err);
    relayHttp.detail =
      err instanceof DOMException && err.name === 'AbortError'
        ? `Timeout après 7s en contactant ${healthUrl} (serveur éteint, port bloqué ou pare-feu).`
        : `Échec HTTP vers ${healthUrl} : ${msg}`;
  }

  // 2. Test isolated WebSocket + P2P register/registered handshake latency
  const wsHandshake = await new Promise<ConnectionDiagnosticReport['wsHandshake']>((resolve) => {
    const start = performance.now();
    let openAt = 0;
    let settled = false;
    let probeWs: WebSocket | null = null;

    const finish = (result: ConnectionDiagnosticReport['wsHandshake']) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (probeWs) {
        try {
          probeWs.onopen = null;
          probeWs.onmessage = null;
          probeWs.onclose = null;
          probeWs.onerror = null;
          probeWs.close(1000, 'diagnostic-done');
        } catch {
          // Ignore
        }
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        openLatencyMs: openAt ? Math.round(openAt - start) : null,
        handshakeLatencyMs: null,
        closeCode: null,
        detail: openAt
          ? `Socket ouvert (${Math.round(openAt - start)} ms) mais aucune réponse 'registered' reçue en 8s — le serveur ne répond pas au protocole VortexLink.`
          : `Timeout après 8s sur ${targetWsUrl} — connexion WebSocket bloquée ou serveur injoignable.`,
      });
    }, 8000);

    try {
      probeWs = new WebSocket(targetWsUrl);
      const probePeerId = `VTX-DIAG-${Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 4).padEnd(4, 'X')}-${Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 4).padEnd(4, 'X')}`;

      probeWs.onopen = () => {
        openAt = performance.now();
        probeWs?.send(
          JSON.stringify({
            type: 'register',
            peerId: probePeerId,
            displayName: 'DiagnosticProbe',
            acceptedFriends: [],
          }),
        );
      };

      probeWs.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as { type?: string };
          if (parsed.type === 'registered') {
            const totalMs = Math.max(1, Math.round(performance.now() - start));
            const openMs = Math.max(1, Math.round(openAt - start));
            finish({
              ok: true,
              openLatencyMs: openMs,
              handshakeLatencyMs: totalMs,
              closeCode: 1000,
              detail: `WebSocket ouvert en ${openMs} ms · Handshake 'registered' validé en ${totalMs} ms.`,
            });
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      probeWs.onclose = (ev) => {
        finish({
          ok: false,
          openLatencyMs: openAt ? Math.round(openAt - start) : null,
          handshakeLatencyMs: null,
          closeCode: ev.code,
          detail: explainWsCloseCode(ev.code, ev.reason),
        });
      };

      probeWs.onerror = () => {
        // Let onclose provide the exact close code; timer covers silent hangs
      };
    } catch (err) {
      finish({
        ok: false,
        openLatencyMs: null,
        handshakeLatencyMs: null,
        closeCode: null,
        detail: `Impossible de créer le WebSocket (${targetWsUrl}) : ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  // 3. Test WebRTC STUN ICE candidate gathering
  const webrtcStun = await new Promise<ConnectionDiagnosticReport['webrtcStun']>((resolve) => {
    if (typeof RTCPeerConnection === 'undefined') {
      resolve({
        ok: false,
        latencyMs: null,
        candidateTypes: [],
        detail: 'RTCPeerConnection indisponible dans cet environnement (relais privé utilisé).',
      });
      return;
    }

    const start = performance.now();
    const types = new Set<string>();
    let firstSrflxMs: number | null = null;
    let settled = false;
    const pc = new RTCPeerConnection(RTC_CONFIG);

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        pc.close();
      } catch {
        // Ignore
      }
      const list = Array.from(types);
      const hasSrflx = types.has('srflx');
      const totalMs = firstSrflxMs ?? Math.max(1, Math.round(performance.now() - start));
      resolve({
        ok: hasSrflx || list.length > 0,
        latencyMs: list.length > 0 ? totalMs : null,
        candidateTypes: list,
        detail: hasSrflx
          ? `STUN accessible (${totalMs} ms) — candidats ICE : ${list.join(', ')}. P2P WebRTC direct possible.`
          : list.length > 0
            ? `Candidats locaux uniquement (${list.join(', ')}) — NAT strict ou UDP STUN bloqué, le relais privé prendra le relais.`
            : 'Aucun candidat ICE collecté (UDP/WebRTC bloqué sur ce réseau).',
      });
    };

    const timer = setTimeout(finish, 4000);

    pc.onicecandidate = (ev) => {
      if (ev.candidate?.candidate) {
        const match = ev.candidate.candidate.match(/\btyp\s+([a-z]+)/i);
        if (match) {
          const typ = match[1].toLowerCase();
          types.add(typ);
          if (typ === 'srflx' && firstSrflxMs === null) {
            firstSrflxMs = Math.max(1, Math.round(performance.now() - start));
            finish();
          }
        }
      } else {
        finish();
      }
    };

    try {
      pc.createDataChannel('diag');
      void pc
        .createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .catch(() => finish());
    } catch {
      finish();
    }
  });

  // Synthesize root-cause diagnosis
  let diagnosis: string;
  if (relayHttp.ok && wsHandshake.ok) {
    diagnosis = `Serveur relais et handshake P2P pleinement opérationnels (${wsHandshake.handshakeLatencyMs} ms). Si le voyant restait bloqué sur « Reconnexion », cliquez sur « Réinitialiser le socket P2P » pour relancer la session principale.`;
  } else if (!relayHttp.ok && !wsHandshake.ok) {
    diagnosis = `Le serveur relais (${targetApiUrl}) est totalement injoignable depuis cet appareil : ${relayHttp.detail}. Vérifiez votre connexion, le pare-feu/antivirus Windows, ou que le serveur Wispbyte est bien démarré.`;
  } else if (relayHttp.ok && !wsHandshake.ok) {
    diagnosis = `Le serveur HTTP répond (${relayHttp.status}), mais la mise à niveau WebSocket (${targetWsUrl}) échoue : ${wsHandshake.detail}. Un proxy, antivirus HTTPS/SSL ou bloqueur réseau interrompt le flux WebSocket.`;
  } else {
    diagnosis = `Le WebSocket P2P fonctionne (${wsHandshake.handshakeLatencyMs} ms) mais le contrôle HTTP /api/health a échoué (${relayHttp.detail}).`;
  }

  return {
    ranAt: Date.now(),
    targetApiUrl,
    targetWsUrl,
    relayHttp,
    wsHandshake,
    webrtcStun,
    diagnosis,
  };
}

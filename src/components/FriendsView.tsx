import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  GitCompareArrows,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Server,
  Trash2,
  UserPlus,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { usePreferences } from '../context/PreferencesContext';
import {
  runConnectionDiagnostic,
  type ConnectionDiagnosticReport,
  type P2PDiagnosticEvent,
  type P2PSocketSnapshot,
} from '../services/p2pClient';
import type { FriendPeer, IncomingInvite } from '../types/vortex';
import { isVortexExtensionRuntime } from '../utils/serverConfig';

interface FriendsViewProps {
  selfPeerId: string;
  onRegeneratePeerId: () => void;
  friends: FriendPeer[];
  incomingInvites: IncomingInvite[];
  onAddFriendByPeerId: (peerId: string, nickname: string) => { ok: boolean; message: string };
  onAcceptInvite: (invite: IncomingInvite) => void;
  onDeclineInvite: (invite: IncomingInvite) => void;
  onRemoveFriend: (peerId: string) => void;
  onOpenChatWith: (peerId: string) => void;
  onCompareWith: (peerId: string) => void;
  serverConnected: boolean;
  diagnosticSnapshot: P2PSocketSnapshot | null;
  diagnosticLogs: P2PDiagnosticEvent[];
  onResetP2PSocket: () => void;
}

export function FriendsView({
  selfPeerId,
  onRegeneratePeerId,
  friends,
  incomingInvites,
  onAddFriendByPeerId,
  onAcceptInvite,
  onDeclineInvite,
  onRemoveFriend,
  onOpenChatWith,
  onCompareWith,
  serverConnected,
  diagnosticSnapshot,
  diagnosticLogs,
  onResetP2PSocket,
}: FriendsViewProps) {
  const { prefs, t } = usePreferences();
  const isEn = prefs.language === 'en';

  const [peerIdInput, setPeerIdInput] = useState('');
  const [nicknameInput, setNicknameInput] = useState('');
  const [formFeedback, setFormFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedSelf, setCopiedSelf] = useState(false);
  const [runningDiag, setRunningDiag] = useState(false);
  const [diagReport, setDiagReport] = useState<ConnectionDiagnosticReport | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const handleRunDiagnostic = async () => {
    setRunningDiag(true);
    try {
      const report = await runConnectionDiagnostic();
      setDiagReport(report);
    } finally {
      setRunningDiag(false);
    }
  };

  const handleCopyDiagnosticReport = async () => {
    const lines = [
      `=== VortexLink P2P Diagnostic (${new Date().toISOString()}) ===`,
      `Runtime: ${isVortexExtensionRuntime() ? 'Vortex Extension' : diagnosticSnapshot?.isDesktop ? 'Desktop App' : 'Web Browser'}`,
      `Configured server: ${diagnosticSnapshot?.configuredServerUrl || '(default)'}`,
      `Resolved API URL: ${diagReport?.targetApiUrl || diagnosticSnapshot?.apiUrl || '(empty)'}`,
      `Resolved WebSocket URL: ${diagReport?.targetWsUrl || diagnosticSnapshot?.wsUrl || '(empty)'}`,
      `Active socket state: ${diagnosticSnapshot?.readyState || 'NONE'} (connected=${serverConnected}, attempts=${diagnosticSnapshot?.reconnectAttempt ?? 0})`,
      `Last close code: ${diagnosticSnapshot?.lastCloseCode ?? 'none'}${diagnosticSnapshot?.lastCloseReason ? ` (${diagnosticSnapshot.lastCloseReason})` : ''}`,
      `Last cause: ${diagnosticSnapshot?.lastErrorSummary || 'none'}`,
      diagReport
        ? [
            `--- Active Test Results ---`,
            `HTTP /api/health: ${diagReport.relayHttp.ok ? 'OK' : 'FAIL'} | ${diagReport.relayHttp.detail}`,
            `WebSocket + P2P Handshake: ${diagReport.wsHandshake.ok ? 'OK' : 'FAIL'} | ${diagReport.wsHandshake.detail}`,
            `WebRTC STUN/ICE: ${diagReport.webrtcStun.ok ? 'OK' : 'LIMITED'} | ${diagReport.webrtcStun.detail}`,
            `Diagnosis: ${diagReport.diagnosis}`,
          ].join('\n')
        : '--- No active test run ---',
      `--- Reconnection Log (${diagnosticLogs.length} events) ---`,
      ...diagnosticLogs.slice(-15).map((ev) => {
        const time = new Date(ev.timestamp).toLocaleTimeString(isEn ? 'en-US' : 'fr-FR', {
          hour12: false,
        });
        return `[${time}] [${ev.phase.toUpperCase()}] ${ev.message}${ev.detail ? ` :: ${ev.detail}` : ''}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopySelf = async () => {
    try {
      await navigator.clipboard.writeText(selfPeerId);
      setCopiedSelf(true);
      setTimeout(() => setCopiedSelf(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onAddFriendByPeerId(peerIdInput, nicknameInput);
    setFormFeedback(res);
    if (res.ok) {
      setPeerIdInput('');
      setNicknameInput('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Zero-discovery Privacy Banner + Own Peer ID */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <div className="flex items-center gap-2 text-amber-400 text-xs font-medium">
              <Lock className="w-3.5 h-3.5" />
              <span>
                {isEn ? 'Strictly private P2P connection' : 'Connexion P2P strictement privée'}
              </span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-100">
              {isEn
                ? 'Share your Peer ID only with people you trust'
                : 'Partagez votre Peer ID uniquement aux personnes choisies'}
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {isEn
                ? 'There is no public directory. Nobody can search for you or see if you are online until you mutually exchange and accept Peer IDs.'
                : 'Aucun annuaire public n’existe. Les autres utilisateurs ne peuvent ni vous rechercher ni voir si vous êtes en ligne tant que vous n’avez pas échangé et accepté vos Peer ID respectifs.'}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 min-w-[270px] space-y-2.5">
            <span className="block text-[11px] text-slate-500">
              {isEn ? 'Your personal Peer ID' : 'Votre Peer ID personnel'}
            </span>
            <p className="font-mono text-sm font-semibold text-slate-100 tracking-wider select-all">
              {selfPeerId}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopySelf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
              >
                {copiedSelf ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSelf
                  ? isEn
                    ? 'Copied'
                    : 'Copié'
                  : isEn
                    ? 'Copy my ID'
                    : 'Copier mon ID'}
              </button>
              <button
                type="button"
                onClick={onRegeneratePeerId}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
                title={isEn ? 'Generate a new P2P ID' : 'Générer un nouvel identifiant P2P'}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isEn ? 'Regenerate' : 'Régénérer'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Incoming Friend Invites */}
      {incomingInvites.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-200">
            {isEn
              ? `Incoming connection requests (${incomingInvites.length})`
              : `Demandes de connexion reçues (${incomingInvites.length})`}
          </h3>
          <div className="space-y-2">
            {incomingInvites.map((invite) => (
              <div
                key={invite.id}
                className="bg-[#161F30] border border-amber-500/35 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-100">
                    {isEn
                      ? `${invite.fromDisplayName} wants to connect via P2P`
                      : `${invite.fromDisplayName} souhaite se connecter en P2P`}
                  </p>
                  <p className="font-mono text-xs text-slate-400 mt-0.5">{invite.fromPeerId}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDeclineInvite(invite)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                    {t('decline')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAcceptInvite(invite)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                  >
                    <Check className="w-4 h-4" />
                    {t('accept')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Add Friend by exact Peer ID */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <h3 className="font-display text-sm font-bold text-slate-100">
          {isEn ? 'Add a friend with their Peer ID' : 'Ajouter une amie avec son Peer ID'}
        </h3>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-xs text-slate-400 mb-1.5">
              {isEn
                ? 'Exact Peer ID (shared privately) *'
                : 'Peer ID exact (donné IRL / message) *'}
            </label>
            <input
              type="text"
              value={peerIdInput}
              onChange={(e) => setPeerIdInput(e.target.value.toUpperCase())}
              placeholder="VTX-XXXX-XXXX-XXXX"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs text-slate-400 mb-1.5">
              {isEn ? 'Local nickname (optional)' : 'Surnom local (optionnel)'}
            </label>
            <input
              type="text"
              value={nicknameInput}
              onChange={(e) => setNicknameInput(e.target.value)}
              placeholder={isEn ? 'e.g. Alex' : 'ex: Camille'}
              maxLength={32}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>
          <div className="md:col-span-3">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              {isEn ? 'Send invite' : 'Envoyer l’invitation'}
            </button>
          </div>
        </form>

        {formFeedback && (
          <p className={`text-xs ${formFeedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
            {formFeedback.message}
          </p>
        )}
      </section>

      {/* Friends List */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#0E1420] border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-200">
            {isEn ? `Authorized contacts (${friends.length})` : `Contacts autorisés (${friends.length})`}
          </h3>
          <span className="text-[11px] text-slate-500">
            {isEn
              ? 'Test tip: open a second tab to test direct P2P connection'
              : 'Astuce test : ouvrez un second onglet pour tester la connexion P2P directe'}
          </span>
        </div>

        {friends.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            {isEn
              ? "No contacts yet. Enter your friend's Peer ID above to establish a private P2P link."
              : 'Aucun contact pour l’instant. Entrez le Peer ID de votre amie ci-dessus pour établir une liaison P2P privée.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {friends.map((friend) => (
              <div
                key={friend.peerId}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        friend.status === 'accepted' && friend.online
                          ? 'bg-emerald-500'
                          : friend.status === 'pending-outgoing'
                            ? 'bg-amber-500'
                            : 'bg-slate-600'
                      }`}
                    />
                    <span className="text-sm font-semibold text-slate-100 truncate">
                      {friend.nickname}
                    </span>
                    {friend.remoteDisplayName && friend.remoteDisplayName !== friend.nickname && (
                      <span className="text-xs text-slate-500 truncate">
                        ({friend.remoteDisplayName})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-slate-500">{friend.peerId}</span>
                    <span className="text-slate-700">·</span>
                    <span>
                      {friend.status === 'pending-outgoing'
                        ? isEn
                          ? 'Waiting for acceptance'
                          : 'En attente d’acceptation'
                        : friend.online
                          ? friend.transport === 'webrtc'
                            ? isEn
                              ? 'Online · Direct WebRTC P2P'
                              : 'En ligne · WebRTC P2P direct'
                            : isEn
                              ? 'Online · Private channel'
                              : 'En ligne · Canal privé'
                          : isEn
                            ? 'Offline'
                            : 'Hors ligne'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {friend.status === 'accepted' && (
                    <>
                      <button
                        type="button"
                        disabled={!friend.online}
                        onClick={() => onCompareWith(friend.peerId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-300 transition-colors disabled:opacity-40 whitespace-nowrap"
                      >
                        <GitCompareArrows className="w-3.5 h-3.5" />
                        {isEn ? 'Compare' : 'Comparer'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChatWith(friend.peerId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        {t('chat')}
                        {friend.unreadCount > 0 && (
                          <span className="font-mono text-amber-400">({friend.unreadCount})</span>
                        )}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveFriend(friend.peerId)}
                    className="p-2 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    title={isEn ? 'Remove contact' : 'Supprimer ce contact'}
                    aria-label={isEn ? `Remove ${friend.nickname}` : `Supprimer ${friend.nickname}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Connection Diagnostic Tool */}
      <section className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0E1420] border-b border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-amber-400" />
              <h3 className="font-display text-sm font-bold text-slate-100">
                {isEn ? 'P2P Connection Diagnostic' : 'Diagnostic de connexion P2P'}
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              {isEn
                ? 'Verifies relay server reachability, measures P2P handshake latency, and displays exact reconnection reasons.'
                : 'Vérifie l’accessibilité du serveur relais, mesure la latence du handshake P2P et affiche la cause exacte des reconnexions.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRunDiagnostic()}
              disabled={runningDiag}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
            >
              <Activity className={`w-3.5 h-3.5 ${runningDiag ? 'animate-spin' : ''}`} />
              {runningDiag
                ? isEn
                  ? 'Testing...'
                  : 'Test en cours...'
                : isEn
                  ? 'Run diagnostic'
                  : 'Lancer le diagnostic'}
            </button>
            <button
              type="button"
              onClick={onResetP2PSocket}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161F30] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
              {isEn ? 'Reset P2P socket' : 'Réinitialiser le socket P2P'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopyDiagnosticReport()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0F17] hover:bg-[#161F30] border border-slate-800 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
            >
              {copiedReport ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              {copiedReport
                ? isEn
                  ? 'Report copied'
                  : 'Rapport copié'
                : isEn
                  ? 'Copy report'
                  : 'Copier le rapport'}
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Active Socket & Target Endpoint Summary */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{isEn ? 'Main socket' : 'Socket principal'}</span>
                <span
                  className={`font-mono font-semibold ${
                    serverConnected ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {diagnosticSnapshot?.readyState || 'NONE'}
                </span>
              </div>
              <p className="text-sm font-semibold text-slate-100 tabular-nums">
                {serverConnected
                  ? diagnosticSnapshot?.lastHandshakeLatencyMs !== null &&
                    diagnosticSnapshot?.lastHandshakeLatencyMs !== undefined
                    ? `${isEn ? 'Connected' : 'Connecté'} (${diagnosticSnapshot.lastHandshakeLatencyMs} ms)`
                    : isEn
                      ? 'Connected'
                      : 'Connecté'
                  : `${isEn ? 'Reconnecting' : 'Reconnexion'} (#${diagnosticSnapshot?.reconnectAttempt ?? 0})`}
              </p>
              <p
                className="font-mono text-[11px] text-slate-500 truncate"
                title={diagnosticSnapshot?.wsUrl}
              >
                {diagnosticSnapshot?.wsUrl || (isEn ? 'Unresolved URL' : 'URL non résolue')}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Server className="w-3 h-3" />
                  {isEn ? 'HTTP Relay' : 'Relais HTTP'}
                </span>
                {diagReport ? (
                  diagReport.relayHttp.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-red-400" />
                  )
                ) : null}
              </div>
              <p className="text-sm font-semibold text-slate-100 tabular-nums">
                {diagReport
                  ? diagReport.relayHttp.ok
                    ? `${diagReport.relayHttp.latencyMs} ms (HTTP ${diagReport.relayHttp.status})`
                    : diagReport.relayHttp.status
                      ? `HTTP ${diagReport.relayHttp.status} ${isEn ? 'Error' : 'Erreur'}`
                      : isEn
                        ? 'Unreachable'
                        : 'Injoignable'
                  : isEn
                    ? 'Not tested'
                    : 'Non testé'}
              </p>
              <p
                className="text-[11px] text-slate-500 truncate"
                title={diagReport?.relayHttp.detail}
              >
                {diagReport
                  ? diagReport.relayHttp.detail
                  : isEn
                    ? 'Click "Run diagnostic"'
                    : 'Cliquez sur « Lancer le diagnostic »'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Wifi className="w-3 h-3" />
                  {isEn ? 'P2P Handshake' : 'Handshake P2P'}
                </span>
                {diagReport ? (
                  diagReport.wsHandshake.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-red-400" />
                  )
                ) : null}
              </div>
              <p className="text-sm font-semibold text-slate-100 tabular-nums">
                {diagReport
                  ? diagReport.wsHandshake.ok
                    ? `${diagReport.wsHandshake.handshakeLatencyMs} ms`
                    : diagReport.wsHandshake.closeCode
                      ? `${isEn ? 'Failed' : 'Échec'} (code ${diagReport.wsHandshake.closeCode})`
                      : isEn
                        ? 'Failed / Timeout'
                        : 'Échec / Timeout'
                  : isEn
                    ? 'Not tested'
                    : 'Non testé'}
              </p>
              <p
                className="text-[11px] text-slate-500 truncate"
                title={diagReport?.wsHandshake.detail}
              >
                {diagReport
                  ? diagReport.wsHandshake.detail
                  : isEn
                    ? 'Tests /ws + register → registered'
                    : 'Teste /ws + register → registered'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800/90 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>WebRTC STUN/ICE</span>
                {diagReport ? (
                  diagReport.webrtcStun.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  )
                ) : null}
              </div>
              <p className="text-sm font-semibold text-slate-100 tabular-nums">
                {diagReport
                  ? diagReport.webrtcStun.latencyMs !== null
                    ? `${diagReport.webrtcStun.latencyMs} ms (${diagReport.webrtcStun.candidateTypes.join('/')})`
                    : isEn
                      ? 'Relay only'
                      : 'Relais uniquement'
                  : isEn
                    ? 'Not tested'
                    : 'Non testé'}
              </p>
              <p
                className="text-[11px] text-slate-500 truncate"
                title={diagReport?.webrtcStun.detail}
              >
                {diagReport
                  ? diagReport.webrtcStun.detail
                  : isEn
                    ? 'Checks direct NAT traversal'
                    : 'Vérifie la traversée NAT directe'}
              </p>
            </div>
          </div>

          {/* Root-cause Banner */}
          {(diagReport || (!serverConnected && diagnosticSnapshot?.lastErrorSummary)) && (
            <div
              className={`p-3.5 rounded-lg border text-xs leading-relaxed space-y-1.5 ${
                diagReport
                  ? diagReport.relayHttp.ok && diagReport.wsHandshake.ok
                    ? 'bg-emerald-950/25 border-emerald-500/30 text-emerald-200'
                    : 'bg-red-950/25 border-red-500/35 text-red-200'
                  : 'bg-amber-950/25 border-amber-500/35 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>
                  {diagReport
                    ? isEn
                      ? 'Diagnostic conclusion'
                      : 'Conclusion du diagnostic'
                    : isEn
                      ? `Detected reconnection cause${
                          diagnosticSnapshot?.lastCloseCode
                            ? ` (code ${diagnosticSnapshot.lastCloseCode})`
                            : ''
                        }`
                      : `Cause détectée de la boucle de reconnexion${
                          diagnosticSnapshot?.lastCloseCode
                            ? ` (code ${diagnosticSnapshot.lastCloseCode})`
                            : ''
                        }`}
                </span>
                <span className="font-mono text-[11px] opacity-80">
                  Config: {diagnosticSnapshot?.configuredServerUrl || '(auto)'} ·{' '}
                  {diagnosticSnapshot?.isDesktop ? 'Electron PC' : 'Web'}
                </span>
              </div>
              <p>{diagReport ? diagReport.diagnosis : diagnosticSnapshot?.lastErrorSummary}</p>
            </div>
          )}

          {/* Live Reconnection & Socket Lifecycle Log */}
          <div className="rounded-lg bg-[#0B0F17] border border-slate-800/90 overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-medium text-slate-300">
                {isEn
                  ? `Live P2P socket log (${diagnosticLogs.length})`
                  : `Journal du socket P2P en direct (${diagnosticLogs.length})`}
              </span>
              <span className="font-mono text-slate-500 truncate max-w-[360px]">
                {isEn ? 'Target:' : 'Cible :'} {diagnosticSnapshot?.wsUrl || '—'}
              </span>
            </div>

            {diagnosticLogs.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                {isEn
                  ? 'No connection events recorded yet.'
                  : 'Aucun événement de connexion enregistré pour le moment.'}
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/50 font-mono text-[11px]">
                {[...diagnosticLogs].reverse().map((ev) => {
                  const time = new Date(ev.timestamp).toLocaleTimeString(
                    isEn ? 'en-US' : 'fr-FR',
                    { hour12: false },
                  );
                  const tone =
                    ev.level === 'error'
                      ? 'text-red-400'
                      : ev.level === 'warn'
                        ? 'text-amber-400'
                        : ev.level === 'success'
                          ? 'text-emerald-400'
                          : 'text-slate-300';
                  return (
                    <div key={ev.id} className="px-3.5 py-2 space-y-0.5">
                      <div className="flex items-start gap-2.5">
                        <span className="text-slate-500 shrink-0 tabular-nums">{time}</span>
                        <span className={`uppercase shrink-0 font-semibold ${tone}`}>
                          [{ev.phase}]
                        </span>
                        <span className="text-slate-200 break-words">{ev.message}</span>
                      </div>
                      {ev.detail && (
                        <p className="pl-[76px] text-slate-400 break-all">{ev.detail}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Ban,
  Check,
  Copy,
  Flag,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Send,
  Shield,
  User,
  UserPlus,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useApiRtcConfigured, type ApiRtcCallPhase } from '../services/apirtcService';
import type { ActiveVideoMediaContext } from '../hooks/useGlobalChatAndCalls';
import { buildDmKey } from '../hooks/useGlobalChatAndCalls';
import type {
  ActiveCallSession,
  AuthUserSummary,
  GlobalChatMessage,
  GlobalChatRoom,
  GlobalLearnerPeer,
  NavView,
  RemoteVideoTile,
} from '../types';
import type {
  AgeGroup,
  PrivateCallPolicy,
  SafetyProfileSettings,
} from '../utils/globalChatSafety';

interface MediaVideoTileProps {
  stream: MediaStream | null;
  label: string;
  subLabel?: string;
  muted: boolean;
  mirrored?: boolean;
  cameraOff?: boolean;
  micMuted?: boolean;
}

function readStreamTrackFlags(
  stream: MediaStream | null,
  videoEl: HTMLVideoElement | null
): {
  hasLiveEnabledVideo: boolean;
  hasLiveUnmutedVideo: boolean;
  hasVideoDimensions: boolean;
} {
  const tracks = stream?.getVideoTracks?.() ?? [];
  const hasLiveEnabledVideo = tracks.some((t) => t.enabled && t.readyState === 'live');
  const hasLiveUnmutedVideo = tracks.some(
    (t) => t.enabled && t.readyState === 'live' && !t.muted
  );
  const hasVideoDimensions = Boolean(
    videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0
  );
  return { hasLiveEnabledVideo, hasLiveUnmutedVideo, hasVideoDimensions };
}

function MediaVideoTile({
  stream,
  label,
  subLabel,
  muted,
  mirrored = false,
  cameraOff = false,
  micMuted = false,
}: MediaVideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [trackState, setTrackState] = useState(() =>
    readStreamTrackFlags(stream, null)
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    el.muted = muted;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }

    const refreshState = () => {
      setTrackState(readStreamTrackFlags(stream, videoRef.current));
    };

    const tryPlay = () => {
      if (!stream || !videoRef.current) return;
      videoRef.current
        .play()
        .then(() => {
          setAutoplayBlocked(false);
        })
        .catch((err: unknown) => {
          const name = (err as { name?: string } | undefined)?.name || '';
          if (name === 'NotAllowedError') {
            setAutoplayBlocked(true);
          }
        });
    };

    refreshState();
    tryPlay();

    const boundTrackCleanups = new Map<MediaStreamTrack, () => void>();
    const bindTrack = (track: MediaStreamTrack) => {
      if (boundTrackCleanups.has(track)) return;
      const onTrackUpdate = () => {
        refreshState();
        if (track.kind === 'video' && !track.muted && track.enabled) {
          tryPlay();
        }
      };
      track.addEventListener('mute', onTrackUpdate);
      track.addEventListener('unmute', onTrackUpdate);
      track.addEventListener('ended', onTrackUpdate);
      boundTrackCleanups.set(track, () => {
        track.removeEventListener('mute', onTrackUpdate);
        track.removeEventListener('unmute', onTrackUpdate);
        track.removeEventListener('ended', onTrackUpdate);
      });
    };

    const onAddTrack = (ev: MediaStreamTrackEvent) => {
      if (ev.track) bindTrack(ev.track);
      refreshState();
      tryPlay();
    };
    const onRemoveTrack = (ev: MediaStreamTrackEvent) => {
      if (ev.track) {
        boundTrackCleanups.get(ev.track)?.();
        boundTrackCleanups.delete(ev.track);
      }
      refreshState();
    };

    if (stream) {
      stream.getTracks().forEach(bindTrack);
      stream.addEventListener('addtrack', onAddTrack);
      stream.addEventListener('removetrack', onRemoveTrack);
    }

    const onVideoEvent = () => {
      refreshState();
    };
    const onPlaying = () => {
      setAutoplayBlocked(false);
      refreshState();
    };

    el.addEventListener('loadedmetadata', onVideoEvent);
    el.addEventListener('loadeddata', onVideoEvent);
    el.addEventListener('canplay', onVideoEvent);
    el.addEventListener('resize', onVideoEvent);
    el.addEventListener('playing', onPlaying);

    return () => {
      if (stream) {
        stream.removeEventListener('addtrack', onAddTrack);
        stream.removeEventListener('removetrack', onRemoveTrack);
      }
      boundTrackCleanups.forEach((cleanup) => cleanup());
      boundTrackCleanups.clear();
      el.removeEventListener('loadedmetadata', onVideoEvent);
      el.removeEventListener('loadeddata', onVideoEvent);
      el.removeEventListener('canplay', onVideoEvent);
      el.removeEventListener('resize', onVideoEvent);
      el.removeEventListener('playing', onPlaying);
    };
  }, [stream, muted]);

  const shouldRenderVideo = mirrored
    ? !cameraOff && (trackState.hasLiveEnabledVideo || trackState.hasVideoDimensions)
    : !cameraOff &&
      (trackState.hasLiveUnmutedVideo ||
        (trackState.hasVideoDimensions && trackState.hasLiveEnabledVideo));

  return (
    <div className="relative aspect-video min-h-[180px] w-full overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className={`h-full w-full object-cover transition-opacity duration-150 ${
          mirrored ? '-scale-x-100' : ''
        } ${shouldRenderVideo ? 'opacity-100' : 'opacity-0'}`}
      />
      {!shouldRenderVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900 text-slate-300">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-base font-semibold text-white">
            {label.slice(0, 2).toUpperCase()}
          </span>
          <span className="text-xs text-slate-400">
            {cameraOff
              ? 'Camera off'
              : stream
                ? trackState.hasLiveEnabledVideo
                  ? 'Connecting video...'
                  : 'Audio connected'
                : 'Stream inactive'}
          </span>
        </div>
      )}
      {autoplayBlocked && (
        <button
          type="button"
          onClick={() => {
            videoRef.current
              ?.play()
              .then(() => setAutoplayBlocked(false))
              .catch(() => {});
          }}
          className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/75 text-xs font-semibold text-white backdrop-blur-xs hover:bg-slate-950/60"
        >
          Tap to play video &amp; audio
        </button>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-slate-950/90 to-transparent px-3 py-2 text-xs text-white">
        <div className="min-w-0">
          <p className="truncate font-medium">{label}</p>
          {subLabel && <p className="truncate text-[10px] text-slate-300">{subLabel}</p>}
        </div>
        {micMuted && (
          <span className="inline-flex items-center gap-1 rounded bg-rose-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
            <MicOff className="h-3 w-3" aria-hidden="true" />
            <span>Muted</span>
          </span>
        )}
      </div>
    </div>
  );
}

interface GlobalChatViewProps {
  isSignedIn: boolean;
  authUser: AuthUserSummary | null;
  loading: boolean;
  wsStatus: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  rooms: GlobalChatRoom[];
  learners: GlobalLearnerPeer[];
  onlineUserIds: string[];
  safety: SafetyProfileSettings;
  messagesByChannel: Record<string, GlobalChatMessage[]>;
  groupVideoParticipants: Record<string, Array<{ id: string; name: string }>>;
  incomingCall: ActiveCallSession | null;
  outgoingCall: ActiveCallSession | null;
  activeMedia: ActiveVideoMediaContext | null;
  callPhase: ApiRtcCallPhase;
  callStatusDetail: string;
  callError: string | null;
  localStream: MediaStream | null;
  remoteTiles: RemoteVideoTile[];
  isMicMuted: boolean;
  isCameraOn: boolean;
  audioOnlyFallback: boolean;
  actionNotice: string | null;
  onClearActionNotice: () => void;
  onClearCallError: () => void;
  onNavigate: (view: NavView) => void;
  onLoadChannelHistory: (channelType: 'room' | 'dm', targetId: string) => Promise<string>;
  onSendMessage: (
    channelType: 'room' | 'dm',
    targetId: string,
    text: string
  ) => Promise<GlobalChatMessage>;
  onSaveSafety: (next: {
    ageGroup: AgeGroup;
    privateCallPolicy: PrivateCallPolicy;
    safeMode: boolean;
  }) => Promise<SafetyProfileSettings>;
  onConnectionAction: (
    targetUserId: string,
    action: 'request' | 'accept' | 'decline' | 'remove'
  ) => Promise<void>;
  onBlockLearner: (targetUserId: string, blocked: boolean) => Promise<void>;
  onReportLearner: (targetUserId: string, reason: string) => Promise<void>;
  onInvitePrivateCall: (recipientId: string, mode: 'video' | 'audio') => Promise<ActiveCallSession>;
  onCancelOutgoingCall: () => Promise<void>;
  onAcceptIncomingCall: () => Promise<void>;
  onDeclineIncomingCall: () => Promise<void>;
  onEndActivePrivateCall: () => Promise<void>;
  onJoinGroupRoomVideo: (room: GlobalChatRoom, audioOnly?: boolean) => Promise<void>;
  onLeaveGroupVideoRoom: () => Promise<void>;
  onToggleMicMute: () => Promise<void>;
  onToggleCamera: () => Promise<void>;
}

export function GlobalChatView({
  isSignedIn,
  authUser,
  wsStatus,
  rooms,
  learners,
  onlineUserIds,
  safety,
  messagesByChannel,
  groupVideoParticipants,
  activeMedia,
  callPhase,
  callStatusDetail,
  callError,
  localStream,
  remoteTiles,
  isMicMuted,
  isCameraOn,
  audioOnlyFallback,
  actionNotice,
  onClearActionNotice,
  onClearCallError,
  onNavigate,
  onLoadChannelHistory,
  onSendMessage,
  onSaveSafety,
  onConnectionAction,
  onBlockLearner,
  onReportLearner,
  onInvitePrivateCall,
  onEndActivePrivateCall,
  onJoinGroupRoomVideo,
  onLeaveGroupVideoRoom,
  onToggleMicMute,
  onToggleCamera,
}: GlobalChatViewProps) {
  const [selectedChannel, setSelectedChannel] = useState<{
    type: 'room' | 'dm';
    targetId: string;
  }>({ type: 'room', targetId: 'global-lounge' });
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [savingSafety, setSavingSafety] = useState(false);
  const [reportTargetId, setReportTargetId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'denied'
  );
  const [copiedHostname, setCopiedHostname] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const apiRtcReady = useApiRtcConfigured();
  const currentHostname =
    typeof window !== 'undefined' ? window.location.hostname : '';

  const handleCopyHostname = async () => {
    if (!currentHostname) return;
    try {
      await navigator.clipboard?.writeText(currentHostname);
      setCopiedHostname(true);
      window.setTimeout(() => setCopiedHostname(false), 2000);
    } catch {
      // Clipboard API unavailable; select-all code element remains selectable
    }
  };

  const activeRoom = useMemo(() => {
    if (selectedChannel.type !== 'room') return null;
    return rooms.find((r) => r.id === selectedChannel.targetId) ?? rooms[0] ?? null;
  }, [rooms, selectedChannel]);

  const activeDmPeer = useMemo(() => {
    if (selectedChannel.type !== 'dm') return null;
    return learners.find((l) => l.id === selectedChannel.targetId) ?? null;
  }, [learners, selectedChannel]);

  const activeChannelKey = useMemo(() => {
    if (!authUser) return '';
    if (selectedChannel.type === 'room') {
      return activeRoom?.id || selectedChannel.targetId;
    }
    return buildDmKey(authUser.id, selectedChannel.targetId);
  }, [authUser, activeRoom, selectedChannel]);

  const activeMessages = useMemo(
    () => (activeChannelKey ? messagesByChannel[activeChannelKey] ?? [] : []),
    [messagesByChannel, activeChannelKey]
  );

  useEffect(() => {
    if (!isSignedIn || !authUser) return;
    if (selectedChannel.type === 'dm') {
      void onLoadChannelHistory('dm', selectedChannel.targetId).catch(() => {});
    } else if (selectedChannel.targetId) {
      void onLoadChannelHistory('room', selectedChannel.targetId).catch(() => {});
    }
  }, [isSignedIn, authUser, selectedChannel, onLoadChannelHistory]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length]);

  const handleSend = async () => {
    const clean = draftText.trim();
    if (!clean || sending) return;
    setComposerError(null);
    setSending(true);
    try {
      await onSendMessage(selectedChannel.type, selectedChannel.targetId, clean);
      setDraftText('');
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleInviteCall = async (peerId: string, mode: 'video' | 'audio') => {
    onClearCallError();
    onClearActionNotice();
    try {
      await onInvitePrivateCall(peerId, mode);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not initiate call.');
    }
  };

  const handleSaveSafetyPatch = async (patch: Partial<SafetyProfileSettings>) => {
    setSavingSafety(true);
    try {
      const nextAge = patch.ageGroup ?? safety.ageGroup;
      const nextPolicy = patch.privateCallPolicy ?? safety.privateCallPolicy;
      const nextSafe = patch.safeMode ?? safety.safeMode;
      await onSaveSafety({
        ageGroup: nextAge,
        privateCallPolicy: nextPolicy,
        safeMode: nextSafe,
      });
    } finally {
      setSavingSafety(false);
    }
  };

  const requestDesktopNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await window.Notification.requestPermission();
      setNotifPerm(result);
    } catch {
      // Ignore unsupported environments
    }
  };

  if (!isSignedIn || !authUser) {
    return (
      <div
        data-testid="global-chat-auth-gate"
        className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#111827]"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
          <Users className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-display text-2xl font-bold text-slate-900 dark:text-white">
          Global Live Chat &amp; Video Practice Rooms
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Sign in with your LingoWorld AI account to chat with real learners around the world, join
          group video study rooms, and start safety-protected 1:1 video calls.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            data-testid="global-chat-signin-btn"
            onClick={() => onNavigate('profile')}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <User className="h-4 w-4" aria-hidden="true" />
            <span>Sign In or Create Free Account</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="global-chat-view" className="mx-auto w-full min-w-0 max-w-7xl space-y-4 pb-8">
      {/* Compact Workspace Status & Safety Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-[#111827]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Global Live Chat
            </h1>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              · {wsStatus === 'connected' ? 'Live connected' : wsStatus === 'reconnecting' ? 'Reconnecting...' : 'Connecting...'} · {onlineUserIds.length} online
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            1:1 calls require {safety.privateCallPolicy === 'connections_only' ? 'accepted connections' : safety.privateCallPolicy === 'nobody' ? 'private calls disabled' : 'open peer access'} · {safety.ageGroup === 'under_18' ? 'Under-18 Safe Mode locked ON' : safety.safeMode ? 'Safe Mode ON' : 'Standard moderation'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {typeof window !== 'undefined' && 'Notification' in window && notifPerm === 'default' && (
            <button
              type="button"
              onClick={requestDesktopNotifications}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Enable Call Alerts</span>
            </button>
          )}
          <button
            type="button"
            data-testid="global-safety-toggle"
            onClick={() => setSafetyOpen((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
              safetyOpen
                ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Safety &amp; Call Permissions</span>
          </button>
        </div>
      </div>

      {/* Expandable Safety & Age-Protection Controls */}
      {safetyOpen && (
        <section
          data-testid="global-safety-panel"
          className="rounded-2xl border border-blue-200 bg-white p-5 dark:border-blue-900/60 dark:bg-[#111827]"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Call Privacy &amp; Age-Appropriate Safety Controls
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Control who can ring your account for 1:1 video calls and keep conversations safe.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSafetyOpen(false)}
              aria-label="Close safety panel"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <label
                htmlFor="safety-age-group"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Account Age Profile
              </label>
              <select
                id="safety-age-group"
                data-testid="safety-age-select"
                disabled={savingSafety}
                value={safety.ageGroup}
                onChange={(e) =>
                  handleSaveSafetyPatch({ ageGroup: e.target.value as AgeGroup })
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="adult">Adult Learner (18+)</option>
                <option value="under_18">Under 18 (Protected Study Mode)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="safety-call-policy"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Who can start 1:1 private calls with me
              </label>
              <select
                id="safety-call-policy"
                data-testid="safety-policy-select"
                disabled={savingSafety}
                value={safety.privateCallPolicy}
                onChange={(e) =>
                  handleSaveSafetyPatch({
                    privateCallPolicy: e.target.value as PrivateCallPolicy,
                  })
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="connections_only">Accepted Connections Only (Recommended)</option>
                <option value="nobody">Nobody (Disable 1:1 Private Calls)</option>
                {safety.ageGroup === 'adult' && (
                  <option value="everyone">Any Verified Learner</option>
                )}
              </select>
              {safety.ageGroup === 'under_18' && (
                <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                  Under-18 protection locks out unsolicited stranger 1:1 calls.
                </p>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Safe Mode Chat Filter
                </span>
                <input
                  type="checkbox"
                  checked={safety.safeMode}
                  disabled={savingSafety || safety.ageGroup === 'under_18'}
                  onChange={(e) => handleSaveSafetyPatch({ safeMode: e.target.checked })}
                  aria-label="Toggle Safe Mode chat moderation"
                  className="h-4 w-4 accent-blue-700"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {safety.ageGroup === 'under_18'
                  ? 'Required ON for under-18 accounts.'
                  : 'Filters inappropriate language and off-platform contact requests.'}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Notices & Non-Blocking Environment Info */}
      {!apiRtcReady && (
        <div
          data-testid="apirtc-env-notice"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>
              Live video streaming is awaiting platform configuration (<code className="font-mono">VITE_APIRTC_API_KEY</code> and authorized domains in the ApiRTC developer portal). Text chat, safety policies, and call invitations remain active.
            </span>
          </div>
          {currentHostname && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium">Current domain:</span>
              <code
                data-testid="apirtc-notice-hostname"
                className="select-all rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-950 dark:bg-amber-900/60 dark:text-amber-100"
              >
                {currentHostname}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyHostname()}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900"
              >
                {copiedHostname ? (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {actionNotice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-100">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={onClearActionNotice}
            className="font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 2-Column Global Chat + Video Stage */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        {/* Left Directory: Rooms + Authenticated Learners */}
        <aside className="min-w-0 space-y-4 lg:col-span-4">
          {/* Practice Rooms */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Group Practice Rooms
            </h2>
            <div className="mt-3 space-y-2">
              {rooms.map((room) => {
                const isSelected =
                  selectedChannel.type === 'room' && selectedChannel.targetId === room.id;
                const activeCount = (groupVideoParticipants[room.id] ?? []).length;
                const isInThisVideoRoom =
                  activeMedia?.kind === 'group' && activeMedia.room.id === room.id;
                return (
                  <div
                    key={room.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/70 dark:border-blue-600 dark:bg-blue-950/35'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        data-testid={`room-select-${room.id}`}
                        onClick={() =>
                          setSelectedChannel({ type: 'room', targetId: room.id })
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {room.name}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {room.languageLabel} · {activeCount} in video
                        </p>
                      </button>
                      <button
                        type="button"
                        data-testid={`room-join-video-${room.id}`}
                        onClick={() => {
                          setSelectedChannel({ type: 'room', targetId: room.id });
                          if (isInThisVideoRoom) {
                            void onLeaveGroupVideoRoom();
                          } else {
                            void onJoinGroupRoomVideo(room, false);
                          }
                        }}
                        className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                          isInThisVideoRoom
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
                        }`}
                      >
                        {isInThisVideoRoom ? (
                          <>
                            <LogOut className="h-3 w-3" aria-hidden="true" />
                            <span>Leave</span>
                          </>
                        ) : (
                          <>
                            <Video className="h-3 w-3" aria-hidden="true" />
                            <span>Join Call</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Authenticated Learners Directory */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Learners ({learners.length})
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Real accounts only
              </span>
            </div>

            {learners.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No other registered learners yet. Open a second browser/incognito account to practice
                1:1 chat and video calls together.
              </p>
            ) : (
              <div className="mt-3 max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
                {learners.map((peer) => {
                  const isDmSelected =
                    selectedChannel.type === 'dm' && selectedChannel.targetId === peer.id;
                  return (
                    <div
                      key={peer.id}
                      data-testid={`learner-card-${peer.id}`}
                      className={`rounded-xl border p-3 ${
                        isDmSelected
                          ? 'border-blue-500 bg-blue-50/50 dark:border-blue-600 dark:bg-blue-950/30'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                peer.online ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                              title={peer.online ? 'Online' : 'Offline'}
                            />
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {peer.name}
                            </p>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {peer.targetLangCode.toUpperCase()} · {peer.level} ·{' '}
                            {peer.online ? 'Online' : 'Offline'}
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onBlockLearner(peer.id, !peer.blockedByMe)}
                            title={peer.blockedByMe ? 'Unblock learner' : 'Block learner'}
                            aria-label={peer.blockedByMe ? 'Unblock learner' : 'Block learner'}
                            className={`rounded-lg p-1.5 text-xs ${
                              peer.blockedByMe
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReportTargetId(peer.id);
                              setReportReason('');
                            }}
                            title="Report unsafe behavior"
                            aria-label="Report learner"
                            className="rounded-lg p-1.5 text-xs text-slate-400 hover:bg-slate-100 hover:text-amber-600 dark:hover:bg-slate-800"
                          >
                            <Flag className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {!peer.blockedEitherWay && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`learner-dm-${peer.id}`}
                            onClick={() =>
                              setSelectedChannel({ type: 'dm', targetId: peer.id })
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <MessageSquare className="h-3 w-3" aria-hidden="true" />
                            <span>Chat</span>
                          </button>

                          {peer.connectionStatus === 'none' && (
                            <button
                              type="button"
                              data-testid={`learner-connect-${peer.id}`}
                              onClick={() => void onConnectionAction(peer.id, 'request')}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300"
                            >
                              <UserPlus className="h-3 w-3" aria-hidden="true" />
                              <span>Connect</span>
                            </button>
                          )}
                          {peer.connectionStatus === 'pending_outgoing' && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Request sent
                            </span>
                          )}
                          {peer.connectionStatus === 'pending_incoming' && (
                            <>
                              <button
                                type="button"
                                data-testid={`learner-accept-${peer.id}`}
                                onClick={() => void onConnectionAction(peer.id, 'accept')}
                                className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>Accept</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void onConnectionAction(peer.id, 'decline')}
                                className="inline-flex h-7 items-center rounded-lg border border-slate-200 px-2 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                              >
                                Decline
                              </button>
                            </>
                          )}
                          {peer.connectionStatus === 'connected' && (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              Connected
                            </span>
                          )}

                          <button
                            type="button"
                            data-testid={`learner-call-${peer.id}`}
                            disabled={!peer.canPrivateCall || !peer.online}
                            title={
                              !peer.canPrivateCall
                                ? peer.callBlockReason || 'Call restricted by safety policy'
                                : !peer.online
                                  ? 'Learner must be online to receive a call'
                                  : 'Start 1:1 video call'
                            }
                            onClick={() => void handleInviteCall(peer.id, 'video')}
                            className={`ml-auto inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                              peer.canPrivateCall && peer.online
                                ? 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600'
                                : 'cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                            }`}
                          >
                            {peer.canPrivateCall ? (
                              <Video className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Lock className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>Video Call</span>
                          </button>
                        </div>
                      )}

                      {!peer.canPrivateCall && peer.callBlockReason && (
                        <p className="mt-1.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                          {peer.callBlockReason}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right Main Panel: Video Call Stage + Live Chat Messages */}
        <section className="flex min-w-0 flex-col gap-4 lg:col-span-8">
          {/* Active Video Call Stage (1:1 Private or Group Video Room) */}
          {activeMedia && (
            <div
              data-testid="apirtc-video-stage"
              className="rounded-2xl border border-slate-800 bg-slate-900 p-4 text-white"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 sm:flex-nowrap">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-400">
                    {activeMedia.kind === 'private'
                      ? '1:1 Private Video Call'
                      : 'Group Room Video Call'}
                  </p>
                  <h2 className="truncate font-display text-base font-bold text-white">
                    {activeMedia.kind === 'private'
                      ? `Call with ${
                          activeMedia.call.callerId === authUser.id
                            ? activeMedia.call.recipientName
                            : activeMedia.call.callerName
                        }`
                      : activeMedia.room.name}
                  </h2>
                  <p className="truncate text-[11px] text-slate-400">
                    Room ID: <span className="font-mono">{activeMedia.conversationName}</span> ·{' '}
                    {callPhase === 'reconnecting' && (
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                        {callStatusDetail}
                      </span>
                    )}
                    {callPhase !== 'reconnecting' &&
                      (!apiRtcReady
                        ? 'Awaiting VITE_APIRTC_API_KEY configuration'
                        : callStatusDetail || callPhase)}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="call-toggle-mic"
                    onClick={() => void onToggleMicMute()}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                      isMicMuted
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    }`}
                  >
                    {isMicMuted ? (
                      <>
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                        <span>Unmute</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4" aria-hidden="true" />
                        <span>Mute</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="call-toggle-cam"
                    onClick={() => void onToggleCamera()}
                    title={
                      audioOnlyFallback
                        ? 'Try enabling camera video'
                        : isCameraOn
                          ? 'Turn camera off (keep voice active)'
                          : 'Turn camera on'
                    }
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                      !isCameraOn || audioOnlyFallback
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    }`}
                  >
                    {isCameraOn && !audioOnlyFallback ? (
                      <>
                        <Video className="h-4 w-4" aria-hidden="true" />
                        <span>Camera Off</span>
                      </>
                    ) : (
                      <>
                        <VideoOff className="h-4 w-4" aria-hidden="true" />
                        <span>Camera On</span>
                      </>
                    )}
                  </button>

                  {activeMedia.kind === 'private' ? (
                    <button
                      type="button"
                      data-testid="call-end-private"
                      onClick={() => void onEndActivePrivateCall()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <PhoneOff className="h-4 w-4" aria-hidden="true" />
                      <span>End Call</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="call-leave-room"
                      onClick={() => void onLeaveGroupVideoRoom()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>Leave Room</span>
                    </button>
                  )}
                </div>
              </div>

              {callError && (
                <div
                  data-testid="apirtc-call-error"
                  className="mb-3 space-y-1.5 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-100"
                >
                  <p>{callError}</p>
                  {currentHostname && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-rose-200">
                      <span>Current domain:</span>
                      <code
                        data-testid="apirtc-error-hostname"
                        className="select-all rounded bg-rose-900/80 px-1.5 py-0.5 font-mono font-semibold text-white"
                      >
                        {currentHostname}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyHostname()}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-400/40 bg-rose-900/60 px-2 py-0.5 font-semibold text-white hover:bg-rose-800/80"
                      >
                        {copiedHostname ? (
                          <>
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div
                className={`grid gap-3 ${
                  remoteTiles.length >= 2
                    ? 'sm:grid-cols-2 lg:grid-cols-3'
                    : 'sm:grid-cols-2'
                }`}
              >
                <MediaVideoTile
                  stream={localStream}
                  label={`${authUser.name} (You)`}
                  subLabel={audioOnlyFallback ? 'Mic-only mode' : 'Local preview'}
                  muted
                  mirrored
                  cameraOff={!isCameraOn || audioOnlyFallback}
                  micMuted={isMicMuted}
                />
                {remoteTiles.map((tile) => (
                  <MediaVideoTile
                    key={tile.streamId}
                    stream={tile.mediaStream}
                    label={tile.contactName}
                    subLabel="Connected via ApiRTC"
                    muted={false}
                    cameraOff={!tile.hasVideo || tile.isVideoMuted}
                    micMuted={tile.isAudioMuted}
                  />
                ))}
                {remoteTiles.length === 0 && (
                  <div className="flex aspect-video flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-4 text-center">
                    <Users className="h-7 w-7 text-slate-500" aria-hidden="true" />
                    <p className="mt-2 text-xs font-medium text-slate-300">
                      {apiRtcReady
                        ? 'Waiting for participants to publish video/audio...'
                        : 'Configure VITE_APIRTC_API_KEY to enable live ApiRTC video/audio.'}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Persistent Room / Direct Chat Conversation Panel */}
          <div className="flex min-h-[460px] flex-col rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-nowrap dark:border-slate-800">
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-display text-base font-semibold text-slate-900 dark:text-white">
                  {activeRoom
                    ? activeRoom.name
                    : activeDmPeer
                      ? `Direct Chat · ${activeDmPeer.name}`
                      : 'Global Chat'}
                </h2>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {activeRoom
                    ? `${activeRoom.topic} · ${activeRoom.safetyNote}`
                    : activeDmPeer
                      ? `${activeDmPeer.online ? 'Online now' : 'Offline'} · Messages stored separately from ApiRTC`
                      : ''}
                </p>
              </div>

              {activeRoom && (
                <button
                  type="button"
                  onClick={() =>
                    activeMedia?.kind === 'group' && activeMedia.room.id === activeRoom.id
                      ? void onLeaveGroupVideoRoom()
                      : void onJoinGroupRoomVideo(activeRoom, false)
                  }
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {activeMedia?.kind === 'group' && activeMedia.room.id === activeRoom.id
                      ? 'Leave Group Video'
                      : 'Join Group Video'}
                  </span>
                </button>
              )}

              {activeDmPeer && !activeDmPeer.blockedEitherWay && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!activeDmPeer.canPrivateCall || !activeDmPeer.online}
                    onClick={() => void handleInviteCall(activeDmPeer.id, 'audio')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Audio Call</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeDmPeer.canPrivateCall || !activeDmPeer.online}
                    onClick={() => void handleInviteCall(activeDmPeer.id, 'video')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-600"
                  >
                    <Video className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>1:1 Video Call</span>
                  </button>
                </div>
              )}
            </div>

            {/* Messages Scroll Feed */}
            <div
              data-testid="global-chat-messages"
              className="flex-1 space-y-3 overflow-y-auto px-5 py-4"
            >
              {activeMessages.length === 0 ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                  <MessageSquare className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
                  <p className="font-medium text-slate-700 dark:text-slate-300">
                    No messages in this channel yet
                  </p>
                  <p className="mt-1 max-w-sm">
                    Say hello to practice in your target language or start a video call with a
                    connected partner.
                  </p>
                </div>
              ) : (
                activeMessages.map((msg) => {
                  const isMine = msg.senderId === authUser.id;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <span className="mb-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {isMine ? 'You' : msg.senderName} ·{' '}
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          isMine
                            ? 'bg-blue-700 text-white dark:bg-blue-600'
                            : 'border border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Message Input Bar */}
            <div className="border-t border-slate-200 px-4 py-3 dark:border-slate-800">
              {composerError && (
                <p className="mb-2 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {composerError}
                </p>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  data-testid="global-chat-input"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  placeholder={
                    activeDmPeer?.blockedEitherWay
                      ? 'Messaging is blocked between these accounts'
                      : 'Write a message to Global Live Chat...'
                  }
                  disabled={Boolean(activeDmPeer?.blockedEitherWay) || sending}
                  maxLength={1200}
                  className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:disabled:bg-slate-800"
                />
                <button
                  type="submit"
                  data-testid="global-chat-send"
                  disabled={!draftText.trim() || sending || Boolean(activeDmPeer?.blockedEitherWay)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </form>
            </div>
          </div>
        </section>
      </div>

      {/* Report User Modal */}
      {reportTargetId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#111827]">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Report Unsafe Behavior
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Describe what happened so moderators can review this account. You can also block them
              immediately.
            </p>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              maxLength={400}
              placeholder="Reason for report..."
              className="mt-3 w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTargetId(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reportReason.trim().length < 3}
                onClick={async () => {
                  const id = reportTargetId;
                  setReportTargetId(null);
                  await onReportLearner(id, reportReason.trim());
                }}
                className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Submit Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

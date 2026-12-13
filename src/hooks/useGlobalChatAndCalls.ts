import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiRtcCallClient,
  clearRuntimeApiRtcConfig,
  ensureApiRtcRuntimeConfig,
  isApiRtcConfigured,
  type ApiRtcCallPhase,
} from '../services/apirtcService';
import {
  endPrivateCall,
  fetchChannelMessages,
  fetchGlobalChatBootstrap,
  invitePrivateCall,
  joinRoomVideoCall,
  leaveRoomVideoCall,
  reportLearner,
  respondToCallInvite,
  sendConnectionAction,
  sendGlobalChatMessage,
  toggleBlockLearner,
  updateSafetySettings,
} from '../services/globalChatClient';
import type {
  ActiveCallSession,
  AuthUserSummary,
  GlobalChatMessage,
  GlobalChatRoom,
  GlobalLearnerPeer,
  RemoteVideoTile,
} from '../types';
import {
  normalizeSafetySettings,
  type AgeGroup,
  type PrivateCallPolicy,
  type SafetyProfileSettings,
} from '../utils/globalChatSafety';

export type ActiveVideoMediaContext =
  | { kind: 'private'; call: ActiveCallSession; conversationName: string }
  | { kind: 'group'; room: GlobalChatRoom; conversationName: string };

export function buildDmKey(userA: string, userB: string): string {
  const [first, second] = [userA, userB].sort();
  return `dm:${first}:${second}`;
}

export function useGlobalChatAndCalls(options: {
  isSignedIn: boolean;
  authUser: AuthUserSummary | null;
  onNavigateToGlobalChat: () => void;
}) {
  const { isSignedIn, authUser, onNavigateToGlobalChat } = options;

  const [loading, setLoading] = useState(false);
  const [wsStatus, setWsStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'reconnecting'>(
    'disconnected'
  );
  const [rooms, setRooms] = useState<GlobalChatRoom[]>([]);
  const [learners, setLearners] = useState<GlobalLearnerPeer[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [safety, setSafety] = useState<SafetyProfileSettings>(() =>
    normalizeSafetySettings(null)
  );
  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, GlobalChatMessage[]>
  >({});
  const [groupVideoParticipants, setGroupVideoParticipants] = useState<
    Record<string, Array<{ id: string; name: string }>>
  >({});

  const [incomingCall, setIncomingCall] = useState<ActiveCallSession | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<ActiveCallSession | null>(null);
  const [activeMedia, setActiveMedia] = useState<ActiveVideoMediaContext | null>(null);

  const [callPhase, setCallPhase] = useState<ApiRtcCallPhase>('idle');
  const [callStatusDetail, setCallStatusDetail] = useState<string>('');
  const [callError, setCallError] = useState<string | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteTiles, setRemoteTiles] = useState<RemoteVideoTile[]>([]);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [audioOnlyFallback, setAudioOnlyFallback] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const rtcRef = useRef<ApiRtcCallClient | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeMediaRef = useRef<ActiveVideoMediaContext | null>(null);
  const outgoingCallRef = useRef<ActiveCallSession | null>(null);
  const incomingCallRef = useRef<ActiveCallSession | null>(null);
  const authUserRef = useRef<AuthUserSummary | null>(authUser);

  activeMediaRef.current = activeMedia;
  outgoingCallRef.current = outgoingCall;
  incomingCallRef.current = incomingCall;
  authUserRef.current = authUser;

  const stopRtcTransport = useCallback(async () => {
    const client = rtcRef.current;
    rtcRef.current = null;
    if (client) {
      await client.disconnect().catch(() => {});
    }
    setLocalStream(null);
    setRemoteTiles([]);
    setCallPhase('idle');
    setCallStatusDetail('');
    setIsMicMuted(false);
    setIsCameraOn(true);
    setAudioOnlyFallback(false);
  }, []);

  const startRtcSession = useCallback(
    async (ctx: ActiveVideoMediaContext, audioOnly = false) => {
      const user = authUserRef.current;
      if (!user) return;
      await stopRtcTransport();
      setCallError(null);
      setActiveMedia(ctx);
      await ensureApiRtcRuntimeConfig();

      if (!isApiRtcConfigured()) {
        setCallPhase('error');
        setCallError(
          'Live video streaming is waiting on VITE_APIRTC_API_KEY configuration by the site administrator.'
        );
        return;
      }

      const client = new ApiRtcCallClient();
      rtcRef.current = client;

      await client.joinConversation({
        conversationName: ctx.conversationName,
        userId: user.id,
        username: user.name,
        audioOnly,
        onPhaseChange: (phase, detail) => {
          setCallPhase(phase);
          if (detail !== undefined) setCallStatusDetail(detail);
        },
        onLocalStreamReady: (stream, fellBackToAudio) => {
          setLocalStream(stream);
          setAudioOnlyFallback(fellBackToAudio);
          setIsCameraOn(!audioOnly && !fellBackToAudio);
          setIsMicMuted(false);
        },
        onLocalTrackStateChange: (trackState) => {
          setAudioOnlyFallback(trackState.audioOnlyFallback);
          setIsCameraOn(trackState.isCameraOn);
          setIsMicMuted(trackState.isMicMuted);
        },
        onRemoteTilesChange: (tiles) => {
          setRemoteTiles(tiles);
        },
        onError: (friendlyMessage) => {
          setCallError(friendlyMessage);
        },
      });
    },
    [stopRtcTransport]
  );

  const showIncomingNotification = useCallback((call: ActiveCallSession) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (window.Notification.permission === 'granted') {
      try {
        const notif = new window.Notification(`Incoming ${call.mode} call`, {
          body: `${call.callerName} is calling you on LingoWorld AI`,
          tag: call.callId,
        });
        notif.onclick = () => {
          window.focus();
          onNavigateToGlobalChat();
          notif.close();
        };
      } catch {
        // Ignore restricted notification context
      }
    }
  }, [onNavigateToGlobalChat]);

  const reloadBootstrap = useCallback(async () => {
    if (!isSignedIn || !authUserRef.current) return;
    setLoading(true);
    try {
      const snap = await fetchGlobalChatBootstrap();
      setRooms(snap.rooms);
      setSafety(snap.safety);
      setOnlineUserIds(snap.onlineUserIds);
      setLearners(snap.learners);
      setMessagesByChannel((prev) => ({ ...prev, ...snap.roomMessages }));
      setGroupVideoParticipants(snap.groupVideoParticipants);

      const meId = authUserRef.current?.id;
      if (meId) {
        const ringingIncoming = snap.activeCalls.find(
          (c) => c.recipientId === meId && c.status === 'ringing'
        );
        const ringingOutgoing = snap.activeCalls.find(
          (c) => c.callerId === meId && c.status === 'ringing'
        );
        setIncomingCall(ringingIncoming ?? null);
        setOutgoingCall(ringingOutgoing ?? null);
      }
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Unable to load Global Live Chat.');
    } finally {
      setLoading(false);
    }
  }, [isSignedIn]);

  // WebSocket real-time signaling & reconnect loop
  useEffect(() => {
    if (!isSignedIn || !authUser) {
      setWsStatus('disconnected');
      setRooms([]);
      setLearners([]);
      setOnlineUserIds([]);
      setIncomingCall(null);
      setOutgoingCall(null);
      setActiveMedia(null);
      clearRuntimeApiRtcConfig();
      void stopRtcTransport();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    void ensureApiRtcRuntimeConfig();
    void reloadBootstrap();

    const connectWs = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/global-chat`;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsStatus('connected');
        if (pingTimer !== null) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(ev.data)) as { event: string; payload: any };
          const meId = authUserRef.current?.id;
          switch (msg.event) {
            case 'presence:update': {
              const ids: string[] = Array.isArray(msg.payload?.onlineUserIds)
                ? msg.payload.onlineUserIds
                : [];
              const onlineSet = new Set(ids);
              setOnlineUserIds(ids);
              setLearners((prev) =>
                prev.map((l) => ({ ...l, online: onlineSet.has(l.id) }))
              );
              break;
            }
            case 'directory:refresh': {
              void fetchGlobalChatBootstrap()
                .then((snap) => {
                  if (!cancelled) {
                    setLearners(snap.learners);
                    setOnlineUserIds(snap.onlineUserIds);
                  }
                })
                .catch(() => {});
              break;
            }
            case 'chat:message': {
              const incomingMsg = msg.payload?.message as GlobalChatMessage | undefined;
              if (!incomingMsg) break;
              setMessagesByChannel((prev) => {
                const list = prev[incomingMsg.channelId] ?? [];
                if (list.some((m) => m.id === incomingMsg.id)) return prev;
                return {
                  ...prev,
                  [incomingMsg.channelId]: [...list, incomingMsg].slice(-100),
                };
              });
              break;
            }
            case 'room:video-participants': {
              if (msg.payload && typeof msg.payload === 'object') {
                setGroupVideoParticipants(msg.payload);
              }
              break;
            }
            case 'call:incoming': {
              const call = msg.payload?.call as ActiveCallSession | undefined;
              if (call && call.recipientId === meId) {
                setIncomingCall(call);
                showIncomingNotification(call);
              }
              break;
            }
            case 'call:outgoing': {
              const call = msg.payload?.call as ActiveCallSession | undefined;
              if (call && call.callerId === meId) {
                setOutgoingCall(call);
              }
              break;
            }
            case 'call:sync': {
              const list = Array.isArray(msg.payload?.activeCalls)
                ? (msg.payload.activeCalls as ActiveCallSession[])
                : [];
              if (meId) {
                const inc = list.find((c) => c.recipientId === meId && c.status === 'ringing');
                if (inc) setIncomingCall(inc);
              }
              break;
            }
            case 'call:accepted': {
              const call = msg.payload?.call as ActiveCallSession | undefined;
              if (!call) break;
              if (outgoingCallRef.current?.callId === call.callId) {
                setOutgoingCall(null);
              }
              if (incomingCallRef.current?.callId === call.callId) {
                setIncomingCall(null);
              }
              void startRtcSession(
                {
                  kind: 'private',
                  call,
                  conversationName: call.conversationName,
                },
                call.mode === 'audio'
              );
              break;
            }
            case 'call:declined': {
              const callId = msg.payload?.callId as string | undefined;
              const declinedByName = msg.payload?.declinedByName as string | undefined;
              if (callId && outgoingCallRef.current?.callId === callId) {
                setOutgoingCall(null);
              }
              setActionNotice(`${declinedByName || 'Learner'} declined the call.`);
              break;
            }
            case 'call:ended': {
              const callId = msg.payload?.callId as string | undefined;
              if (callId && incomingCallRef.current?.callId === callId) {
                setIncomingCall(null);
              }
              if (callId && outgoingCallRef.current?.callId === callId) {
                setOutgoingCall(null);
              }
              if (
                callId &&
                activeMediaRef.current?.kind === 'private' &&
                activeMediaRef.current.call.callId === callId
              ) {
                setActiveMedia(null);
                void stopRtcTransport();
                setActionNotice('The video call has ended.');
              }
              break;
            }
            default:
              break;
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (cancelled) return;
        attempt += 1;
        setWsStatus('reconnecting');
        const waitMs = Math.min(15_000, 1000 * Math.pow(2, Math.min(attempt, 4)));
        reconnectTimer = window.setTimeout(connectWs, waitMs);
      };

      ws.onerror = () => {
        // Trigger clean close -> reconnect loop
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      void stopRtcTransport();
    };
  }, [isSignedIn, authUser?.id, reloadBootstrap, showIncomingNotification, startRtcSession, stopRtcTransport]);

  const loadChannelHistory = useCallback(
    async (channelType: 'room' | 'dm', targetId: string) => {
      const res = await fetchChannelMessages(channelType, targetId);
      setMessagesByChannel((prev) => ({
        ...prev,
        [res.channelId]: res.messages,
      }));
      return res.channelId;
    },
    []
  );

  const sendMessage = useCallback(
    async (channelType: 'room' | 'dm', targetId: string, text: string) => {
      const res = await sendGlobalChatMessage(channelType, targetId, text);
      setMessagesByChannel((prev) => {
        const list = prev[res.message.channelId] ?? [];
        if (list.some((m) => m.id === res.message.id)) return prev;
        return {
          ...prev,
          [res.message.channelId]: [...list, res.message].slice(-100),
        };
      });
      return res.message;
    },
    []
  );

  const saveSafety = useCallback(
    async (next: { ageGroup: AgeGroup; privateCallPolicy: PrivateCallPolicy; safeMode: boolean }) => {
      const res = await updateSafetySettings(next);
      setSafety(res.safety);
      void reloadBootstrap();
      return res.safety;
    },
    [reloadBootstrap]
  );

  const handleConnection = useCallback(
    async (targetUserId: string, action: 'request' | 'accept' | 'decline' | 'remove') => {
      const res = await sendConnectionAction(targetUserId, action);
      setLearners(res.learners);
    },
    []
  );

  const handleBlock = useCallback(async (targetUserId: string, blocked: boolean) => {
    const res = await toggleBlockLearner(targetUserId, blocked);
    setLearners(res.learners);
  }, []);

  const handleReport = useCallback(async (targetUserId: string, reason: string) => {
    await reportLearner(targetUserId, reason);
    setActionNotice('Safety report submitted. You can also block this account at any time.');
  }, []);

  const startPrivateCallInvite = useCallback(
    async (recipientId: string, mode: 'video' | 'audio' = 'video') => {
      setCallError(null);
      setActionNotice(null);
      const res = await invitePrivateCall(recipientId, mode);
      setOutgoingCall(res.call);
      return res.call;
    },
    []
  );

  const cancelOutgoingCall = useCallback(async () => {
    const cur = outgoingCallRef.current;
    if (!cur) return;
    setOutgoingCall(null);
    await endPrivateCall(cur.callId).catch(() => {});
  }, []);

  const acceptIncomingCall = useCallback(async () => {
    const cur = incomingCallRef.current;
    if (!cur) return;
    setIncomingCall(null);
    onNavigateToGlobalChat();
    const res = await respondToCallInvite(cur.callId, 'accept');
    const acceptedCall = res.call ?? { ...cur, status: 'accepted' as const };
    await startRtcSession(
      {
        kind: 'private',
        call: acceptedCall,
        conversationName: acceptedCall.conversationName,
      },
      acceptedCall.mode === 'audio'
    );
  }, [onNavigateToGlobalChat, startRtcSession]);

  const declineIncomingCall = useCallback(async () => {
    const cur = incomingCallRef.current;
    if (!cur) return;
    setIncomingCall(null);
    await respondToCallInvite(cur.callId, 'decline').catch(() => {});
  }, []);

  const endActivePrivateCall = useCallback(async () => {
    const media = activeMediaRef.current;
    setActiveMedia(null);
    await stopRtcTransport();
    if (media?.kind === 'private') {
      await endPrivateCall(media.call.callId).catch(() => {});
    }
  }, [stopRtcTransport]);

  const joinGroupRoomVideo = useCallback(
    async (room: GlobalChatRoom, audioOnly = false) => {
      if (activeMediaRef.current?.kind === 'private') {
        await endPrivateCall(activeMediaRef.current.call.callId).catch(() => {});
      }
      if (activeMediaRef.current?.kind === 'group') {
        await leaveRoomVideoCall(activeMediaRef.current.room.id).catch(() => {});
      }
      const res = await joinRoomVideoCall(room.id);
      setGroupVideoParticipants(res.groupVideoParticipants);
      await startRtcSession(
        {
          kind: 'group',
          room: res.room,
          conversationName: res.conversationName,
        },
        audioOnly
      );
    },
    [startRtcSession]
  );

  const leaveGroupVideoRoom = useCallback(async () => {
    const media = activeMediaRef.current;
    setActiveMedia(null);
    await stopRtcTransport();
    if (media?.kind === 'group') {
      const res = await leaveRoomVideoCall(media.room.id).catch(() => null);
      if (res?.groupVideoParticipants) {
        setGroupVideoParticipants(res.groupVideoParticipants);
      }
    }
  }, [stopRtcTransport]);

  const toggleMicMute = useCallback(async () => {
    const nextMuted = !isMicMuted;
    if (rtcRef.current) {
      await rtcRef.current.setMicMuted(nextMuted);
    }
    setIsMicMuted(nextMuted);
  }, [isMicMuted]);

  const toggleCamera = useCallback(async () => {
    const nextOn = !isCameraOn;
    if (nextOn) {
      setCallError(null);
    }
    if (rtcRef.current) {
      const changed = await rtcRef.current.setCameraEnabled(nextOn);
      if (changed) {
        setIsCameraOn(nextOn);
      } else if (nextOn) {
        setIsCameraOn(false);
      }
    }
  }, [isCameraOn]);

  return {
    loading,
    wsStatus,
    rooms,
    learners,
    onlineUserIds,
    safety,
    messagesByChannel,
    groupVideoParticipants,
    incomingCall,
    outgoingCall,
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
    clearActionNotice: () => setActionNotice(null),
    clearCallError: () => setCallError(null),
    reloadBootstrap,
    loadChannelHistory,
    sendMessage,
    saveSafety,
    handleConnection,
    handleBlock,
    handleReport,
    startPrivateCallInvite,
    cancelOutgoingCall,
    acceptIncomingCall,
    declineIncomingCall,
    endActivePrivateCall,
    joinGroupRoomVideo,
    leaveGroupVideoRoom,
    toggleMicMute,
    toggleCamera,
  };
}

import { useSyncExternalStore } from 'react';
import apiRTC, {
  type Conversation,
  type Session,
  type Stream,
  type StreamInfo,
  type UserAgent,
} from '@apirtc/apirtc';
import type { RemoteVideoTile } from '../types';
import {
  buildLocalVideoConstraintAttempts,
  checkMediaEnvironment,
  classifyApiRtcErrorWithSdk,
  hasLiveVideoTracks,
  isRetryableCameraConstraintError,
  isWebRtcSupported,
  mergeRemoteTilePatch,
  resolveApiRtcSdk,
  sanitizeApiRtcKey,
} from '../utils/apirtcHelpers';

export type ApiRtcCallPhase =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface ApiRtcLocalTrackState {
  hasVideo: boolean;
  isCameraOn: boolean;
  isMicMuted: boolean;
  audioOnlyFallback: boolean;
}

export interface ApiRtcConnectCallbacks {
  conversationName: string;
  userId: string;
  username: string;
  audioOnly?: boolean;
  onPhaseChange: (phase: ApiRtcCallPhase, detail?: string) => void;
  onLocalStreamReady: (stream: MediaStream | null, audioOnlyFallback: boolean) => void;
  onLocalTrackStateChange?: (state: ApiRtcLocalTrackState) => void;
  onRemoteTilesChange: (tiles: RemoteVideoTile[]) => void;
  onError: (friendlyMessage: string, code: string) => void;
}

interface RemoteStreamUpdatedEvent {
  callId?: string;
  streamId?: number | string;
  audio?: boolean;
  audioMuted?: boolean;
  audioSilent?: boolean;
  video?: boolean;
  videoMuted?: boolean;
  videoSilent?: boolean;
}

interface LocalStreamUpdatedEvent {
  streamId?: number | string;
  audio?: boolean;
  audioMuted?: boolean;
  audioSilent?: boolean;
  video?: boolean;
  videoMuted?: boolean;
  videoSilent?: boolean;
}

const APIRTC_CLOUD_URL = 'https://cloud.apirtc.com';

// Kept strictly in memory (never written to localStorage, DOM, or logs)
let runtimeServerApiRtcKey = '';
let runtimeConfigPromise: Promise<boolean> | null = null;
const configListeners = new Set<() => void>();

function notifyConfigListeners(): void {
  for (const listener of configListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getResolvedApiRtcSdk(): typeof apiRTC {
  const globalSdk =
    typeof globalThis !== 'undefined'
      ? (globalThis as { apiRTC?: unknown }).apiRTC
      : undefined;
  const resolved = resolveApiRtcSdk(apiRTC, globalSdk);
  return (resolved ?? apiRTC) as typeof apiRTC;
}

function getBuildTimeApiRtcKey(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_APIRTC_API_KEY
      : '';
  return sanitizeApiRtcKey(raw);
}

export function getConfiguredApiRtcKey(): string {
  return getBuildTimeApiRtcKey() || runtimeServerApiRtcKey;
}

export function isApiRtcConfigured(): boolean {
  return getConfiguredApiRtcKey().length > 0;
}

export function clearRuntimeApiRtcConfig(): void {
  const changed = runtimeServerApiRtcKey.length > 0;
  runtimeServerApiRtcKey = '';
  runtimeConfigPromise = null;
  if (changed) notifyConfigListeners();
}

export async function ensureApiRtcRuntimeConfig(forceRefresh = false): Promise<boolean> {
  if (getBuildTimeApiRtcKey()) return true;
  if (!forceRefresh && runtimeServerApiRtcKey) return true;
  if (runtimeConfigPromise && !forceRefresh) return runtimeConfigPromise;

  runtimeConfigPromise = (async () => {
    try {
      const res = await fetch('/api/global-chat/rtc-config', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return isApiRtcConfigured();
      const data = (await res.json()) as { configured?: boolean; sdkKey?: string | null };
      const cleaned = sanitizeApiRtcKey(data?.sdkKey);
      if (cleaned !== runtimeServerApiRtcKey) {
        runtimeServerApiRtcKey = cleaned;
        notifyConfigListeners();
      }
      return isApiRtcConfigured();
    } catch {
      return isApiRtcConfigured();
    } finally {
      runtimeConfigPromise = null;
    }
  })();

  return runtimeConfigPromise;
}

export function subscribeApiRtcConfig(listener: () => void): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function useApiRtcConfigured(): boolean {
  return useSyncExternalStore(
    subscribeApiRtcConfig,
    isApiRtcConfigured,
    isApiRtcConfigured
  );
}

export function classifyApiRtcError(err: unknown): { message: string; code: string } {
  return classifyApiRtcErrorWithSdk(err, getResolvedApiRtcSdk());
}

function stopMediaStreamTracks(mediaStream: MediaStream | null | undefined): void {
  if (!mediaStream || typeof mediaStream.getTracks !== 'function') return;
  for (const track of mediaStream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors
    }
  }
}

function releaseApiRtcStreamSafely(stream: Stream | null | undefined): void {
  if (!stream) return;
  const raw = typeof stream.getData === 'function' ? stream.getData() : null;
  try {
    stream.release();
  } catch {
    // Ignore release failures
  }
  stopMediaStreamTracks(raw);
}

async function probeMediaHardware(): Promise<{
  videoInputCount?: number;
  audioInputCount?: number;
  preferredVideoDeviceId?: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {};
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === 'videoinput');
    const audioInputs = devices.filter((d) => d.kind === 'audioinput');
    return {
      videoInputCount: videoInputs.length,
      audioInputCount: audioInputs.length,
      preferredVideoDeviceId: videoInputs.find((d) => d.deviceId)?.deviceId || undefined,
    };
  } catch {
    return {};
  }
}

function deriveRemoteStreamMediaState(
  stream: Stream,
  existing?: RemoteVideoTile
): {
  mediaStream: MediaStream | null;
  hasVideo: boolean;
  hasAudio: boolean;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
} {
  const mediaStream = stream.getData() ?? null;
  const videoTracks = mediaStream?.getVideoTracks?.() ?? [];
  const audioTracks = mediaStream?.getAudioTracks?.() ?? [];

  const liveVideoTracks = videoTracks.filter((t) => t.readyState === 'live');
  const liveAudioTracks = audioTracks.filter((t) => t.readyState === 'live');
  const anyUnmutedLiveVideo = liveVideoTracks.some((t) => t.enabled && !t.muted);
  const anyUnmutedLiveAudio = liveAudioTracks.some((t) => t.enabled && !t.muted);

  const sdkHasVideo = Boolean(stream.hasVideo?.());
  const sdkHasAudio = Boolean(stream.hasAudio?.());
  const sdkVideoMuted = Boolean(stream.isVideoMuted?.());
  const sdkAudioMuted = Boolean(stream.isAudioMuted?.());

  const hasVideo = Boolean(sdkHasVideo || liveVideoTracks.length > 0 || existing?.hasVideo);
  const hasAudio = Boolean(sdkHasAudio || liveAudioTracks.length > 0 || existing?.hasAudio);

  // Do not mark video as muted when a live enabled unmuted video track is already delivering frames
  const isVideoMuted = !hasVideo
    ? true
    : anyUnmutedLiveVideo
      ? false
      : liveVideoTracks.length > 0
        ? liveVideoTracks.every((t) => !t.enabled) || (sdkVideoMuted && liveVideoTracks.every((t) => t.muted))
        : sdkVideoMuted;

  const isAudioMuted = !hasAudio
    ? true
    : anyUnmutedLiveAudio
      ? false
      : sdkAudioMuted;

  return {
    mediaStream,
    hasVideo,
    hasAudio,
    isAudioMuted,
    isVideoMuted,
  };
}

let cachedUserAgent: UserAgent | null = null;
let cachedUserAgentUri = '';

function getOrCreateUserAgent(sdk: typeof apiRTC, uri: string): UserAgent {
  const existingGlobal = (sdk as unknown as { userAgentInstance?: UserAgent }).userAgentInstance;
  if (cachedUserAgent && cachedUserAgentUri === uri) {
    return cachedUserAgent;
  }
  if (
    existingGlobal &&
    typeof existingGlobal === 'object' &&
    (existingGlobal as unknown as { uri?: string }).uri === uri
  ) {
    cachedUserAgent = existingGlobal;
    cachedUserAgentUri = uri;
    return existingGlobal;
  }
  const created = new sdk.UserAgent({ uri });
  cachedUserAgent = created;
  cachedUserAgentUri = uri;
  return created;
}

export class ApiRtcCallClient {
  private ua: UserAgent | null = null;
  private session: Session | null = null;
  private conversation: Conversation | null = null;
  private localStream: Stream | null = null;
  private remoteTiles: RemoteVideoTile[] = [];
  private remoteStreamObjects = new Map<string, Stream>();
  private subscribedOrPendingIds = new Set<string>();
  private remoteStreamCleanups = new Map<string, () => void>();
  private disposed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private activeOpts: ApiRtcConnectCallbacks | null = null;
  private audioOnlyFallback = false;
  private desiredCameraOn = true;
  private desiredMicMuted = false;

  public async joinConversation(opts: ApiRtcConnectCallbacks): Promise<void> {
    this.disposed = false;
    this.activeOpts = opts;
    this.reconnectAttempts = 0;
    this.desiredCameraOn = !opts.audioOnly;
    this.desiredMicMuted = false;
    await ensureApiRtcRuntimeConfig();
    await this.connectInternal(opts);
  }

  private async captureLocalStreamWithDiagnostics(
    ua: UserAgent,
    opts: ApiRtcConnectCallbacks,
    wantVideo: boolean
  ): Promise<{ stream: Stream; audioOnlyFallback: boolean }> {
    const hardware = await probeMediaHardware();
    const envCheck = checkMediaEnvironment({
      isSecureContext: typeof window !== 'undefined' ? window.isSecureContext !== false : true,
      hostname: typeof window !== 'undefined' ? window.location.hostname : 'localhost',
      hasMediaDevices: typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices),
      hasGetUserMedia:
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function',
      videoInputCount: wantVideo ? hardware.videoInputCount : undefined,
      audioInputCount: hardware.audioInputCount,
    });

    if (!envCheck.ok) {
      if (wantVideo && envCheck.code === 'MEDIA_DEVICE_NOT_FOUND') {
        opts.onError(envCheck.message, envCheck.code);
        // Attempt mic-only fallback so voice still works when only camera is missing
        const micOnlyStream = await ua.createStream({
          constraints: {
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          },
          tryAudioOnlyAfterUserMediaError: false,
        });
        return { stream: micOnlyStream, audioOnlyFallback: true };
      }
      const envErr = Object.assign(new Error(envCheck.message), { code: envCheck.code });
      throw envErr;
    }

    if (!wantVideo) {
      const audioStream = await ua.createStream({
        constraints: {
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        },
        tryAudioOnlyAfterUserMediaError: false,
      });
      return { stream: audioStream, audioOnlyFallback: Boolean(opts.audioOnly) };
    }

    const attempts = buildLocalVideoConstraintAttempts(hardware.preferredVideoDeviceId);
    let lastCameraError: unknown = null;

    for (let i = 0; i < attempts.length; i += 1) {
      const attempt = attempts[i];
      try {
        const candidate = await ua.createStream({
          constraints: {
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: attempt.video,
          },
          // CRITICAL: Never allow ApiRTC to silently strip video into audio-only without surfacing the camera error
          tryAudioOnlyAfterUserMediaError: false,
        });

        const rawMedia = candidate.getData();
        if (hasLiveVideoTracks(rawMedia)) {
          return { stream: candidate, audioOnlyFallback: false };
        }

        // Camera returned zero live video tracks — release incomplete stream and treat as device failure
        releaseApiRtcStreamSafely(candidate);
        lastCameraError = Object.assign(
          new Error('Camera stream started without an active video track.'),
          { name: 'NotFoundError', code: 'MEDIA_DEVICE_NOT_FOUND' }
        );
      } catch (err) {
        lastCameraError = err;
        // Stop immediately on explicit permission denied or hardware-busy errors; retry simpler constraints on constraint/device errors
        const classified = classifyApiRtcError(err);
        if (
          classified.code === 'MEDIA_PERMISSION_DENIED' ||
          classified.code === 'MEDIA_DEVICE_BUSY' ||
          classified.code === 'MEDIA_INSECURE_CONTEXT'
        ) {
          break;
        }
        if (!isRetryableCameraConstraintError(err) && i > 0) {
          break;
        }
      }
    }

    // Report the exact camera failure explicitly so the UI never hides why camera video is missing
    const parsedCamErr = classifyApiRtcError(lastCameraError);
    opts.onError(parsedCamErr.message, parsedCamErr.code);

    // Preserve working voice by falling back to mic-only while keeping audioOnlyFallback = true
    try {
      const micOnlyStream = await ua.createStream({
        constraints: {
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        },
        tryAudioOnlyAfterUserMediaError: false,
      });
      return { stream: micOnlyStream, audioOnlyFallback: true };
    } catch (micErr) {
      // If both camera and mic fail, surface the root media error and abort call connection
      throw lastCameraError ?? micErr;
    }
  }

  private async connectInternal(opts: ApiRtcConnectCallbacks): Promise<void> {
    const apiKey = getConfiguredApiRtcKey();
    if (!apiKey) {
      opts.onPhaseChange(
        'error',
        'Video calling is unavailable until the site administrator sets VITE_APIRTC_API_KEY.'
      );
      opts.onError(
        'Live video calling requires VITE_APIRTC_API_KEY to be configured by the platform host.',
        'APIRTC_KEY_MISSING'
      );
      return;
    }

    const sdk = getResolvedApiRtcSdk();
    if (!isWebRtcSupported(sdk) || typeof sdk?.UserAgent !== 'function') {
      opts.onPhaseChange('error', 'WebRTC is not supported in this browser.');
      opts.onError(
        'This browser does not support WebRTC video calling. Try Chrome, Edge, Firefox, or Safari.',
        'WEBRTC_UNSUPPORTED'
      );
      return;
    }

    try {
      opts.onPhaseChange('connecting', `Joining ${opts.conversationName}...`);

      const ua = getOrCreateUserAgent(sdk, `apiKey:${apiKey}`);
      const existingSess = (ua as unknown as {
        currentSession?: (Session & { id?: string | null; token?: string | null }) | null;
      }).currentSession;
      if (existingSess) {
        if ((existingSess.id !== null && existingSess.id !== undefined) || (existingSess.token !== null && existingSess.token !== undefined)) {
          await existingSess.disconnect().catch(() => {});
        }
        (ua as unknown as { currentSession: Session | null }).currentSession = null;
      }
      ua.setUsername(opts.username);
      ua.setUserData({ userId: opts.userId, username: opts.username });
      this.ua = ua;

      const session = await ua.register({
        cloudUrl: APIRTC_CLOUD_URL,
        id: `${opts.userId}-${Date.now().toString(36)}`,
        // CRITICAL: Disable silent fallback to audio-only inside UserAgent
        tryAudioOnlyAfterUserMediaError: false,
        ccsConnectionRetryNb: 3,
        ccsConnectionRetryDelay: 1500,
      });

      if (this.disposed) {
        await session.disconnect().catch(() => {});
        return;
      }
      this.session = session;
      session.setUsername(opts.username);
      session.setUserData({ userId: opts.userId, username: opts.username });

      session.on('disconnected', () => {
        if (this.disposed || !this.activeOpts) return;
        this.scheduleReconnect();
      });

      session.on('error', (sessErr: unknown) => {
        if (this.disposed) return;
        const parsed = classifyApiRtcError(sessErr);
        opts.onError(parsed.message, parsed.code);
      });

      const wantVideo = !opts.audioOnly && this.desiredCameraOn;
      const captured = await this.captureLocalStreamWithDiagnostics(ua, opts, wantVideo);

      if (this.disposed) {
        releaseApiRtcStreamSafely(captured.stream);
        await session.disconnect().catch(() => {});
        return;
      }

      this.localStream = captured.stream;
      this.audioOnlyFallback = captured.audioOnlyFallback;
      if (this.desiredMicMuted) {
        await this.setMicMuted(true);
      }

      const rawLocalMedia = captured.stream.getData() ?? null;
      opts.onLocalStreamReady(rawLocalMedia, captured.audioOnlyFallback);
      opts.onLocalTrackStateChange?.({
        hasVideo: hasLiveVideoTracks(rawLocalMedia),
        isCameraOn: hasLiveVideoTracks(rawLocalMedia) && this.desiredCameraOn && !captured.audioOnlyFallback,
        isMicMuted: this.desiredMicMuted,
        audioOnlyFallback: captured.audioOnlyFallback,
      });

      const conversation = session.getOrCreateConversation(opts.conversationName, {
        meshModeEnabled: true,
        moderationEnabled: false,
      });
      this.conversation = conversation;

      const subscribeRemoteStreamId = (rawId: number | string) => {
        const sid = String(rawId);
        if (this.disposed || this.subscribedOrPendingIds.has(sid)) return;
        this.subscribedOrPendingIds.add(sid);
        conversation
          .subscribeToStream(rawId, { audioOnly: false })
          .catch((subErr) => {
            this.subscribedOrPendingIds.delete(sid);
            if (this.disposed) return;
            const parsed = classifyApiRtcError(subErr);
            opts.onError(
              `Unable to subscribe to remote participant video/audio: ${parsed.message}`,
              'REMOTE_SUBSCRIBE_FAILED'
            );
          });
      };

      conversation.on('streamListChanged', (streamInfo: StreamInfo) => {
        if (this.disposed) return;
        if (!streamInfo.isRemote) return;
        const sid = String(streamInfo.streamId);

        if (streamInfo.listEventType === 'added') {
          subscribeRemoteStreamId(streamInfo.streamId);
          // Seed/update metadata if stream object is already present
          if (this.remoteStreamObjects.has(sid)) {
            const ownerName =
              streamInfo.contact?.getUsername?.() || streamInfo.contact?.getId?.();
            this.patchRemoteTiles(opts, {
              streamId: sid,
              contactId: streamInfo.contact?.getId?.(),
              contactName: ownerName,
              hasVideo: Boolean(streamInfo.hasVideo),
              hasAudio: Boolean(streamInfo.hasAudio),
              isAudioMuted: Boolean(streamInfo.isAudioMuted),
              isVideoMuted: Boolean(streamInfo.isVideoMuted),
            });
          }
        } else if (streamInfo.listEventType === 'updated') {
          this.patchRemoteTiles(opts, {
            streamId: sid,
            hasVideo: Boolean(streamInfo.hasVideo),
            hasAudio: Boolean(streamInfo.hasAudio),
            isAudioMuted: Boolean(streamInfo.isAudioMuted),
            isVideoMuted: Boolean(streamInfo.isVideoMuted),
          });
        } else if (streamInfo.listEventType === 'removed') {
          this.removeRemoteStream(opts, sid);
        }
      });

      conversation.on('streamAdded', (stream: Stream) => {
        if (this.disposed) return;
        const sid = String(stream.getId());
        this.remoteStreamObjects.set(sid, stream);
        this.subscribedOrPendingIds.add(sid);

        const owner = stream.getContact();
        const ownerName = owner?.getUsername?.() || owner?.getId?.() || 'Partner';
        const ownerId = owner?.getId?.() || sid;
        const existing = this.remoteTiles.find((t) => t.streamId === sid);
        const derived = deriveRemoteStreamMediaState(stream, existing);

        this.patchRemoteTiles(opts, {
          streamId: sid,
          contactId: ownerId,
          contactName: ownerName,
          mediaStream: derived.mediaStream,
          hasVideo: derived.hasVideo,
          hasAudio: derived.hasAudio,
          isAudioMuted: derived.isAudioMuted,
          isVideoMuted: derived.isVideoMuted,
        });

        this.watchRemoteMediaStream(opts, sid, stream);
      });

      conversation.on('streamRemoved', (stream: Stream) => {
        if (this.disposed) return;
        const sid = String(stream.getId());
        this.removeRemoteStream(opts, sid);
      });

      conversation.on('remoteStreamUpdated', (ev: RemoteStreamUpdatedEvent) => {
        if (this.disposed || ev?.streamId === undefined) return;
        const sid = String(ev.streamId);
        const streamObj = this.remoteStreamObjects.get(sid);
        const raw = streamObj?.getData();
        const liveTracks = raw?.getVideoTracks?.() ?? [];
        const hasLiveUnmutedTrack = liveTracks.some(
          (t) => t.readyState === 'live' && t.enabled && !t.muted
        );

        const explicitRemoteMute =
          ev.video === false || Boolean(ev.videoMuted) || Boolean(ev.videoSilent);
        const explicitRemoteUnmute =
          ev.video === true && ev.videoMuted === false && ev.videoSilent === false;

        const nextHasVideo =
          typeof ev.video === 'boolean'
            ? ev.video || liveTracks.some((t) => t.readyState === 'live')
            : undefined;
        const nextIsVideoMuted = explicitRemoteMute
          ? true
          : explicitRemoteUnmute || hasLiveUnmutedTrack
            ? false
            : undefined;

        this.patchRemoteTiles(opts, {
          streamId: sid,
          hasVideo: nextHasVideo,
          hasAudio: typeof ev.audio === 'boolean' ? ev.audio : undefined,
          isAudioMuted:
            ev.audioMuted !== undefined || ev.audioSilent !== undefined
              ? Boolean(ev.audioMuted || ev.audioSilent)
              : undefined,
          isVideoMuted: nextIsVideoMuted,
        });
      });

      conversation.on('localStreamUpdated', (ev: LocalStreamUpdatedEvent) => {
        if (this.disposed || !this.localStream) return;
        const raw = this.localStream.getData() ?? null;
        const hasVid = hasLiveVideoTracks(raw);
        const isCamEnabled =
          hasVid &&
          raw.getVideoTracks().some((t) => t.enabled) &&
          !ev?.videoMuted &&
          this.desiredCameraOn;
        const isMicMutedNow =
          Boolean(ev?.audioMuted) ||
          !(raw?.getAudioTracks().some((t) => t.enabled) ?? true);

        opts.onLocalTrackStateChange?.({
          hasVideo: hasVid,
          isCameraOn: isCamEnabled,
          isMicMuted: isMicMutedNow,
          audioOnlyFallback: this.audioOnlyFallback,
        });
      });

      conversation.on('error', (convErr: unknown) => {
        if (this.disposed) return;
        const parsed = classifyApiRtcError(convErr);
        opts.onError(parsed.message, parsed.code);
      });

      await conversation.join();
      if (this.disposed) {
        await conversation.leave().catch(() => {});
        return;
      }

      // Subscribe to any streams already present in the room when join resolved
      if (typeof conversation.getAvailableStreamList === 'function') {
        const available = conversation.getAvailableStreamList() || [];
        for (const info of available) {
          if (info?.isRemote) {
            subscribeRemoteStreamId(info.streamId);
          }
        }
      }

      try {
        await conversation.publish(captured.stream, {
          audioOnly: captured.audioOnlyFallback || !hasLiveVideoTracks(rawLocalMedia),
        });
      } catch (pubErr) {
        const parsed = classifyApiRtcError(pubErr);
        opts.onPhaseChange('error', parsed.message);
        opts.onError(
          `Failed to publish your camera/microphone stream: ${parsed.message}`,
          'VIDEO_PUBLISH_FAILED'
        );
        return;
      }

      this.reconnectAttempts = 0;
      opts.onPhaseChange('connected', 'Connected');
    } catch (err) {
      if (this.disposed) return;
      const parsed = classifyApiRtcError(err);
      opts.onPhaseChange('error', parsed.message);
      opts.onError(parsed.message, parsed.code);
    }
  }

  private watchRemoteMediaStream(
    opts: ApiRtcConnectCallbacks,
    streamId: string,
    stream: Stream
  ): void {
    this.remoteStreamCleanups.get(streamId)?.();
    const mediaStream = stream.getData();
    if (!mediaStream) return;

    const trackedTrackCleanups = new Map<MediaStreamTrack, () => void>();

    const syncFromStream = () => {
      if (this.disposed) return;
      const existing = this.remoteTiles.find((t) => t.streamId === streamId);
      const derived = deriveRemoteStreamMediaState(stream, existing);
      this.patchRemoteTiles(opts, {
        streamId,
        mediaStream: derived.mediaStream,
        hasVideo: derived.hasVideo,
        hasAudio: derived.hasAudio,
        isAudioMuted: derived.isAudioMuted,
        isVideoMuted: derived.isVideoMuted,
      });
    };

    const bindTrack = (track: MediaStreamTrack) => {
      if (trackedTrackCleanups.has(track)) return;
      const onTrackChange = () => syncFromStream();
      track.addEventListener('mute', onTrackChange);
      track.addEventListener('unmute', onTrackChange);
      track.addEventListener('ended', onTrackChange);
      trackedTrackCleanups.set(track, () => {
        track.removeEventListener('mute', onTrackChange);
        track.removeEventListener('unmute', onTrackChange);
        track.removeEventListener('ended', onTrackChange);
      });
    };

    const onAddTrack = (ev: MediaStreamTrackEvent) => {
      if (ev.track) bindTrack(ev.track);
      syncFromStream();
    };
    const onRemoveTrack = (ev: MediaStreamTrackEvent) => {
      if (ev.track) {
        trackedTrackCleanups.get(ev.track)?.();
        trackedTrackCleanups.delete(ev.track);
      }
      syncFromStream();
    };

    mediaStream.getTracks().forEach(bindTrack);
    mediaStream.addEventListener('addtrack', onAddTrack);
    mediaStream.addEventListener('removetrack', onRemoveTrack);

    this.remoteStreamCleanups.set(streamId, () => {
      mediaStream.removeEventListener('addtrack', onAddTrack);
      mediaStream.removeEventListener('removetrack', onRemoveTrack);
      trackedTrackCleanups.forEach((fn) => fn());
      trackedTrackCleanups.clear();
    });
  }

  private patchRemoteTiles(
    opts: ApiRtcConnectCallbacks,
    patch: Parameters<typeof mergeRemoteTilePatch>[1]
  ): void {
    this.remoteTiles = mergeRemoteTilePatch(this.remoteTiles, patch);
    opts.onRemoteTilesChange(this.remoteTiles);
  }

  private removeRemoteStream(opts: ApiRtcConnectCallbacks, streamId: string): void {
    this.remoteStreamCleanups.get(streamId)?.();
    this.remoteStreamCleanups.delete(streamId);
    this.remoteStreamObjects.delete(streamId);
    this.subscribedOrPendingIds.delete(streamId);
    const prevLen = this.remoteTiles.length;
    this.remoteTiles = this.remoteTiles.filter((t) => t.streamId !== streamId);
    if (this.remoteTiles.length !== prevLen) {
      opts.onRemoteTilesChange(this.remoteTiles);
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.activeOpts) return;
    if (this.reconnectAttempts >= 3) {
      this.activeOpts.onPhaseChange('error', 'Call disconnected after multiple reconnect attempts.');
      this.activeOpts.onError(
        'Unable to restore the ApiRTC video call after connection loss.',
        'APIRTC_RECONNECT_EXHAUSTED'
      );
      return;
    }
    this.reconnectAttempts += 1;
    const delayMs = this.reconnectAttempts * 1500;
    this.activeOpts.onPhaseChange(
      'reconnecting',
      `Reconnecting to call (${this.reconnectAttempts}/3)...`
    );
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = window.setTimeout(async () => {
      if (this.disposed || !this.activeOpts) return;
      const opts = this.activeOpts;
      await this.teardownTransportOnly();
      opts.onRemoteTilesChange([]);
      await this.connectInternal(opts);
    }, delayMs);
  }

  public async setMicMuted(muted: boolean): Promise<boolean> {
    this.desiredMicMuted = muted;
    if (!this.localStream) return true;
    try {
      if (muted) {
        await this.localStream.disableAudio(true);
      } else {
        await this.localStream.enableAudio(true);
      }
      return true;
    } catch {
      if (muted) {
        this.localStream.muteAudio();
      } else {
        this.localStream.unmuteAudio();
      }
      this.localStream
        .getData()
        ?.getAudioTracks()
        .forEach((t) => {
          t.enabled = !muted;
        });
      return true;
    }
  }

  public async setCameraEnabled(enabled: boolean): Promise<boolean> {
    const opts = this.activeOpts;
    if (!this.localStream) return false;

    const rawMedia = this.localStream.getData();
    const hasVideoTrack = hasLiveVideoTracks(rawMedia);

    // Turning OFF camera: disable ONLY video tracks while keeping audio active
    if (!enabled) {
      this.desiredCameraOn = false;
      if (hasVideoTrack) {
        try {
          await this.localStream.disableVideo(true);
        } catch {
          this.localStream.muteVideo();
        }
        rawMedia?.getVideoTracks().forEach((t) => {
          t.enabled = false;
        });
      }
      opts?.onLocalTrackStateChange?.({
        hasVideo: hasVideoTrack,
        isCameraOn: false,
        isMicMuted: this.desiredMicMuted,
        audioOnlyFallback: this.audioOnlyFallback,
      });
      return true;
    }

    // Turning ON camera when a live video track already exists
    if (hasVideoTrack) {
      this.desiredCameraOn = true;
      try {
        await this.localStream.enableVideo(true);
      } catch {
        this.localStream.unmuteVideo();
      }
      rawMedia?.getVideoTracks().forEach((t) => {
        t.enabled = true;
      });
      this.audioOnlyFallback = false;
      opts?.onLocalStreamReady(rawMedia ?? null, false);
      opts?.onLocalTrackStateChange?.({
        hasVideo: true,
        isCameraOn: true,
        isMicMuted: this.desiredMicMuted,
        audioOnlyFallback: false,
      });
      return true;
    }

    // Started without a video track (audio-only fallback or ended track): attempt to acquire & publish a fresh camera+mic stream
    if (!this.ua || !this.conversation || !opts) {
      return false;
    }

    this.desiredCameraOn = true;
    try {
      const upgraded = await this.captureLocalStreamWithDiagnostics(this.ua, opts, true);
      if (this.disposed) {
        releaseApiRtcStreamSafely(upgraded.stream);
        return false;
      }

      if (upgraded.audioOnlyFallback || !hasLiveVideoTracks(upgraded.stream.getData())) {
        // Camera is still unavailable; release duplicate mic stream and keep existing audio call intact
        releaseApiRtcStreamSafely(upgraded.stream);
        this.audioOnlyFallback = true;
        opts.onLocalTrackStateChange?.({
          hasVideo: false,
          isCameraOn: false,
          isMicMuted: this.desiredMicMuted,
          audioOnlyFallback: true,
        });
        return false;
      }

      const oldStream = this.localStream;
      const newStream = upgraded.stream;

      // Replace published stream cleanly without dropping the room session
      const convCall = this.conversation.getConversationCall?.(oldStream);
      if (convCall && typeof convCall.replacePublishedStream === 'function') {
        await convCall.replacePublishedStream(null as unknown as Stream, {
          getStream: () => Promise.resolve(newStream),
        });
      } else {
        try {
          this.conversation.unpublish(oldStream);
        } catch {
          // Ignore unpublish failure before republish
        }
        await this.conversation.publish(newStream, { audioOnly: false });
      }

      releaseApiRtcStreamSafely(oldStream);
      this.localStream = newStream;
      this.audioOnlyFallback = false;
      if (this.desiredMicMuted) {
        await this.setMicMuted(true);
      }

      const newRaw = newStream.getData() ?? null;
      opts.onLocalStreamReady(newRaw, false);
      opts.onLocalTrackStateChange?.({
        hasVideo: true,
        isCameraOn: true,
        isMicMuted: this.desiredMicMuted,
        audioOnlyFallback: false,
      });
      return true;
    } catch (err) {
      const parsed = classifyApiRtcError(err);
      opts.onError(parsed.message, parsed.code);
      return false;
    }
  }

  private async teardownTransportOnly(): Promise<void> {
    const conv = this.conversation;
    const stream = this.localStream;
    const sess = this.session as (Session & { id?: string | null; token?: string | null }) | null;
    const ua = this.ua as (UserAgent & { currentSession?: Session | null }) | null;
    this.conversation = null;
    this.localStream = null;
    this.session = null;
    this.ua = null;
    this.remoteTiles = [];
    this.remoteStreamObjects.clear();
    this.subscribedOrPendingIds.clear();
    this.remoteStreamCleanups.forEach((cleanup) => cleanup());
    this.remoteStreamCleanups.clear();

    try {
      if (conv && stream) {
        conv.unpublish(stream);
      }
    } catch {
      // Ignore cleanup errors
    }
    try {
      if (conv) {
        await conv.leave();
      }
    } catch {
      // Ignore cleanup errors
    }
    releaseApiRtcStreamSafely(stream);
    try {
      if (
        sess &&
        ((sess.id !== null && sess.id !== undefined) ||
          (sess.token !== null && sess.token !== undefined))
      ) {
        await sess.disconnect();
      }
    } catch {
      // Ignore cleanup errors
    }
    if (ua && ua.currentSession === sess) {
      ua.currentSession = null;
    }
  }

  public async disconnect(): Promise<void> {
    this.disposed = true;
    this.activeOpts = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.teardownTransportOnly();
  }
}

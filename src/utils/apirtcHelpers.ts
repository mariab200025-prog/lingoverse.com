import type { RemoteVideoTile } from '../types';

const PLACEHOLDER_KEY_RE = /^(?:MY_|YOUR_|REPLACE_|<|example|placeholder)/i;

export interface ApiRtcSdkLike {
  UserAgent?: new (opts: { uri?: string }) => unknown;
  webRTCCompliant?: boolean;
  ERROR_INVALID_CREDENTIALS?: number;
  ERROR_UNAUTHORIZED?: number;
  ERROR_NETWORK_UNAVAILABLE?: number;
  ERROR_SERVER_UNAVAILABLE?: number;
  ERROR_TIMED_OUT?: number;
  ERROR_NOT_ALLOWED?: number;
  ERROR_REGISTRATION_URI_INVALID?: number;
  default?: ApiRtcSdkLike;
  [key: string]: unknown;
}

export interface MediaCapabilitySnapshot {
  isSecureContext: boolean;
  hostname: string;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  videoInputCount?: number;
  audioInputCount?: number;
}

export interface VideoConstraintAttempt {
  label: string;
  video: MediaTrackConstraints | boolean;
}

export interface RemoteTilePatch {
  streamId: string;
  contactId?: string;
  contactName?: string;
  mediaStream?: MediaStream | null;
  hasVideo?: boolean;
  hasAudio?: boolean;
  isAudioMuted?: boolean;
  isVideoMuted?: boolean;
}

export function sanitizeApiRtcKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_KEY_RE.test(trimmed)) return '';
  return trimmed;
}

export function resolveApiRtcSdk<T extends ApiRtcSdkLike>(
  imported: unknown,
  globalFallback?: unknown
): T | null {
  const seen = new Set<unknown>();
  const rawCandidates = [
    imported,
    (imported as ApiRtcSdkLike | undefined)?.default,
    globalFallback,
    (globalFallback as ApiRtcSdkLike | undefined)?.default,
  ];
  const candidates: ApiRtcSdkLike[] = [];
  for (const cand of rawCandidates) {
    if (cand && typeof cand === 'object' && !seen.has(cand)) {
      seen.add(cand);
      candidates.push(cand as ApiRtcSdkLike);
    }
  }

  if (candidates.length === 0) return null;

  // Prefer the actual ApiRTC runtime object that exposes UserAgent AND SDK runtime constants/flags
  // (Vite CJS interop wraps module 1060 so UserAgent sits on namespace while webRTCCompliant/ERROR_* sit on .default / window.apiRTC)
  const complete = candidates.find(
    (c) =>
      typeof c.UserAgent === 'function' &&
      (typeof c.webRTCCompliant === 'boolean' || typeof c.ERROR_INVALID_CREDENTIALS === 'number')
  );
  if (complete) return complete as T;

  const withUserAgent = candidates.find((c) => typeof c.UserAgent === 'function');
  const withRuntime = candidates.find(
    (c) => typeof c.webRTCCompliant === 'boolean' || typeof c.ERROR_INVALID_CREDENTIALS === 'number'
  );

  if (withUserAgent && withRuntime && withUserAgent !== withRuntime) {
    return Object.assign({}, withRuntime, withUserAgent) as T;
  }

  return (withUserAgent ?? withRuntime ?? candidates[0]) as T;
}

export function isWebRtcSupported(
  sdk: Pick<ApiRtcSdkLike, 'webRTCCompliant'> | null | undefined,
  hasBrowserWebRtcApis?: boolean
): boolean {
  if (typeof sdk?.webRTCCompliant === 'boolean') {
    return sdk.webRTCCompliant;
  }
  if (typeof hasBrowserWebRtcApis === 'boolean') {
    return hasBrowserWebRtcApis;
  }
  return (
    typeof RTCPeerConnection !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices)
  );
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

export function checkMediaEnvironment(
  snapshot: MediaCapabilitySnapshot
): { ok: true } | { ok: false; code: string; message: string } {
  if (!snapshot.isSecureContext && !isLoopbackHostname(snapshot.hostname)) {
    return {
      ok: false,
      code: 'MEDIA_INSECURE_CONTEXT',
      message:
        'Camera and microphone access require HTTPS (or localhost). Open LingoWorld AI over HTTPS to stream video.',
    };
  }
  if (!snapshot.hasMediaDevices || !snapshot.hasGetUserMedia) {
    return {
      ok: false,
      code: 'WEBRTC_UNSUPPORTED',
      message:
        'This browser or embedded window does not expose camera/microphone media APIs (navigator.mediaDevices.getUserMedia).',
    };
  }
  if (typeof snapshot.videoInputCount === 'number' && snapshot.videoInputCount === 0) {
    return {
      ok: false,
      code: 'MEDIA_DEVICE_NOT_FOUND',
      message:
        'No camera device was detected on this computer. Connect or enable a camera to share video.',
    };
  }
  return { ok: true };
}

export function buildLocalVideoConstraintAttempts(
  preferredVideoDeviceId?: string
): VideoConstraintAttempt[] {
  const attempts: VideoConstraintAttempt[] = [
    {
      label: 'preferred-hd-front',
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 960 },
        height: { ideal: 540 },
      },
    },
    {
      label: 'generic-video',
      video: true,
    },
  ];
  if (preferredVideoDeviceId && preferredVideoDeviceId.trim()) {
    attempts.push({
      label: 'explicit-device',
      video: { deviceId: { ideal: preferredVideoDeviceId.trim() } },
    });
  }
  return attempts;
}

export function isRetryableCameraConstraintError(err: unknown): boolean {
  const raw = err as { name?: string; message?: string; error?: { name?: string; message?: string } } | undefined;
  const name = raw?.name || raw?.error?.name || '';
  const msg = raw?.message || raw?.error?.message || (typeof err === 'string' ? err : '');
  return (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    name === 'AbortError' ||
    /overconstrained|constraint/i.test(msg)
  );
}

export function hasLiveVideoTracks(stream: MediaStream | null | undefined): boolean {
  if (!stream || typeof stream.getVideoTracks !== 'function') return false;
  return stream.getVideoTracks().some((t) => t.readyState === 'live');
}

export function mergeRemoteTilePatch(
  current: RemoteVideoTile[],
  patch: RemoteTilePatch
): RemoteVideoTile[] {
  const idx = current.findIndex((t) => t.streamId === patch.streamId);
  if (idx === -1) {
    const nextTile: RemoteVideoTile = {
      streamId: patch.streamId,
      contactId: patch.contactId || patch.streamId,
      contactName: patch.contactName || 'Partner',
      mediaStream: patch.mediaStream ?? null,
      hasVideo: Boolean(patch.hasVideo),
      hasAudio: Boolean(patch.hasAudio),
      isAudioMuted: Boolean(patch.isAudioMuted),
      isVideoMuted: Boolean(patch.isVideoMuted),
    };
    return [...current, nextTile];
  }

  const prev = current[idx];
  const updated: RemoteVideoTile = {
    streamId: prev.streamId,
    contactId: patch.contactId ?? prev.contactId,
    contactName: patch.contactName ?? prev.contactName,
    mediaStream: patch.mediaStream !== undefined ? patch.mediaStream : prev.mediaStream,
    hasVideo: patch.hasVideo !== undefined ? patch.hasVideo : prev.hasVideo,
    hasAudio: patch.hasAudio !== undefined ? patch.hasAudio : prev.hasAudio,
    isAudioMuted: patch.isAudioMuted !== undefined ? patch.isAudioMuted : prev.isAudioMuted,
    isVideoMuted: patch.isVideoMuted !== undefined ? patch.isVideoMuted : prev.isVideoMuted,
  };

  const next = current.slice();
  next[idx] = updated;
  return next;
}

export function redactApiRtcTokens(text: string): string {
  return text
    .replace(/\b(?:apiKey|apzkey):[A-Za-z0-9._-]+/gi, 'apiKey:[redacted]')
    .replace(/([?&](?:apiKey|apikey|token)=)[^&\s]+/gi, '$1[redacted]');
}

export function classifyApiRtcErrorWithSdk(
  err: unknown,
  sdk?: Pick<
    ApiRtcSdkLike,
    | 'ERROR_INVALID_CREDENTIALS'
    | 'ERROR_UNAUTHORIZED'
    | 'ERROR_NETWORK_UNAVAILABLE'
    | 'ERROR_SERVER_UNAVAILABLE'
    | 'ERROR_TIMED_OUT'
    | 'ERROR_NOT_ALLOWED'
    | 'ERROR_REGISTRATION_URI_INVALID'
  > | null
): { message: string; code: string } {
  const rawErr = err as
    | {
        name?: string;
        message?: string;
        code?: number | string;
        error?: { message?: string; name?: string };
      }
    | undefined;
  const name = rawErr?.name || rawErr?.error?.name || '';
  const msg = redactApiRtcTokens(
    rawErr?.message || rawErr?.error?.message || (err ? String(err) : '')
  );
  const codeNum = typeof rawErr?.code === 'number' ? rawErr.code : null;
  const codeStr = typeof rawErr?.code === 'string' ? rawErr.code : '';

  if (codeStr === 'MEDIA_INSECURE_CONTEXT' || name === 'SecurityError' || /only secure origins|https is required/i.test(msg)) {
    return {
      code: 'MEDIA_INSECURE_CONTEXT',
      message:
        'Camera and microphone access require HTTPS (or localhost). Open LingoWorld AI over HTTPS to stream video.',
    };
  }
  if (
    err === 'timeout' ||
    codeStr === 'MEDIA_PROMPT_TIMEOUT' ||
    /^timeout$/i.test(msg.trim())
  ) {
    return {
      code: 'MEDIA_PROMPT_TIMEOUT',
      message:
        'Camera access timed out waiting for permission or hardware startup. Allow camera access in your browser address bar and try again.',
    };
  }
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission denied|not allowed by user|dismissed/i.test(msg)
  ) {
    return {
      code: 'MEDIA_PERMISSION_DENIED',
      message:
        'Camera or microphone permission was denied. Allow camera & mic access in your browser address bar, then try again.',
    };
  }
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    codeStr === 'MEDIA_DEVICE_NOT_FOUND' ||
    /requested device not found|no camera/i.test(msg)
  ) {
    return {
      code: 'MEDIA_DEVICE_NOT_FOUND',
      message:
        'No camera or microphone was detected on this device. Connect a working camera/mic and try again.',
    };
  }
  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    /could not start video source|device in use|hardware error/i.test(msg)
  ) {
    return {
      code: 'MEDIA_DEVICE_BUSY',
      message:
        'Your camera or microphone is currently in use by another application or browser tab. Close the other app and retry.',
    };
  }
  if (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    /overconstrained/i.test(msg)
  ) {
    return {
      code: 'MEDIA_OVERCONSTRAINED',
      message:
        'Your camera rejected the requested resolution or facing mode. Try switching cameras or rejoining the room.',
    };
  }

  const invalidCredCode = sdk?.ERROR_INVALID_CREDENTIALS;
  const unauthorizedCode = sdk?.ERROR_UNAUTHORIZED;
  const notAllowedCode = sdk?.ERROR_NOT_ALLOWED;
  const regUriInvalidCode = sdk?.ERROR_REGISTRATION_URI_INVALID;

  if (
    (invalidCredCode !== undefined && codeNum === invalidCredCode) ||
    (unauthorizedCode !== undefined && codeNum === unauthorizedCode) ||
    (notAllowedCode !== undefined && codeNum === notAllowedCode) ||
    (regUriInvalidCode !== undefined && codeNum === regUriInvalidCode) ||
    /unauthori[sz]ed|not\s*authori[sz]ed|invalid.*api\s*key|invalid.*credentials|domain|origin|referer|forbidden|not\s*allowed/i.test(
      msg
    )
  ) {
    return {
      code: 'APIRTC_AUTH_OR_DOMAIN_ERROR',
      message:
        'ApiRTC rejected this session. Confirm VITE_APIRTC_API_KEY is valid and that this website domain is authorized in the ApiRTC developer portal.',
    };
  }

  const netUnavailCode = sdk?.ERROR_NETWORK_UNAVAILABLE;
  const serverUnavailCode = sdk?.ERROR_SERVER_UNAVAILABLE;
  const timedOutCode = sdk?.ERROR_TIMED_OUT;

  if (
    (netUnavailCode !== undefined && codeNum === netUnavailCode) ||
    (serverUnavailCode !== undefined && codeNum === serverUnavailCode) ||
    (timedOutCode !== undefined && codeNum === timedOutCode)
  ) {
    return {
      code: 'APIRTC_NETWORK_ERROR',
      message: 'Lost connection to the ApiRTC media network. Attempting to reconnect...',
    };
  }

  return {
    code: codeStr || 'APIRTC_CALL_ERROR',
    message: msg || 'Video call connection failed. Please try again.',
  };
}

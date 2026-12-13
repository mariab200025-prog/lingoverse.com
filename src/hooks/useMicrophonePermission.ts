import { useCallback, useEffect, useRef, useState } from 'react';

export type MicPermissionStatus =
  | 'checking'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'insecure_context';

export interface MicDeviceOption {
  deviceId: string;
  label: string;
}

export interface UseMicrophonePermissionResult {
  status: MicPermissionStatus;
  error: string | null;
  devices: MicDeviceOption[];
  activeStream: MediaStream | null;
  isRequesting: boolean;
  requestMicrophone: (deviceId?: string) => Promise<MediaStream | null>;
  releaseMicrophone: () => void;
  refreshDevices: () => Promise<void>;
  clearError: () => void;
}

function mapMediaError(err: unknown): { status: MicPermissionStatus; message: string } {
  const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name || '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        status: 'denied',
        message:
          'Microphone access was blocked. Click the lock or camera icon in your browser address bar, set Microphone to Allow, and try again.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        status: 'unavailable',
        message:
          'No microphone device was detected on this system. Connect a microphone or headset, or use the text composer below to practice with live AI audio.',
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        status: 'prompt',
        message:
          'Your microphone appears busy in another app or tab. Close other video/voice apps and try again.',
      };
    case 'OverconstrainedError':
      return {
        status: 'prompt',
        message:
          'The selected microphone device is unavailable. Switching back to your default system microphone.',
      };
    case 'SecurityError':
      return {
        status: 'insecure_context',
        message:
          'Microphone access requires a secure HTTPS connection (or localhost).',
      };
    default:
      return {
        status: 'prompt',
        message:
          err instanceof Error && err.message
            ? `Could not open microphone: ${err.message}`
            : 'Unable to access your microphone. Please check browser permissions.',
      };
  }
}

export function useMicrophonePermission(): UseMicrophonePermissionResult {
  const [status, setStatus] = useState<MicPermissionStatus>('checking');
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MicDeviceOption[]>([]);
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${idx + 1}`,
        }));
      setDevices(inputs);
    } catch {
      // Ignore enumerate failure before permission grant
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.isSecureContext) {
      setStatus('insecure_context');
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setStatus('unavailable');
      return;
    }

    let cancelled = false;
    let permissionStatus: PermissionStatus | null = null;

    const probe = async () => {
      try {
        if (navigator.permissions && typeof navigator.permissions.query === 'function') {
          permissionStatus = await navigator.permissions.query({
            name: 'microphone' as PermissionName,
          });
          if (cancelled) return;
          setStatus(permissionStatus.state as MicPermissionStatus);
          permissionStatus.onchange = () => {
            if (!cancelled && permissionStatus) {
              setStatus(permissionStatus.state as MicPermissionStatus);
              if (permissionStatus.state === 'granted') {
                setError(null);
                void refreshDevices();
              }
            }
          };
        } else {
          setStatus('prompt');
        }
      } catch {
        // Safari/Firefox may reject 'microphone' permission query; default cleanly to prompt
        if (!cancelled) setStatus('prompt');
      }
      await refreshDevices();
    };

    void probe();

    const handleDeviceChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      cancelled = true;
      if (permissionStatus) permissionStatus.onchange = null;
      navigator.mediaDevices.removeEventListener?.('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  const releaseMicrophone = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
      setActiveStream(null);
    }
  }, []);

  useEffect(() => {
    return () => {
      releaseMicrophone();
    };
  }, [releaseMicrophone]);

  const requestMicrophone = useCallback(
    async (deviceId?: string): Promise<MediaStream | null> => {
      if (typeof window === 'undefined' || !window.isSecureContext) {
        setStatus('insecure_context');
        setError('Microphone access requires HTTPS or localhost.');
        return null;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable');
        setError('This browser does not expose MediaDevices microphone capture.');
        return null;
      }

      setIsRequesting(true);
      setError(null);

      try {
        // Reuse live tracks if already open and same device
        if (streamRef.current) {
          const tracks = streamRef.current.getAudioTracks();
          const stillLive = tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
          const currentDevice = tracks[0]?.getSettings?.().deviceId;
          if (stillLive && (!deviceId || deviceId === 'default' || currentDevice === deviceId)) {
            setStatus('granted');
            setIsRequesting(false);
            return streamRef.current;
          }
          releaseMicrophone();
        }

        const audioConstraint: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
        };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
        } catch (err) {
          // If chosen deviceId vanished, retry with default device once
          if (err instanceof DOMException && err.name === 'OverconstrainedError' && deviceId) {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
              video: false,
            });
          } else {
            throw err;
          }
        }

        streamRef.current = stream;
        setActiveStream(stream);
        setStatus('granted');
        await refreshDevices();
        setIsRequesting(false);
        return stream;
      } catch (err) {
        const mapped = mapMediaError(err);
        setStatus(mapped.status);
        setError(mapped.message);
        setIsRequesting(false);
        return null;
      }
    },
    [refreshDevices, releaseMicrophone]
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    status,
    error,
    devices,
    activeStream,
    isRequesting,
    requestMicrophone,
    releaseMicrophone,
    refreshDevices,
    clearError,
  };
}

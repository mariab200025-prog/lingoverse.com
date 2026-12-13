import { useCallback, useEffect, useRef, useState } from 'react';
import {
  binFrequencySpectrum,
  computeRmsFromByteTimeDomain,
  createInitialVadState,
  rmsToDbfs,
  stepVadState,
  type VadState,
} from '../utils/vadMath';
import {
  computeVisemesFromSpectrum,
  estimateVisemeForCharacter,
  SILENT_VISEMES,
  type LipSyncVisemes,
} from '../utils/lipSyncEngine';

export interface VoiceTelemetrySnapshot {
  rms: number;
  dbfs: number;
  isVoiceActive: boolean;
  silenceProgress: number; // 0..1 progress to auto-send cutoff
  effectiveThreshold: number;
  noiseFloor: number;
}

export interface UseVoiceActivityMonitorOptions {
  micStream: MediaStream | null;
  micActive: boolean;
  playbackAnalyser: AnalyserNode | null;
  playbackActive: boolean;
  /** Currently spoken tutor text (used solely for phoneme estimation when browser SpeechSynthesis fallback has no AnalyserNode) */
  spokenTextFallback?: string;
  vadThreshold: number;
  silenceHoldMs: number;
  barCount?: number;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
}

export interface UseVoiceActivityMonitorResult {
  /** High-frequency mutable ref read directly by Canvas/WebGL at 60fps (no React re-render overhead) */
  barsRef: React.MutableRefObject<number[]>;
  rmsRef: React.MutableRefObject<number>;
  /** Real-time FFT spectral formant lip-sync viseme targets for the 3D AI tutor */
  visemesRef: React.MutableRefObject<LipSyncVisemes>;
  /** Discrete voice active state (only updates React when boolean flips, never 12Hz!) */
  isVoiceActive: boolean;
  /** External store subscription for fine-grained HUD meter updates without parent re-renders */
  subscribeTelemetry: (listener: () => void) => () => void;
  getTelemetry: () => VoiceTelemetrySnapshot;
}

const INITIAL_TELEMETRY: VoiceTelemetrySnapshot = {
  rms: 0,
  dbfs: -60,
  isVoiceActive: false,
  silenceProgress: 0,
  effectiveThreshold: 0.028,
  noiseFloor: 0.006,
};

function resetVisemesInPlace(target: LipSyncVisemes, isRealAudioFft: boolean): void {
  target.jawOpen = 0;
  target.mouthWide = 0;
  target.mouthRound = 0;
  target.upperLipLift = 0;
  target.funnel = 0;
  target.energy = 0;
  target.dominantViseme = 'sil';
  target.isRealAudioFft = isRealAudioFft;
}

export function useVoiceActivityMonitor(
  options: UseVoiceActivityMonitorOptions
): UseVoiceActivityMonitorResult {
  const barCount = options.barCount ?? 48;
  const barsRef = useRef<number[]>(new Array(barCount).fill(0));
  const tempBarsRef = useRef<number[]>(new Array(barCount).fill(0));
  const rmsRef = useRef<number>(0);
  const visemesRef = useRef<LipSyncVisemes>({ ...SILENT_VISEMES });
  const playbackStartMsRef = useRef<number>(0);

  // Store latest telemetry outside parent React state so 12.5Hz meter ticks never re-render LiveSpeakingRoom
  const telemetryRef = useRef<VoiceTelemetrySnapshot>(INITIAL_TELEMETRY);
  const listenersRef = useRef<Set<() => void>>(new Set());
  const [isVoiceActive, setIsVoiceActive] = useState(false);

  const vadStateRef = useRef<VadState>(createInitialVadState());
  const micCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const optsRef = useRef(options);
  optsRef.current = options;

  const subscribeTelemetry = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getTelemetry = useCallback(() => telemetryRef.current, []);

  const publishTelemetry = useCallback((next: VoiceTelemetrySnapshot) => {
    telemetryRef.current = next;
    setIsVoiceActive((prev) => (prev === next.isVoiceActive ? prev : next.isVoiceActive));
    for (const listener of listenersRef.current) {
      listener();
    }
  }, []);

  // Bind microphone MediaStream into a dedicated Web Audio AnalyserNode
  useEffect(() => {
    const stream = options.micStream;
    if (!stream || !options.micActive) {
      if (micSourceRef.current) {
        try {
          micSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        micSourceRef.current = null;
      }
      micAnalyserRef.current = null;
      if (micCtxRef.current && micCtxRef.current.state !== 'closed') {
        void micCtxRef.current.close();
        micCtxRef.current = null;
      }
      vadStateRef.current = createInitialVadState();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.65;
    const source = ctx.createMediaStreamSource(stream);
    source.connect(analyser);

    micCtxRef.current = ctx;
    micAnalyserRef.current = analyser;
    micSourceRef.current = source;

    return () => {
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      micSourceRef.current = null;
      micAnalyserRef.current = null;
      if (ctx.state !== 'closed') {
        void ctx.close();
      }
      micCtxRef.current = null;
    };
  }, [options.micStream, options.micActive]);

  // Continuous analysis loop feeding barsRef & fine-grained telemetry store (paused when tab hidden)
  useEffect(() => {
    let rafId = 0;
    let lastHudUpdate = 0;
    const shouldAnalyze = options.micActive || options.playbackActive;

    if (!shouldAnalyze) {
      barsRef.current.fill(0);
      rmsRef.current = 0;
      resetVisemesInPlace(visemesRef.current, false);
      const prev = telemetryRef.current;
      if (
        prev.rms !== 0 ||
        prev.isVoiceActive ||
        prev.silenceProgress !== 0 ||
        prev.effectiveThreshold !== options.vadThreshold
      ) {
        publishTelemetry({
          ...INITIAL_TELEMETRY,
          effectiveThreshold: options.vadThreshold,
        });
      }
      return;
    }

    if (options.playbackActive) {
      playbackStartMsRef.current = performance.now();
    }

    let timeBytes: Uint8Array<ArrayBuffer> | null = null;
    let freqBytes: Uint8Array<ArrayBuffer> | null = null;
    let active = true;

    const tick = (now: number) => {
      if (!active) return;
      if (document.hidden) {
        rafId = 0;
        return;
      }

      const {
        micActive,
        playbackActive,
        playbackAnalyser,
        vadThreshold,
        silenceHoldMs,
        onSpeechStart,
        onSpeechEnd,
      } = optsRef.current;

      const activeAnalyser =
        playbackActive && playbackAnalyser
          ? playbackAnalyser
          : micActive && micAnalyserRef.current
            ? micAnalyserRef.current
            : null;

      if (activeAnalyser) {
        if (!timeBytes || timeBytes.length !== activeAnalyser.fftSize) {
          timeBytes = new Uint8Array(activeAnalyser.fftSize);
        }
        if (!freqBytes || freqBytes.length !== activeAnalyser.frequencyBinCount) {
          freqBytes = new Uint8Array(activeAnalyser.frequencyBinCount);
        }
        activeAnalyser.getByteTimeDomainData(timeBytes);
        activeAnalyser.getByteFrequencyData(freqBytes);

        const rawRms = computeRmsFromByteTimeDomain(timeBytes);
        const binned = binFrequencySpectrum(freqBytes, barCount, 0.58, tempBarsRef.current);

        // Smooth bars directly in-place to avoid garbage collection spikes
        const targetBars = barsRef.current;
        for (let i = 0; i < barCount; i += 1) {
          const next = binned[i] ?? 0;
          targetBars[i] = targetBars[i] * 0.45 + next * 0.55;
        }

        if (micActive && !playbackActive) {
          resetVisemesInPlace(visemesRef.current, true);
          const step = stepVadState(vadStateRef.current, rawRms, now, {
            threshold: vadThreshold,
            activationFrames: 3,
            silenceHoldMs,
            smoothingAlpha: 0.4,
          });
          vadStateRef.current = step.next;
          rmsRef.current = step.next.smoothedRms;

          if (step.speechJustStarted) onSpeechStart?.();
          if (step.speechJustEnded) onSpeechEnd?.();

          if (now - lastHudUpdate >= 80) {
            lastHudUpdate = now;
            publishTelemetry({
              rms: step.next.smoothedRms,
              dbfs: rmsToDbfs(step.next.smoothedRms),
              isVoiceActive: step.next.isSpeaking,
              silenceProgress: step.silenceProgress,
              effectiveThreshold: step.effectiveThreshold,
              noiseFloor: step.next.noiseFloor,
            });
          }
        } else {
          // Playback active mode: drive both meter AND 3D tutor lip-sync from REAL Web Audio FFT
          rmsRef.current = rmsRef.current * 0.45 + rawRms * 0.55;
          const sr = activeAnalyser.context?.sampleRate || 24000;
          visemesRef.current = computeVisemesFromSpectrum(
            freqBytes,
            rawRms,
            sr,
            activeAnalyser.fftSize
          );
          if (now - lastHudUpdate >= 80) {
            lastHudUpdate = now;
            publishTelemetry({
              rms: rmsRef.current,
              dbfs: rmsToDbfs(rmsRef.current),
              isVoiceActive: rmsRef.current > 0.012,
              silenceProgress: 0,
              effectiveThreshold: vadThreshold,
              noiseFloor: 0.005,
            });
          }
        }
      } else {
        // Browser SpeechSynthesis fallback cannot expose an AnalyserNode for security;
        // derive honest character-class phonetic visemes paced across the spoken text.
        const t = now * 0.006;
        const text = optsRef.current.spokenTextFallback || '';
        if (playbackActive && text.length > 0) {
          const elapsedSec = Math.max(0, (now - playbackStartMsRef.current) / 1000);
          const charsPerSec = 13.5;
          const idx = Math.floor(elapsedSec * charsPerSec) % text.length;
          const ch = text[idx] || '';
          const est = estimateVisemeForCharacter(ch, 0.78);
          visemesRef.current = est;
          rmsRef.current = est.energy * 0.24;
        } else {
          resetVisemesInPlace(visemesRef.current, false);
          rmsRef.current = 0;
        }
        for (let i = 0; i < barCount; i += 1) {
          const phase = i * 0.31;
          const wave = playbackActive
            ? Math.max(0.04, visemesRef.current.energy * Math.abs(Math.sin(t * 1.4 + phase)) * 0.65)
            : 0;
          barsRef.current[i] = barsRef.current[i] * 0.6 + wave * 0.4;
        }
        if (now - lastHudUpdate >= 100) {
          lastHudUpdate = now;
          publishTelemetry({
            rms: rmsRef.current,
            dbfs: rmsToDbfs(rmsRef.current),
            isVoiceActive: playbackActive && visemesRef.current.energy > 0.08,
            silenceProgress: 0,
            effectiveThreshold: vadThreshold,
            noiseFloor: 0.005,
          });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      if (!document.hidden && active && rafId === 0) {
        lastHudUpdate = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [options.micActive, options.playbackActive, options.vadThreshold, barCount, publishTelemetry]);

  return {
    barsRef,
    rmsRef,
    visemesRef,
    isVoiceActive,
    subscribeTelemetry,
    getTelemetry,
  };
}

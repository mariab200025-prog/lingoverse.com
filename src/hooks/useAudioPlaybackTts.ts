import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchTtsWavArrayBuffer, streamTtsPcm } from '../services/apiClient';
import { pcm16LeBytesToFloat32 } from '../utils/vadMath';
import type { GeminiVoiceName, SpeakingPace, TtsEngineMode } from '../types';

export interface SpeakOptions {
  text: string;
  bcp47: string;
  targetLangName: string;
  engine: TtsEngineMode;
  voice: GeminiVoiceName;
  pace: SpeakingPace;
  allowBrowserFallback?: boolean;
  onEnd?: () => void;
}

export interface SpeakResult {
  engineUsed: TtsEngineMode | null;
  firstAudioMs: number | null;
  warning: string | null;
}

export interface UseAudioPlaybackTtsResult {
  isSpeaking: boolean;
  isBuffering: boolean;
  isMuted: boolean;
  activeEngine: TtsEngineMode | null;
  playbackAnalyser: AnalyserNode | null;
  lastError: string | null;
  unlock: () => void;
  speak: (options: SpeakOptions) => Promise<SpeakResult>;
  stop: () => void;
  toggleMute: () => void;
  setMuted: (muted: boolean) => void;
  clearError: () => void;
}

export function useAudioPlaybackTts(): UseAudioPlaybackTtsResult {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMutedState] = useState(false);
  const [activeEngine, setActiveEngine] = useState<TtsEngineMode | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [playbackAnalyser, setPlaybackAnalyser] = useState<AnalyserNode | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const abortCtrlRef = useRef<AbortController | null>(null);
  const sessionTokenRef = useRef(0);
  const mutedRef = useRef(false);

  const ensureAudioGraph = useCallback(async (): Promise<{
    ctx: AudioContext;
    gain: GainNode;
    analyser: AnalyserNode;
  }> => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = mutedRef.current ? 0 : 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      gain.connect(analyser);
      analyser.connect(ctx.destination);

      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      analyserRef.current = analyser;
      setPlaybackAnalyser(analyser);
    }
    if (audioCtxRef.current.state === 'suspended') {
      // Never hang indefinitely if browser autoplay policy or headless audio backend keeps context suspended
      await Promise.race([
        audioCtxRef.current.resume().catch(() => {}),
        new Promise<void>((r) => window.setTimeout(r, 400)),
      ]);
    }
    return {
      ctx: audioCtxRef.current,
      gain: gainNodeRef.current!,
      analyser: analyserRef.current!,
    };
  }, []);

  const unlock = useCallback(() => {
    if (typeof window === 'undefined') return;
    void ensureAudioGraph().catch(() => {});
  }, [ensureAudioGraph]);

  const stop = useCallback(() => {
    sessionTokenRef.current += 1;
    if (abortCtrlRef.current) {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
    }
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already ended source
      }
    }
    activeSourcesRef.current.clear();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsBuffering(false);
    setIsSpeaking(false);
    setActiveEngine(null);
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    mutedRef.current = muted;
    setIsMutedState(muted);
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(muted ? 0 : 1, audioCtxRef.current.currentTime, 0.02);
    }
    if (muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted(!mutedRef.current);
  }, [setMuted]);

  const speakViaBrowser = useCallback(
    (text: string, bcp47: string, pace: SpeakingPace, token: number, onEnd?: () => void): Promise<boolean> => {
      return new Promise((resolve) => {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          resolve(false);
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = bcp47;
          utterance.rate = pace === 'slow' ? 0.78 : pace === 'brisk' ? 1.12 : 0.96;
          utterance.volume = mutedRef.current ? 0 : 1;

          const voices = window.speechSynthesis.getVoices();
          const base = bcp47.split('-')[0].toLowerCase();
          const matched =
            voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase()) ||
            voices.find((v) => v.lang.toLowerCase().startsWith(`${base}-`) || v.lang.toLowerCase() === base);
          if (matched) utterance.voice = matched;

          utterance.onstart = () => {
            if (sessionTokenRef.current !== token) return;
            setIsBuffering(false);
            setIsSpeaking(true);
            setActiveEngine('browser');
          };
          utterance.onend = () => {
            if (sessionTokenRef.current !== token) return;
            setIsSpeaking(false);
            setActiveEngine(null);
            onEnd?.();
            resolve(true);
          };
          utterance.onerror = () => {
            if (sessionTokenRef.current !== token) return;
            setIsBuffering(false);
            setIsSpeaking(false);
            setActiveEngine(null);
            resolve(false);
          };

          window.speechSynthesis.speak(utterance);
        } catch {
          resolve(false);
        }
      });
    },
    []
  );

  const speak = useCallback(
    async (options: SpeakOptions): Promise<SpeakResult> => {
      stop();
      const trimmed = options.text.trim();
      if (!trimmed) return { engineUsed: null, firstAudioMs: null, warning: null };

      const token = sessionTokenRef.current;
      const startedAt = performance.now();
      setLastError(null);

      if (options.engine === 'browser') {
        setIsBuffering(true);
        const ok = await speakViaBrowser(trimmed, options.bcp47, options.pace, token, options.onEnd);
        if (!ok && sessionTokenRef.current === token) {
          setLastError('Browser SpeechSynthesis could not play audio for this language.');
          setIsBuffering(false);
          return { engineUsed: null, firstAudioMs: null, warning: 'Browser speech unavailable.' };
        }
        return {
          engineUsed: 'browser',
          firstAudioMs: Math.round(performance.now() - startedAt),
          warning: null,
        };
      }

      const controller = new AbortController();
      abortCtrlRef.current = controller;
      setIsBuffering(true);
      setActiveEngine(options.engine);

      try {
        const { ctx, gain } = await ensureAudioGraph();
        if (sessionTokenRef.current !== token) {
          return { engineUsed: null, firstAudioMs: null, warning: null };
        }

        if (options.engine === 'gemini-stream') {
          let sampleRate = 24000;
          let nextStartTime = ctx.currentTime + 0.04;
          let firstAudioMs: number | null = null;
          let leftoverByte: Uint8Array | null = null;
          let streamDone = false;

          await new Promise<void>((resolve, reject) => {
            const checkFinished = () => {
              if (streamDone && activeSourcesRef.current.size === 0) {
                if (sessionTokenRef.current === token) {
                  setIsBuffering(false);
                  setIsSpeaking(false);
                  setActiveEngine(null);
                  options.onEnd?.();
                }
                resolve();
              }
            };

            streamTtsPcm(
              {
                text: trimmed,
                voice: options.voice,
                pace: options.pace,
                targetLang: options.targetLangName,
              },
              {
                onMeta: (meta) => {
                  if (meta.sampleRate > 0) sampleRate = meta.sampleRate;
                },
                onPcmChunk: (chunkBytes) => {
                  if (sessionTokenRef.current !== token) return;
                  let combined = chunkBytes;
                  if (leftoverByte) {
                    combined = new Uint8Array(leftoverByte.length + chunkBytes.length);
                    combined.set(leftoverByte, 0);
                    combined.set(chunkBytes, leftoverByte.length);
                    leftoverByte = null;
                  }
                  if (combined.byteLength % 2 === 1) {
                    leftoverByte = combined.slice(combined.byteLength - 1);
                    combined = combined.slice(0, combined.byteLength - 1);
                  }
                  if (combined.byteLength < 2) return;

                  const floatSamples = pcm16LeBytesToFloat32(combined);
                  const buffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
                  buffer.getChannelData(0).set(floatSamples);

                  const source = ctx.createBufferSource();
                  source.buffer = buffer;
                  source.connect(gain);

                  const scheduleAt = Math.max(nextStartTime, ctx.currentTime + 0.015);
                  nextStartTime = scheduleAt + buffer.duration;

                  activeSourcesRef.current.add(source);
                  source.onended = () => {
                    activeSourcesRef.current.delete(source);
                    try {
                      source.disconnect();
                    } catch {
                      // ignore
                    }
                    checkFinished();
                  };

                  if (firstAudioMs === null) {
                    firstAudioMs = Math.round(performance.now() - startedAt);
                    setIsBuffering(false);
                    setIsSpeaking(true);
                  }
                  source.start(scheduleAt);
                },
                onDone: () => {
                  streamDone = true;
                  checkFinished();
                },
              },
              controller.signal
            ).catch(reject);
          });

          return { engineUsed: 'gemini-stream', firstAudioMs, warning: null };
        }

        // Unary WAV TTS via /api/tts
        const wavBytes = await fetchTtsWavArrayBuffer(
          {
            text: trimmed,
            voice: options.voice,
            pace: options.pace,
            targetLang: options.targetLangName,
          },
          controller.signal
        );
        if (sessionTokenRef.current !== token) {
          return { engineUsed: null, firstAudioMs: null, warning: null };
        }

        const audioBuffer = await ctx.decodeAudioData(wavBytes.slice(0));
        const firstAudioMs = Math.round(performance.now() - startedAt);
        setIsBuffering(false);
        setIsSpeaking(true);

        await new Promise<void>((resolve) => {
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(gain);
          activeSourcesRef.current.add(source);
          source.onended = () => {
            activeSourcesRef.current.delete(source);
            try {
              source.disconnect();
            } catch {
              // ignore
            }
            if (sessionTokenRef.current === token) {
              setIsSpeaking(false);
              setActiveEngine(null);
              options.onEnd?.();
            }
            resolve();
          };
          source.start();
        });

        return { engineUsed: 'gemini-wav', firstAudioMs, warning: null };
      } catch (err) {
        if (controller.signal.aborted || sessionTokenRef.current !== token) {
          return { engineUsed: null, firstAudioMs: null, warning: null };
        }
        const message = err instanceof Error ? err.message : 'Neural TTS failed.';
        setIsBuffering(false);
        setIsSpeaking(false);
        setActiveEngine(null);

        if (options.allowBrowserFallback !== false && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const warn = `Neural TTS unavailable (${message}). Played using browser SpeechSynthesis instead.`;
          setLastError(warn);
          const ok = await speakViaBrowser(trimmed, options.bcp47, options.pace, token, options.onEnd);
          if (ok) {
            return {
              engineUsed: 'browser',
              firstAudioMs: Math.round(performance.now() - startedAt),
              warning: warn,
            };
          }
        }

        setLastError(message);
        options.onEnd?.();
        return { engineUsed: null, firstAudioMs: null, warning: message };
      }
    },
    [ensureAudioGraph, speakViaBrowser, stop]
  );

  useEffect(() => {
    return () => {
      stop();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
    };
  }, [stop]);

  const clearError = useCallback(() => setLastError(null), []);

  return {
    isSpeaking,
    isBuffering,
    isMuted,
    activeEngine,
    playbackAnalyser,
    lastError,
    unlock,
    speak,
    stop,
    toggleMute,
    setMuted,
    clearError,
  };
}

/**
 * Pure math utilities for Voice Activity Detection (VAD) and frequency spectrum binning.
 * Kept free of DOM/WebAudio globals so it can be unit-tested deterministically.
 */

export interface VadState {
  isSpeaking: boolean;
  activeFrames: number;
  lastVoiceTimestamp: number | null;
  speechStartedAt: number | null;
  noiseFloor: number;
  smoothedRms: number;
}

export interface VadConfig {
  threshold: number; // Base RMS energy threshold (e.g., 0.025)
  activationFrames: number; // Consecutive frames above threshold to enter speaking state
  silenceHoldMs: number; // How long below threshold before marking speech ended
  smoothingAlpha: number; // Exponential moving average factor (0..1)
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  threshold: 0.028,
  activationFrames: 3,
  silenceHoldMs: 1400,
  smoothingAlpha: 0.35,
};

export function createInitialVadState(): VadState {
  return {
    isSpeaking: false,
    activeFrames: 0,
    lastVoiceTimestamp: null,
    speechStartedAt: null,
    noiseFloor: 0.006,
    smoothedRms: 0,
  };
}

/**
 * Compute normalized Root Mean Square (RMS) energy from time-domain PCM samples (-1..1).
 */
export function computeRmsFromFloatSamples(samples: ArrayLike<number>): number {
  const len = samples.length;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / len);
}

/**
 * Compute normalized RMS energy (0..1) from AnalyserNode Uint8 time-domain bytes (0..255, centered at 128).
 */
export function computeRmsFromByteTimeDomain(bytes: ArrayLike<number>): number {
  const len = bytes.length;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const centered = (bytes[i] - 128) / 128;
    sumSq += centered * centered;
  }
  return Math.sqrt(sumSq / len);
}

/**
 * Convert RMS amplitude (0..1) to decibels full scale (clamped to -60..0 dBFS).
 */
export function rmsToDbfs(rms: number): number {
  if (rms <= 0.001) return -60;
  const db = 20 * Math.log10(Math.min(1, rms));
  return Math.max(-60, Math.round(db));
}

/**
 * Advance the hysteresis VAD state machine by one analysis frame.
 */
export function stepVadState(
  prev: VadState,
  rawRms: number,
  nowMs: number,
  config: VadConfig = DEFAULT_VAD_CONFIG
): {
  next: VadState;
  speechJustStarted: boolean;
  speechJustEnded: boolean;
  silenceProgress: number; // 0..1 progress toward auto-send silence cutoff
  effectiveThreshold: number;
} {
  const alpha = Math.max(0.05, Math.min(0.95, config.smoothingAlpha));
  const smoothedRms = prev.smoothedRms * (1 - alpha) + rawRms * alpha;

  // Slowly adapt noise floor when not actively speaking
  const noiseFloor = prev.isSpeaking
    ? prev.noiseFloor
    : prev.noiseFloor * 0.96 + Math.min(rawRms, config.threshold * 0.85) * 0.04;

  const effectiveThreshold = Math.max(config.threshold, noiseFloor * 1.9);
  const above = smoothedRms >= effectiveThreshold;

  let isSpeaking = prev.isSpeaking;
  let activeFrames = above ? prev.activeFrames + 1 : 0;
  let lastVoiceTimestamp = above ? nowMs : prev.lastVoiceTimestamp;
  let speechStartedAt = prev.speechStartedAt;
  let speechJustStarted = false;
  let speechJustEnded = false;
  let silenceProgress = 0;

  if (!prev.isSpeaking) {
    if (activeFrames >= config.activationFrames) {
      isSpeaking = true;
      speechJustStarted = true;
      speechStartedAt = nowMs;
      lastVoiceTimestamp = nowMs;
    }
  } else {
    if (above) {
      lastVoiceTimestamp = nowMs;
      silenceProgress = 0;
    } else if (lastVoiceTimestamp !== null) {
      const elapsed = Math.max(0, nowMs - lastVoiceTimestamp);
      silenceProgress = Math.min(1, elapsed / Math.max(200, config.silenceHoldMs));
      if (elapsed >= config.silenceHoldMs) {
        isSpeaking = false;
        speechJustEnded = true;
        activeFrames = 0;
        speechStartedAt = null;
        silenceProgress = 0;
      }
    }
  }

  return {
    next: {
      isSpeaking,
      activeFrames,
      lastVoiceTimestamp,
      speechStartedAt,
      noiseFloor,
      smoothedRms,
    },
    speechJustStarted,
    speechJustEnded,
    silenceProgress,
    effectiveThreshold,
  };
}

/**
 * Downsample raw FFT byte bins (0..255) into a clean array of normalized bar heights (0..1)
 * focusing on human voice frequency ranges (~80Hz to ~4.5kHz).
 */
export function binFrequencySpectrum(
  freqBytes: ArrayLike<number>,
  barCount: number,
  usableRatio = 0.55,
  out?: number[]
): number[] {
  if (barCount <= 0) {
    if (out) out.length = 0;
    return out ?? [];
  }
  const bars: number[] = out ?? new Array(barCount);
  if (bars.length !== barCount) bars.length = barCount;

  const total = freqBytes.length;
  if (total === 0) {
    bars.fill(0);
    return bars;
  }

  const usable = Math.max(barCount, Math.floor(total * usableRatio));
  const clampedUsable = Math.min(total, usable);
  const step = clampedUsable / barCount;

  for (let i = 0; i < barCount; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.min(total, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = start; j < end; j += 1) {
      sum += freqBytes[j];
    }
    bars[i] = Math.min(1, Math.max(0, sum / ((end - start) * 255)));
  }

  return bars;
}

/**
 * Convert Int16 little-endian PCM bytes into normalized Float32 audio samples (-1..1).
 */
export function pcm16LeBytesToFloat32(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true);
    out[i] = int16 < 0 ? int16 / 32768 : int16 / 32767;
  }
  return out;
}

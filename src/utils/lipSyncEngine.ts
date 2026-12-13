/**
 * Real-time audio-driven lip synchronization (3-band formant + fricative FFT analysis)
 * and state-based 3D tutor animation kinematics.
 *
 * Pure TypeScript module (zero DOM/WebGL imports) so every calculation is deterministic
 * and unit-testable with node:test.
 */

export type TutorExpression =
  | 'friendly'
  | 'explaining'
  | 'encouraging'
  | 'curious'
  | 'thoughtful';

export type TutorAnimationState =
  | 'idle'
  | 'listening'
  | 'recording_clip'
  | 'transcribing'
  | 'thinking'
  | 'buffering_tts'
  | 'speaking'
  | 'paused'
  | 'error';

export type DominantViseme = 'sil' | 'aa' | 'ee' | 'oo' | 'fv';

export interface LipSyncVisemes {
  /** Primary lower-jaw drop (0..1), driven by F1 open-vowel energy & voicing */
  jawOpen: number;
  /** Horizontal mouth corner pull / spread (0..1), driven by F2 front-vowel energy */
  mouthWide: number;
  /** Lip rounding / protrusion (0..1), driven by low-frequency fundamental / back vowels */
  mouthRound: number;
  /** Upper lip lift & dental aperture (0..1), driven by high-frequency fricatives */
  upperLipLift: number;
  /** Subtle lip funnel shape for rounded mid vowels (0..1) */
  funnel: number;
  /** Overall normalized speech energy (0..1) */
  energy: number;
  /** True when derived from real Web Audio AnalyserNode FFT; false during browser TTS fallback */
  isRealAudioFft: boolean;
  /** Coarse dominant phonetic shape for telemetry & optional GLB morph mapping */
  dominantViseme: DominantViseme;
}

export const SILENT_VISEMES: LipSyncVisemes = {
  jawOpen: 0,
  mouthWide: 0,
  mouthRound: 0,
  upperLipLift: 0,
  funnel: 0,
  energy: 0,
  isRealAudioFft: false,
  dominantViseme: 'sil',
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Average normalized magnitude (0..1) of FFT byte bins covering [minHz, maxHz].
 */
function bandAverage(
  freqBytes: Uint8Array,
  sampleRate: number,
  fftSize: number,
  minHz: number,
  maxHz: number
): number {
  if (freqBytes.length === 0 || sampleRate <= 0 || fftSize <= 0) return 0;
  const hzPerBin = sampleRate / fftSize;
  const start = Math.max(0, Math.floor(minHz / hzPerBin));
  const end = Math.min(freqBytes.length - 1, Math.ceil(maxHz / hzPerBin));
  if (end < start) return 0;

  let sum = 0;
  let count = 0;
  for (let i = start; i <= end; i += 1) {
    sum += freqBytes[i] / 255;
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Compute continuous lip-sync viseme targets directly from real Web Audio FFT + RMS data.
 *
 * Acoustic formant mapping for human speech:
 * - Low band (85–420 Hz): Fundamental F0 & closed back vowels (/u/, /o/, /m/)
 * - F1 band (420–1050 Hz): Open jaw aperture (/a/, /ae/, /ɔ/)
 * - F2 band (1050–2600 Hz): Front vowel lip spread (/i/, /e/, /ɪ/)
 * - Fricative band (2600–6200 Hz): Sibilants & labiodentals (/s/, /f/, /v/, /ʃ/, /θ/)
 */
export function computeVisemesFromSpectrum(
  freqBytes: Uint8Array,
  rms: number,
  sampleRate = 24000,
  fftSize = 512
): LipSyncVisemes {
  const safeRms = Math.max(0, rms);
  // Gate out quiet line noise so lips rest closed between words & sentences
  const noiseGate = 0.011;
  if (safeRms <= noiseGate || freqBytes.length === 0) {
    return { ...SILENT_VISEMES, isRealAudioFft: true };
  }

  const normRms = clamp01((safeRms - noiseGate) / 0.16);
  const lowBand = bandAverage(freqBytes, sampleRate, fftSize, 85, 420);
  const f1Band = bandAverage(freqBytes, sampleRate, fftSize, 420, 1050);
  const f2Band = bandAverage(freqBytes, sampleRate, fftSize, 1050, 2600);
  const highBand = bandAverage(freqBytes, sampleRate, fftSize, 2600, 6200);

  const spectralSum = lowBand + f1Band + f2Band + highBand + 0.0001;
  const f1Share = f1Band / spectralSum;
  const f2Share = f2Band / spectralSum;
  const lowShare = lowBand / spectralSum;
  const highShare = highBand / spectralSum;

  // Fricatives gently close the jaw slightly while lifting the upper lip
  const fricativeClose = clamp01((highShare - 0.24) * 1.9);
  const rawJaw = (normRms * 0.62 + f1Band * 0.72 + lowBand * 0.2) * (1 - fricativeClose * 0.55);
  const jawOpen = clamp01(Math.pow(clamp01(rawJaw), 0.92));

  // Front vowels spread corners horizontally
  const mouthWide = clamp01((f2Band * 0.75 + Math.max(0, f2Share - 0.22) * 1.6) * Math.min(1, normRms * 1.45));

  // Back/rounded vowels dominate low band relative to F2 spread
  const roundBias = Math.max(0, lowShare - f2Share * 0.75);
  const mouthRound = clamp01((lowBand * 0.52 + roundBias * 1.4) * Math.min(1, normRms * 1.35) * (1 - mouthWide * 0.55));

  const funnel = clamp01(mouthRound * 0.75 + jawOpen * 0.2 * (1 - mouthWide));
  const upperLipLift = clamp01((highBand * 0.85 + Math.max(0, highShare - 0.18) * 1.5) * Math.min(1, normRms * 1.6));

  let dominantViseme: DominantViseme = 'sil';
  if (jawOpen < 0.09 && upperLipLift < 0.12 && mouthRound < 0.12) {
    dominantViseme = 'sil';
  } else if (upperLipLift > 0.36 && highShare > 0.32 && jawOpen < 0.45) {
    dominantViseme = 'fv';
  } else if (mouthWide > 0.35 && f2Share > f1Share * 0.92) {
    dominantViseme = 'ee';
  } else if (mouthRound > 0.34 && lowShare > f1Share * 1.05) {
    dominantViseme = 'oo';
  } else {
    dominantViseme = 'aa';
  }

  return {
    jawOpen,
    mouthWide,
    mouthRound,
    upperLipLift,
    funnel,
    energy: normRms,
    isRealAudioFft: true,
    dominantViseme,
  };
}

/**
 * Character-class phonetic viseme estimator used ONLY when browser SpeechSynthesis
 * fallback plays audio (since browsers do not expose an AnalyserNode for SpeechSynthesis).
 */
export function estimateVisemeForCharacter(ch: string, intensity = 0.72): LipSyncVisemes {
  const c = ch.toLowerCase();
  const s = clamp01(intensity);
  if (!c || /[\s.,!?;:\-—()[\]"']/.test(c)) {
    return { ...SILENT_VISEMES, isRealAudioFft: false };
  }
  if (/[pbm]/.test(c)) {
    return {
      jawOpen: 0.04 * s,
      mouthWide: 0.08 * s,
      mouthRound: 0.1 * s,
      upperLipLift: 0.02,
      funnel: 0,
      energy: 0.22 * s,
      isRealAudioFft: false,
      dominantViseme: 'sil',
    };
  }
  if (/[fvszcʃθ]/.test(c)) {
    return {
      jawOpen: 0.16 * s,
      mouthWide: 0.28 * s,
      mouthRound: 0.06 * s,
      upperLipLift: 0.56 * s,
      funnel: 0.04,
      energy: 0.45 * s,
      isRealAudioFft: false,
      dominantViseme: 'fv',
    };
  }
  if (/[ouqwóúöüôû]/.test(c)) {
    return {
      jawOpen: 0.44 * s,
      mouthWide: 0.05 * s,
      mouthRound: 0.76 * s,
      upperLipLift: 0.08 * s,
      funnel: 0.68 * s,
      energy: 0.68 * s,
      isRealAudioFft: false,
      dominantViseme: 'oo',
    };
  }
  if (/[eiyéíêî]/.test(c)) {
    return {
      jawOpen: 0.34 * s,
      mouthWide: 0.74 * s,
      mouthRound: 0.06 * s,
      upperLipLift: 0.16 * s,
      funnel: 0.05,
      energy: 0.64 * s,
      isRealAudioFft: false,
      dominantViseme: 'ee',
    };
  }
  if (/[aáàâäāاآأع]/.test(c)) {
    return {
      jawOpen: 0.72 * s,
      mouthWide: 0.24 * s,
      mouthRound: 0.16 * s,
      upperLipLift: 0.14 * s,
      funnel: 0.15,
      energy: 0.78 * s,
      isRealAudioFft: false,
      dominantViseme: 'aa',
    };
  }
  // General consonants & non-Latin syllables (gentle moderate articulation)
  return {
    jawOpen: 0.28 * s,
    mouthWide: 0.26 * s,
    mouthRound: 0.2 * s,
    upperLipLift: 0.14 * s,
    funnel: 0.14 * s,
    energy: 0.48 * s,
    isRealAudioFft: false,
    dominantViseme: 'aa',
  };
}

/**
 * Asymmetric exponential damping (fast attack on speech onset, smooth crisp closure on release).
 * Mutates `out` in-place to guarantee zero GC allocations inside the 60fps render loop.
 */
export function dampVisemesInPlace(
  current: LipSyncVisemes,
  target: LipSyncVisemes,
  deltaSec: number
): void {
  const dt = Math.min(0.1, Math.max(0.001, deltaSec));
  const step = (cur: number, tgt: number, attackHz: number, releaseHz: number) => {
    const rate = tgt > cur ? attackHz : releaseHz;
    const alpha = 1 - Math.exp(-rate * dt);
    const next = cur + (tgt - cur) * alpha;
    return next < 0.004 && tgt === 0 ? 0 : next;
  };

  current.jawOpen = step(current.jawOpen, target.jawOpen, 26, 17);
  current.mouthWide = step(current.mouthWide, target.mouthWide, 20, 13);
  current.mouthRound = step(current.mouthRound, target.mouthRound, 20, 14);
  current.upperLipLift = step(current.upperLipLift, target.upperLipLift, 24, 16);
  current.funnel = step(current.funnel, target.funnel, 18, 13);
  current.energy = step(current.energy, target.energy, 22, 12);
  current.isRealAudioFft = target.isRealAudioFft;
  current.dominantViseme = target.dominantViseme;
}

/**
 * Natural human blinking curve (0 = open, 1 = fully closed).
 * Uses deterministic quasi-random intervals (2.6s–5.2s) with occasional quick double-blinks.
 */
export function evaluateBlinkWeight(elapsedSec: number): number {
  const cyclePeriod = 3.85;
  const cycleIndex = Math.floor(elapsedSec / cyclePeriod);
  const localT = elapsedSec - cycleIndex * cyclePeriod;
  // Deterministic jitter offset inside each cycle
  const jitter = ((Math.sin(cycleIndex * 12.9898) * 43758.5453) % 1 + 1) % 1;
  const blinkStart = 0.7 + jitter * 2.1;
  const blinkDur = 0.16;

  const evalPulse = (t: number, start: number, dur: number) => {
    const u = (t - start) / dur;
    if (u <= 0 || u >= 1) return 0;
    // Slightly faster close than open (natural eyelid kinematics)
    if (u < 0.42) {
      const p = u / 0.42;
      return p * p * (3 - 2 * p);
    }
    const p = 1 - (u - 0.42) / 0.58;
    return p * p * (3 - 2 * p);
  };

  let w = evalPulse(localT, blinkStart, blinkDur);
  // Occasional gentle double-blink every ~5th cycle
  if (cycleIndex % 5 === 2) {
    w = Math.max(w, evalPulse(localT, blinkStart + 0.24, 0.15) * 0.92);
  }
  return clamp01(w);
}

export interface AvatarPoseTargets {
  headPitch: number;
  headYaw: number;
  headRoll: number;
  torsoPitch: number;
  torsoYaw: number;
  torsoRoll: number;
  breathScale: number;
  smile: number;
  browRaiseLeft: number;
  browRaiseRight: number;
  browFurrow: number;
  eyeYaw: number;
  eyePitch: number;
  // Arm & hand joints (radians)
  leftShoulderPitch: number;
  leftShoulderRoll: number;
  leftShoulderYaw: number;
  leftElbowPitch: number;
  leftWristPitch: number;
  leftWristRoll: number;
  leftFingerCurl: number;
  rightShoulderPitch: number;
  rightShoulderRoll: number;
  rightShoulderYaw: number;
  rightElbowPitch: number;
  rightWristPitch: number;
  rightWristRoll: number;
  rightFingerCurl: number;
}

export function createNeutralPoseTargets(): AvatarPoseTargets {
  return {
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    torsoPitch: 0,
    torsoYaw: 0,
    torsoRoll: 0,
    breathScale: 1,
    smile: 0.26,
    browRaiseLeft: 0.05,
    browRaiseRight: 0.05,
    browFurrow: 0,
    eyeYaw: 0,
    eyePitch: 0,
    leftShoulderPitch: -0.22,
    leftShoulderRoll: 0.18,
    leftShoulderYaw: 0.12,
    leftElbowPitch: -0.95,
    leftWristPitch: 0.08,
    leftWristRoll: -0.2,
    leftFingerCurl: 0.34,
    rightShoulderPitch: -0.22,
    rightShoulderRoll: -0.18,
    rightShoulderYaw: -0.12,
    rightElbowPitch: -0.95,
    rightWristPitch: 0.08,
    rightWristRoll: 0.2,
    rightFingerCurl: 0.34,
  };
}

/**
 * Pure kinematic pose generator blending state (idle / listening / thinking / speaking / paused)
 * with semantic tutor expression (friendly / explaining / encouraging / curious / thoughtful)
 * and real-time voice energy (for speech-synchronized conversational beat gestures).
 */
export function computeAvatarPoseTargets(
  out: AvatarPoseTargets,
  params: {
    state: TutorAnimationState;
    expression: TutorExpression;
    elapsedSec: number;
    speechEnergy: number; // 0..1 from real playback or mic RMS
    pointerX: number; // -1..1
    pointerY: number; // -1..1
    reducedMotion?: boolean;
  }
): void {
  const { state, expression, elapsedSec: t, speechEnergy, pointerX, pointerY, reducedMotion } = params;
  const motion = reducedMotion ? 0.12 : 1;
  const e = clamp01(speechEnergy);

  // Subtle organic human breathing (~14 breaths/min)
  const breath = Math.sin(t * 1.48);
  out.breathScale = 1 + breath * 0.011 * motion;

  // Baseline seated posture (relaxed, welcoming, hands near desk)
  let headPitch = 0.02 + breath * 0.01 * motion;
  let headYaw = Math.sin(t * 0.37) * 0.035 * motion;
  let headRoll = Math.sin(t * 0.29 + 0.7) * 0.024 * motion;

  let torsoPitch = 0.01 + breath * 0.008 * motion;
  let torsoYaw = Math.sin(t * 0.23) * 0.018 * motion;
  let torsoRoll = Math.sin(t * 0.19 + 1.1) * 0.012 * motion;

  let smile = 0.28;
  let browRaiseL = 0.06;
  let browRaiseR = 0.06;
  let browFurrow = 0;

  let eyeYaw = pointerX * 0.12 + Math.sin(t * 0.61) * 0.025 * motion;
  let eyePitch = pointerY * 0.07 + Math.cos(t * 0.43) * 0.015 * motion;

  // Resting open arms angled naturally toward front desk surface
  let lSP = -0.34 + breath * 0.012 * motion;
  let lSR = 0.2;
  let lSY = 0.26;
  let lEP = -1.16;
  let lWP = 0.08;
  let lWR = -0.24;
  let lFC = 0.36;

  let rSP = -0.34 + breath * 0.012 * motion;
  let rSR = -0.2;
  let rSY = -0.26;
  let rEP = -1.16;
  let rWP = 0.08;
  let rWR = 0.24;
  let rFC = 0.36;

  if (state === 'listening' || state === 'recording_clip') {
    // Attentive lean-in, warm empathetic micro-nods when user voice energy rises
    const nodWave = Math.max(0, Math.sin(t * 2.15)) * (0.03 + e * 0.075) * motion;
    torsoPitch = 0.075 + breath * 0.008 * motion;
    headPitch = 0.03 + nodWave;
    headRoll = 0.075 + Math.sin(t * 0.55) * 0.02 * motion; // subtle attentive tilt
    headYaw = pointerX * 0.08 + Math.sin(t * 0.41) * 0.02 * motion;
    smile = 0.38 + e * 0.1;
    browRaiseL = 0.18 + e * 0.12;
    browRaiseR = 0.16 + e * 0.12;
    eyeYaw = pointerX * 0.08;
    eyePitch = 0.01;
    // Clasped/poised attentive desk posture
    lSP = -0.44;
    lSR = 0.16;
    lSY = 0.42;
    lEP = -1.28;
    lFC = 0.42;
    rSP = -0.44;
    rSR = -0.16;
    rSY = -0.42;
    rEP = -1.28;
    rFC = 0.42;
  } else if (state === 'thinking' || state === 'transcribing' || state === 'buffering_tts') {
    // Natural reflective teacher pose: slight upward/side glance, gentle right hand raised near chin
    torsoPitch = 0.03;
    torsoYaw = -0.04 * motion;
    headPitch = -0.075 + Math.sin(t * 0.85) * 0.018 * motion;
    headYaw = 0.11 + Math.sin(t * 0.48) * 0.03 * motion;
    headRoll = -0.065 * motion;
    smile = 0.12;
    browRaiseL = 0.22;
    browRaiseR = 0.04;
    browFurrow = 0.22;
    eyeYaw = 0.18 + Math.sin(t * 0.7) * 0.04 * motion;
    eyePitch = -0.13;

    // Right hand raised gently in thoughtful posture (not clipping the face)
    rSP = -0.78;
    rSR = -0.14;
    rSY = -0.46;
    rEP = -1.78 + Math.sin(t * 1.1) * 0.03 * motion;
    rWP = 0.18;
    rWR = 0.52;
    rFC = 0.48;
    // Left arm rests steady
    lSP = -0.38;
    lSY = 0.34;
    lEP = -1.22;
    lFC = 0.4;
  } else if (state === 'speaking') {
    // Conversational speech-coupled beats (driven by real voice energy `e`, never robotic loops)
    const beat1 = Math.sin(t * 2.4) * (0.4 + e * 0.95) * motion;
    const beat2 = Math.cos(t * 1.85 + 0.9) * (0.35 + e * 0.85) * motion;
    const accent = Math.sin(t * 3.7) * e * motion;

    torsoPitch = 0.045 + e * 0.025 * motion;
    torsoYaw = Math.sin(t * 0.72) * 0.04 * motion;
    headPitch = 0.015 + accent * 0.055 + Math.sin(t * 1.3) * 0.022 * motion;
    headYaw = Math.sin(t * 0.82) * 0.085 * motion + pointerX * 0.08;
    headRoll = Math.sin(t * 0.67 + 0.5) * 0.055 * motion;

    // Expression-specific facial & hand choreography
    if (expression === 'explaining') {
      // Clear two-handed open-palm teaching gestures for grammar explanations
      smile = 0.34;
      browRaiseL = 0.24 + e * 0.16;
      browRaiseR = 0.24 + e * 0.16;
      browFurrow = 0.05;

      lSP = -0.64 + beat1 * 0.12;
      lSR = 0.34 + e * 0.12;
      lSY = 0.24 + beat2 * 0.1;
      lEP = -1.42 + beat2 * 0.14;
      lWP = -0.14 + accent * 0.1;
      lWR = -0.72; // open palm turned gently upward
      lFC = 0.14;

      rSP = -0.68 - beat2 * 0.13;
      rSR = -0.36 - e * 0.12;
      rSY = -0.22 + beat1 * 0.1;
      rEP = -1.46 - beat1 * 0.15;
      rWP = -0.16 - accent * 0.1;
      rWR = 0.76; // open palm turned gently upward
      rFC = 0.12;
    } else if (expression === 'encouraging') {
      // Warm beaming praise expression, open welcoming right-hand gesture
      smile = 0.62;
      browRaiseL = 0.3 + e * 0.12;
      browRaiseR = 0.3 + e * 0.12;
      headRoll = 0.06 + Math.sin(t * 0.9) * 0.03 * motion;

      rSP = -0.62 + beat1 * 0.11;
      rSR = -0.34 - e * 0.1;
      rSY = -0.14;
      rEP = -1.36 + beat2 * 0.12;
      rWP = -0.18;
      rWR = 0.68;
      rFC = 0.14;

      lSP = -0.48 + beat2 * 0.07;
      lSR = 0.24;
      lSY = 0.24;
      lEP = -1.28 + beat1 * 0.08;
      lWR = -0.46;
      lFC = 0.22;
    } else if (expression === 'curious') {
      // Friendly follow-up question tilt + asymmetric eyebrow lift
      smile = 0.4;
      browRaiseL = 0.32 + e * 0.1;
      browRaiseR = 0.18 + e * 0.1;
      headRoll = 0.085 * motion;

      rSP = -0.58 + beat1 * 0.1;
      rSR = -0.3;
      rSY = -0.18;
      rEP = -1.4 + beat2 * 0.11;
      rWR = 0.64;
      rFC = 0.18;

      lSP = -0.4;
      lSR = 0.2;
      lSY = 0.3;
      lEP = -1.2;
      lFC = 0.3;
    } else if (expression === 'thoughtful') {
      smile = 0.22;
      browRaiseL = 0.16;
      browRaiseR = 0.1;
      browFurrow = 0.14;

      rSP = -0.58 + beat1 * 0.08;
      rSR = -0.24;
      rSY = -0.28;
      rEP = -1.45 + beat2 * 0.08;
      rWR = 0.48;
      rFC = 0.28;

      lSP = -0.42 + beat2 * 0.05;
      lSR = 0.22;
      lSY = 0.28;
      lEP = -1.22;
      lFC = 0.34;
    } else {
      // Natural warm conversational gestures (asymmetric right-lead with gentle left support)
      smile = 0.42;
      browRaiseL = 0.14 + e * 0.15;
      browRaiseR = 0.14 + e * 0.15;

      rSP = -0.58 + beat1 * 0.12;
      rSR = -0.3 - e * 0.09;
      rSY = -0.2 + beat2 * 0.09;
      rEP = -1.38 + beat2 * 0.14;
      rWP = -0.12 + accent * 0.08;
      rWR = 0.62;
      rFC = 0.18;

      lSP = -0.48 - beat2 * 0.09;
      lSR = 0.26 + e * 0.07;
      lSY = 0.24 + beat1 * 0.07;
      lEP = -1.3 - beat1 * 0.1;
      lWP = -0.06;
      lWR = -0.48;
      lFC = 0.24;
    }
  } else if (state === 'paused') {
    headPitch = 0.05;
    smile = 0.22;
    browRaiseL = 0.02;
    browRaiseR = 0.02;
  } else if (state === 'error') {
    headPitch = 0.04;
    headRoll = 0.05;
    smile = 0.08;
    browRaiseL = 0.14;
    browRaiseR = 0.14;
    browFurrow = 0.24;
  } else {
    // Idle: alive, attentive teacher following pointer subtly
    headYaw += pointerX * 0.14;
    headPitch += pointerY * 0.08;
    if (expression === 'encouraging') smile = 0.48;
    else if (expression === 'explaining') smile = 0.34;
    else smile = 0.32;
  }

  out.headPitch = headPitch;
  out.headYaw = headYaw;
  out.headRoll = headRoll;
  out.torsoPitch = torsoPitch;
  out.torsoYaw = torsoYaw;
  out.torsoRoll = torsoRoll;
  out.smile = smile;
  out.browRaiseLeft = browRaiseL;
  out.browRaiseRight = browRaiseR;
  out.browFurrow = browFurrow;
  out.eyeYaw = eyeYaw;
  out.eyePitch = eyePitch;

  out.leftShoulderPitch = lSP;
  out.leftShoulderRoll = lSR;
  out.leftShoulderYaw = lSY;
  out.leftElbowPitch = lEP;
  out.leftWristPitch = lWP;
  out.leftWristRoll = lWR;
  out.leftFingerCurl = lFC;

  out.rightShoulderPitch = rSP;
  out.rightShoulderRoll = rSR;
  out.rightShoulderYaw = rSY;
  out.rightElbowPitch = rEP;
  out.rightWristPitch = rWP;
  out.rightWristRoll = rWR;
  out.rightFingerCurl = rFC;
}

/**
 * Pure deterministic kinematics and 10-state animation controller for the
 * layered 2.5D articulated LingoBot Robot Tutor.
 *
 * Zero DOM/Canvas imports so every motion rule (YES nod, NO shake, zero mouth open
 * when silent, blinking curves, hand gesture modes) is unit-testable via node:test.
 */

import type { LipSyncVisemes } from './lipSyncEngine';

export type RobotTutorState =
  | 'IDLE'
  | 'LISTENING'
  | 'THINKING'
  | 'SPEAKING'
  | 'HAPPY'
  | 'CORRECT'
  | 'INCORRECT'
  | 'EXPLAINING'
  | 'GREETING'
  | 'GOODBYE';

export type RobotArmGestureMode =
  | 'rest'
  | 'explain'
  | 'wave'
  | 'thumbsUp'
  | 'reassure'
  | 'chinThink';

export type RobotGlowTone = 'cyan' | 'emerald' | 'amber' | 'violet';

export interface RobotRigPose {
  state: RobotTutorState;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  headBobY: number;
  torsoBreathY: number;
  torsoScaleY: number;
  eyeGazeX: number;
  eyeGazeY: number;
  blinkAmount: number;
  happyEyeCrinkle: number;
  browOffsetY: number;
  browTilt: number;
  mouthOpen: number;
  mouthWide: number;
  mouthRound: number;
  mouthSmile: number;
  rightArmMode: RobotArmGestureMode;
  rightArmRaise: number;
  rightArmWaveAngle: number;
  leftArmRaise: number;
  chestGlowIntensity: number;
  headphoneGlowIntensity: number;
  micGlowIntensity: number;
  glowTone: RobotGlowTone;
}

export const ALL_ROBOT_TUTOR_STATES: readonly RobotTutorState[] = [
  'IDLE',
  'LISTENING',
  'THINKING',
  'SPEAKING',
  'HAPPY',
  'CORRECT',
  'INCORRECT',
  'EXPLAINING',
  'GREETING',
  'GOODBYE',
] as const;

export function normalizeRobotTutorState(raw: unknown): RobotTutorState {
  if (typeof raw !== 'string') return 'IDLE';
  const upper = raw.trim().toUpperCase();
  if (ALL_ROBOT_TUTOR_STATES.includes(upper as RobotTutorState)) {
    return upper as RobotTutorState;
  }
  return 'IDLE';
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/**
 * Deterministic organic double-blink curve (0 = open, 1 = closed).
 */
export function evaluateRobotBlink(elapsedSec: number): number {
  const period = 3.6;
  const cycle = Math.floor(Math.max(0, elapsedSec) / period);
  const local = Math.max(0, elapsedSec) - cycle * period;
  const jitter = (((Math.sin(cycle * 19.37 + 1.1) * 43758.5453) % 1) + 1) % 1;
  const start = 0.55 + jitter * 1.9;
  const dur = 0.16;

  const pulse = (t: number, s: number, d: number) => {
    const u = (t - s) / d;
    if (u <= 0 || u >= 1) return 0;
    if (u < 0.4) {
      const p = u / 0.4;
      return p * p * (3 - 2 * p);
    }
    const p = 1 - (u - 0.4) / 0.6;
    return p * p * (3 - 2 * p);
  };

  let weight = pulse(local, start, dur);
  if (cycle % 4 === 2) {
    weight = Math.max(weight, pulse(local, start + 0.23, 0.14) * 0.94);
  }
  return clamp(weight, 0, 1);
}

/**
 * Compute full articulated 2.5D robot rig pose for a given timestamp and live audio state.
 * Guarantees mouthOpen === 0 whenever speech audio is inactive so the tutor never mouths silently.
 */
export function computeRobotRigPose(params: {
  state: RobotTutorState;
  elapsedSec: number;
  stateElapsedSec?: number;
  visemes?: LipSyncVisemes | null;
  isAudioSpeaking: boolean;
  micEnergy?: number;
  pointerX?: number;
  pointerY?: number;
  reducedMotion?: boolean;
}): RobotRigPose {
  const {
    state,
    elapsedSec: t,
    stateElapsedSec = elapsedSecOrDefault(params.elapsedSec, params.stateElapsedSec),
    visemes,
    isAudioSpeaking,
    micEnergy = 0,
    pointerX = 0,
    pointerY = 0,
    reducedMotion = false,
  } = params;

  const motion = reducedMotion ? 0.2 : 1;
  const px = clamp(pointerX, -1, 1);
  const py = clamp(pointerY, -1, 1);
  const speechEnergy = isAudioSpeaking ? clamp(visemes?.energy ?? 0.35, 0, 1) : 0;
  const voiceIn = clamp(micEnergy, 0, 1);

  const breath = Math.sin(t * 1.55);
  const torsoBreathY = breath * 2.8 * motion;
  const torsoScaleY = 1 + breath * 0.008 * motion;
  const blinkAmount = evaluateRobotBlink(t);

  let headPitch = breath * 0.014 * motion;
  let headYaw = Math.sin(t * 0.42) * 0.03 * motion + px * 0.04;
  let headRoll = Math.sin(t * 0.31 + 0.6) * 0.022 * motion;
  let headBobY = breath * 2.2 * motion;

  let eyeGazeX = clamp(px * 0.65 + Math.sin(t * 0.72) * 0.12 * motion, -1, 1);
  let eyeGazeY = clamp(py * 0.5 + Math.cos(t * 0.51) * 0.08 * motion, -1, 1);
  let happyEyeCrinkle = 0;
  let browOffsetY = 0;
  let browTilt = 0;

  let mouthSmile = 0.38;
  let rightArmMode: RobotArmGestureMode = 'rest';
  let rightArmRaise = 0.08 + breath * 0.03 * motion;
  let rightArmWaveAngle = 0;
  let leftArmRaise = 0.04;

  let chestGlowIntensity = 0.48 + (breath * 0.5 + 0.5) * 0.16;
  let headphoneGlowIntensity = 0.46 + (breath * 0.5 + 0.5) * 0.14;
  let micGlowIntensity = 0.35;
  let glowTone: RobotGlowTone = 'cyan';

  switch (state) {
    case 'GREETING': {
      // Enthusiastic wave + welcoming head tilt + bright smile
      const waveCycle = Math.sin(t * 7.2) * Math.exp(-Math.max(0, stateElapsedSec - 2.6) * 0.5);
      headRoll = (0.065 + Math.sin(t * 2.4) * 0.025) * motion;
      headPitch = -0.04 + Math.sin(t * 3.1) * 0.03 * motion;
      headBobY += -2.5 * motion;
      mouthSmile = 0.82;
      happyEyeCrinkle = 0.35;
      browOffsetY = -2.4;
      rightArmMode = 'wave';
      rightArmRaise = 0.92;
      rightArmWaveAngle = waveCycle * 0.42 * motion;
      leftArmRaise = 0.14;
      chestGlowIntensity = 0.85 + Math.sin(t * 4) * 0.15;
      headphoneGlowIntensity = 0.78;
      glowTone = 'cyan';
      break;
    }
    case 'GOODBYE': {
      const waveCycle = Math.sin(t * 6.4);
      headRoll = 0.055 * motion;
      headPitch = 0.04 + Math.sin(t * 2.2) * 0.035 * motion;
      mouthSmile = 0.72;
      happyEyeCrinkle = 0.25;
      browOffsetY = -1.8;
      rightArmMode = 'wave';
      rightArmRaise = 0.88;
      rightArmWaveAngle = waveCycle * 0.38 * motion;
      chestGlowIntensity = 0.7;
      headphoneGlowIntensity = 0.7;
      glowTone = 'cyan';
      break;
    }
    case 'LISTENING': {
      // Attentive lean-in, micro-nods synchronized to learner voice energy, glowing headphone & mic rings
      headRoll = 0.078 * motion;
      headPitch = 0.035 + Math.max(0, Math.sin(t * 2.3)) * (0.025 + voiceIn * 0.075) * motion;
      headYaw = px * 0.05;
      headBobY += (2 + voiceIn * 2.5) * motion;
      eyeGazeX = px * 0.35;
      eyeGazeY = py * 0.25;
      browOffsetY = -1.6 - voiceIn * 1.4;
      mouthSmile = 0.46 + voiceIn * 0.12;
      rightArmMode = 'explain';
      rightArmRaise = 0.22;
      leftArmRaise = 0.12;
      headphoneGlowIntensity = 0.88 + voiceIn * 0.45;
      micGlowIntensity = 0.78 + voiceIn * 0.55;
      chestGlowIntensity = 0.62 + voiceIn * 0.45;
      glowTone = 'cyan';
      break;
    }
    case 'THINKING': {
      // Reflective upward glance + subtle thinking tilt + pulsing violet-cyan processor core
      headYaw = 0.11 * motion;
      headRoll = -0.075 * motion;
      headPitch = -0.07 + Math.sin(t * 1.1) * 0.02 * motion;
      eyeGazeX = 0.48 + Math.sin(t * 0.9) * 0.12;
      eyeGazeY = -0.45;
      browOffsetY = -1.2;
      browTilt = 0.14;
      mouthSmile = 0.18;
      rightArmMode = 'chinThink';
      rightArmRaise = 0.68;
      chestGlowIntensity = 0.55 + (Math.sin(t * 5.2) * 0.5 + 0.5) * 0.55;
      headphoneGlowIntensity = 0.65 + (Math.cos(t * 4.6) * 0.5 + 0.5) * 0.35;
      glowTone = 'violet';
      break;
    }
    case 'CORRECT': {
      // Distinct YES nod (2-beat positive downward nod) + celebratory raised hand + bright emerald-cyan core
      const nodEnvelope = Math.exp(-Math.max(0, stateElapsedSec - 1.5) * 0.9);
      const yesNod = Math.sin(stateElapsedSec * 9.0) * 0.22 * nodEnvelope;
      headPitch = 0.06 + Math.max(-0.08, yesNod) * motion;
      headBobY += Math.sin(stateElapsedSec * 9.0) * 6.5 * nodEnvelope * motion;
      headYaw = 0.02 * motion;
      headRoll = 0.04 * motion;
      happyEyeCrinkle = 0.55;
      browOffsetY = -2.8;
      mouthSmile = 0.92;
      rightArmMode = 'thumbsUp';
      rightArmRaise = 0.86;
      leftArmRaise = 0.25;
      chestGlowIntensity = 1.18 + Math.sin(t * 6) * 0.18;
      headphoneGlowIntensity = 1.05;
      glowTone = 'emerald';
      break;
    }
    case 'INCORRECT': {
      // Gentle, warm NO head shake (never harsh/judgmental) + reassuring open-palm hand + warm amber pulse
      const shakeEnvelope = Math.exp(-Math.max(0, stateElapsedSec - 1.4) * 1.0);
      const noShake = Math.sin(stateElapsedSec * 10.5) * 0.24 * shakeEnvelope;
      headYaw = noShake * motion;
      headPitch = 0.035;
      headRoll = -0.05 * motion;
      browOffsetY = -0.8;
      browTilt = -0.18;
      mouthSmile = 0.15;
      rightArmMode = 'reassure';
      rightArmRaise = 0.56;
      rightArmWaveAngle = Math.sin(t * 3.4) * 0.08 * motion;
      chestGlowIntensity = 0.85 + Math.sin(t * 4.5) * 0.15;
      headphoneGlowIntensity = 0.72;
      glowTone = 'amber';
      break;
    }
    case 'HAPPY': {
      headRoll = Math.sin(t * 1.9) * 0.055 * motion;
      headBobY += Math.sin(t * 3.2) * 3.0 * motion;
      happyEyeCrinkle = 0.68;
      browOffsetY = -2.6;
      mouthSmile = 0.96;
      rightArmMode = 'thumbsUp';
      rightArmRaise = 0.76;
      leftArmRaise = 0.28;
      chestGlowIntensity = 1.05 + Math.sin(t * 5) * 0.2;
      headphoneGlowIntensity = 0.96;
      glowTone = 'emerald';
      break;
    }
    case 'EXPLAINING': {
      const beat = Math.sin(t * 2.8) * (0.35 + speechEnergy * 0.65) * motion;
      headPitch = 0.02 + Math.sin(t * 1.9) * 0.045 * motion;
      headYaw = Math.sin(t * 0.9) * 0.07 * motion + px * 0.03;
      headRoll = 0.045 + Math.cos(t * 1.1) * 0.03 * motion;
      browOffsetY = -1.9 - speechEnergy * 1.5;
      mouthSmile = 0.42;
      rightArmMode = 'explain';
      rightArmRaise = 0.62 + beat * 0.16;
      rightArmWaveAngle = beat * 0.14;
      leftArmRaise = 0.34 - beat * 0.08;
      chestGlowIntensity = 0.72 + speechEnergy * 0.48;
      headphoneGlowIntensity = 0.76 + speechEnergy * 0.35;
      glowTone = 'cyan';
      break;
    }
    case 'SPEAKING': {
      const beat = Math.sin(t * 2.6) * (0.3 + speechEnergy * 0.7) * motion;
      headPitch = Math.sin(t * 3.1) * (0.025 + speechEnergy * 0.05) * motion;
      headYaw = Math.sin(t * 0.95) * 0.075 * motion + px * 0.04;
      headRoll = Math.sin(t * 0.75 + 0.4) * 0.045 * motion;
      browOffsetY = -1.2 - speechEnergy * 1.8;
      mouthSmile = 0.5;
      rightArmMode = 'explain';
      rightArmRaise = 0.54 + beat * 0.18;
      rightArmWaveAngle = beat * 0.12;
      leftArmRaise = 0.22;
      chestGlowIntensity = 0.74 + speechEnergy * 0.55;
      headphoneGlowIntensity = 0.78 + speechEnergy * 0.45;
      glowTone = 'cyan';
      break;
    }
    case 'IDLE':
    default: {
      mouthSmile = 0.42;
      rightArmMode = 'rest';
      rightArmRaise = 0.08 + breath * 0.03 * motion;
      chestGlowIntensity = 0.46 + (breath * 0.5 + 0.5) * 0.14;
      headphoneGlowIntensity = 0.44 + (breath * 0.5 + 0.5) * 0.12;
      glowTone = 'cyan';
      break;
    }
  }

  // CRITICAL: Strict speech-synced mouth clamping — never keep mouth open after audio finishes!
  const mouthOpen = isAudioSpeaking ? clamp(visemes?.jawOpen ?? 0, 0, 1) : 0;
  const mouthWide = isAudioSpeaking ? clamp(visemes?.mouthWide ?? 0.2, 0, 1) : 0;
  const mouthRound = isAudioSpeaking ? clamp(visemes?.mouthRound ?? 0, 0, 1) : 0;

  return {
    state,
    headPitch,
    headYaw,
    headRoll,
    headBobY,
    torsoBreathY,
    torsoScaleY,
    eyeGazeX,
    eyeGazeY,
    blinkAmount,
    happyEyeCrinkle,
    browOffsetY,
    browTilt,
    mouthOpen,
    mouthWide,
    mouthRound,
    mouthSmile,
    rightArmMode,
    rightArmRaise,
    rightArmWaveAngle,
    leftArmRaise,
    chestGlowIntensity,
    headphoneGlowIntensity,
    micGlowIntensity,
    glowTone,
  };
}

function elapsedSecOrDefault(elapsed: number, stateElapsed?: number): number {
  return typeof stateElapsed === 'number' && Number.isFinite(stateElapsed)
    ? Math.max(0, stateElapsed)
    : elapsed;
}

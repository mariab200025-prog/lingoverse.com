import {
  memo,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import type { LipSyncVisemes } from '../utils/lipSyncEngine';
import {
  computeRobotRigPose,
  type RobotGlowTone,
  type RobotRigPose,
  type RobotTutorState,
} from '../utils/robotRigMath';
import { ROBOT_TUTOR_IMAGE_URL } from '../data/scenarios';

interface RobotTutorStageProps {
  tutorState: RobotTutorState;
  visemesRef?: MutableRefObject<LipSyncVisemes>;
  isAudioSpeaking: boolean;
  micEnergyRef?: MutableRefObject<number>;
  targetLangName?: string;
  compact?: boolean;
  className?: string;
  interactive?: boolean;
  showStateBadge?: boolean;
  onStartSpeaking?: () => void;
  sessionActive?: boolean;
}

const SRC_W = 1672;
const SRC_H = 941;

// Exact calibrated anatomical landmarks on public/assets/aistudio/my-robot-avatar_2d8d09f9.webp
const HEAD_BOX = { x: 582, y: 8, w: 468, h: 412 };
const HEAD_PIVOT = { x: 842, y: 392 }; // Neck collar pivot in source coords
const HEAD_TILT_RAD = Math.atan2(236 - 214, 898 - 777); // ~10.3 deg natural head tilt
const EYE_LEFT = { x: 777, y: 214, rx: 30, ry: 23 };
const EYE_RIGHT = { x: 898, y: 236, rx: 29, ry: 22 };
const MOUTH_CENTER = { x: 816, y: 307, rx: 41, ry: 22 };
const HP_LEFT = { x: 678, y: 210, r: 30 };
const HP_RIGHT = { x: 966, y: 268, r: 28 };
const CHEST_CORE = { x: 865, y: 530, r: 52 };
const MIC_RING = { x: 368, y: 444, rx: 46, ry: 18 };
const RIGHT_SHOULDER = { x: 616, y: 506 };
const RIGHT_ARM_SRC = { x: 316, y: 520, w: 325, h: 315 };

interface ExtractedLayers {
  backdrop: HTMLCanvasElement;
  backdropArmMasked: HTMLCanvasElement;
  torso: HTMLCanvasElement;
  head: HTMLCanvasElement;
  rightArm: HTMLCanvasElement;
  leftIrisPatch: HTMLCanvasElement;
  rightIrisPatch: HTMLCanvasElement;
  skinUpper: string;
  skinBase: string;
  skinShadow: string;
  lidColor: string;
}

function sampleRgb(data: Uint8ClampedArray, w: number, x: number, y: number): [number, number, number] {
  const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
  const cy = Math.max(0, Math.round(y));
  const idx = (cy * w + cx) * 4;
  return [data[idx], data[idx + 1], data[idx + 2]];
}

function averageSampledColor(
  img: ImageData,
  points: Array<[number, number]>
): { base: string; shadow: string } {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [px, py] of points) {
    const [sr, sg, sb] = sampleRgb(img.data, SRC_W, px, py);
    r += sr;
    g += sg;
    b += sb;
  }
  const n = points.length || 1;
  const br = Math.round(r / n);
  const bg = Math.round(g / n);
  const bb = Math.round(b / n);
  return {
    base: `rgb(${br}, ${bg}, ${bb})`,
    shadow: `rgb(${Math.max(0, br - 36)}, ${Math.max(0, bg - 34)}, ${Math.max(0, bb - 30)})`,
  };
}

function extractIrisPatch(
  src: HTMLCanvasElement,
  eye: { x: number; y: number; rx: number; ry: number }
): HTMLCanvasElement {
  const w = Math.round(eye.rx * 1.4);
  const h = Math.round(eye.ry * 1.4);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.drawImage(
    src,
    eye.x - w / 2,
    eye.y - h / 2,
    w,
    h,
    0,
    0,
    w,
    h
  );
  ctx.globalCompositeOperation = 'destination-in';
  const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.16, w / 2, h / 2, w * 0.48);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.7, 'rgba(0,0,0,0.85)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

function buildFeatheredLayer(
  src: HTMLCanvasElement,
  box: { x: number; y: number; w: number; h: number },
  featherShape: 'head' | 'arm' | 'torso'
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = box.w;
  canvas.height = box.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  ctx.globalCompositeOperation = 'destination-in';

  if (featherShape === 'head') {
    const cx = box.w * 0.51;
    const cy = box.h * 0.49;
    const grad = ctx.createRadialGradient(cx, cy, box.w * 0.3, cx, cy, box.w * 0.52);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.8, 'rgba(0,0,0,0.98)');
    grad.addColorStop(0.95, 'rgba(0,0,0,0.4)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, box.w, box.h);
  } else if (featherShape === 'arm') {
    // Tighter oblique mask around the white/blue robotic forearm & hand only (avoid dragging dark chair back)
    ctx.save();
    ctx.translate(box.w * 0.54, box.h * 0.52);
    ctx.rotate(-0.42);
    const grad = ctx.createRadialGradient(0, 0, box.w * 0.16, 0, 0, box.w * 0.48);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.68, 'rgba(0,0,0,0.95)');
    grad.addColorStop(0.9, 'rgba(0,0,0,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, 0, box.w * 0.48, box.h * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // Torso/chair silhouette mask so chair + torso breathes smoothly over backdrop
    const cx = box.w * 0.5;
    const cy = box.h * 0.58;
    const grad = ctx.createRadialGradient(cx, cy, box.w * 0.24, cx, cy, box.w * 0.54);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.84, 'rgba(0,0,0,0.94)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, box.w, box.h);
  }
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

function buildExtractedLayers(img: HTMLImageElement): ExtractedLayers {
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = SRC_W;
  srcCanvas.height = SRC_H;
  const sctx = srcCanvas.getContext('2d')!;
  sctx.drawImage(img, 0, 0, SRC_W, SRC_H);

  const imgData = sctx.getImageData(0, 0, SRC_W, SRC_H);

  // Sample exact local mouth-perimeter tones so closed-mouth overlay blends seamlessly with 3D lighting
  const upperMouthSkin = averageSampledColor(imgData, [
    [784, 286],
    [822, 284],
    [852, 294],
  ]);
  const lowerMouthSkin = averageSampledColor(imgData, [
    [776, 314],
    [810, 336],
    [848, 326],
  ]);
  const lidTone = averageSampledColor(imgData, [
    [774, 186],
    [896, 208],
  ]);

  // Backdrop copy with clean dark leather headrest behind head so head tilts never show double hair/ears
  const backdrop = document.createElement('canvas');
  backdrop.width = SRC_W;
  backdrop.height = SRC_H;
  const bctx = backdrop.getContext('2d')!;
  bctx.drawImage(srcCanvas, 0, 0);
  const headBgGrad = bctx.createRadialGradient(838, 225, 45, 838, 225, 255);
  headBgGrad.addColorStop(0, 'rgba(13, 19, 32, 0.98)');
  headBgGrad.addColorStop(0.7, 'rgba(17, 25, 42, 0.92)');
  headBgGrad.addColorStop(1, 'rgba(17, 25, 42, 0)');
  bctx.fillStyle = headBgGrad;
  bctx.fillRect(570, 5, 520, 405);

  // Second backdrop variant with resting right forearm painted into ambient dark chair/studio shadow
  // so raising/waving the articulated forearm never shows two right arms!
  const backdropArmMasked = document.createElement('canvas');
  backdropArmMasked.width = SRC_W;
  backdropArmMasked.height = SRC_H;
  const amCtx = backdropArmMasked.getContext('2d')!;
  amCtx.drawImage(backdrop, 0, 0);
  amCtx.save();
  amCtx.translate(476, 680);
  amCtx.rotate(-0.42);
  const armPatch = amCtx.createRadialGradient(0, 0, 28, 0, 0, 168);
  armPatch.addColorStop(0, 'rgba(12, 18, 30, 0.97)');
  armPatch.addColorStop(0.65, 'rgba(15, 23, 38, 0.92)');
  armPatch.addColorStop(1, 'rgba(15, 23, 38, 0)');
  amCtx.fillStyle = armPatch;
  amCtx.beginPath();
  amCtx.ellipse(0, 0, 168, 118, 0, 0, Math.PI * 2);
  amCtx.fill();
  amCtx.restore();

  // Torso layer (seated upper body armor + neck collar + chair center)
  const torso = buildFeatheredLayer(
    srcCanvas,
    { x: 480, y: 380, w: 800, h: 560 },
    'torso'
  );

  // Right arm/hand layer
  const rightArm = buildFeatheredLayer(srcCanvas, RIGHT_ARM_SRC, 'arm');

  // Keep authentic 3D Pixar head & real eyes completely intact on the head layer!
  // Only softly blend the open teeth interior when needed at draw time so resting/blinking look 100% natural.
  const head = buildFeatheredLayer(srcCanvas, HEAD_BOX, 'head');

  const leftIrisPatch = extractIrisPatch(srcCanvas, EYE_LEFT);
  const rightIrisPatch = extractIrisPatch(srcCanvas, EYE_RIGHT);

  return {
    backdrop,
    backdropArmMasked,
    torso,
    head,
    rightArm,
    leftIrisPatch,
    rightIrisPatch,
    skinUpper: upperMouthSkin.base,
    skinBase: lowerMouthSkin.base,
    skinShadow: lowerMouthSkin.shadow,
    lidColor: lidTone.base,
  };
}

function getGlowRgb(tone: RobotGlowTone): string {
  switch (tone) {
    case 'emerald':
      return '16, 224, 158';
    case 'amber':
      return '245, 178, 52';
    case 'violet':
      return '139, 92, 246';
    case 'cyan':
    default:
      return '26, 212, 255';
  }
}

function drawAnimatedEye(
  ctx: CanvasRenderingContext2D,
  eye: { x: number; y: number; rx: number; ry: number },
  irisPatch: HTMLCanvasElement,
  pose: RobotRigPose,
  layers: ExtractedLayers
) {
  ctx.save();
  ctx.translate(eye.x - HEAD_BOX.x, eye.y - HEAD_BOX.y);
  ctx.rotate(HEAD_TILT_RAD);

  const rx = eye.rx;
  const ry = eye.ry;

  // Clip strictly inside the character's natural eye almond so the real 3D lashes & eyebrows stay crisp
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();

  // 1. Subtle natural gaze shift using sampled 3D iris texture only when gazing noticeably
  const gazeMag = Math.hypot(pose.eyeGazeX, pose.eyeGazeY);
  if (gazeMag > 0.14 && pose.blinkAmount < 0.7) {
    const gx = pose.eyeGazeX * 5.2;
    const gy = pose.eyeGazeY * 4.2;
    ctx.globalAlpha = Math.min(0.65, gazeMag * 0.55);
    ctx.drawImage(irisPatch, -irisPatch.width / 2 + gx, -irisPatch.height / 2 + gy);
    ctx.globalAlpha = 1;
  }

  // 2. Cheerful lower-cheek Duchenne lift during HAPPY / CORRECT
  if (pose.happyEyeCrinkle > 0.25 && pose.blinkAmount < 0.4) {
    const lift = pose.happyEyeCrinkle * ry * 0.42;
    const cheekGrad = ctx.createLinearGradient(0, ry - lift - 4, 0, ry + 4);
    cheekGrad.addColorStop(0, 'rgba(229, 178, 148, 0)');
    cheekGrad.addColorStop(0.45, layers.skinBase);
    cheekGrad.addColorStop(1, layers.skinShadow);
    ctx.fillStyle = cheekGrad;
    ctx.fillRect(-rx * 1.1, ry - lift - 4, rx * 2.2, lift + 10);
  }

  // 3. Organic skin-toned upper eyelid curtain for blinking (completely invisible when eyes are open!)
  if (pose.blinkAmount > 0.02) {
    const lidBottomY = -ry + pose.blinkAmount * ry * 2.04;
    const lidGrad = ctx.createLinearGradient(0, -ry * 1.15, 0, lidBottomY);
    lidGrad.addColorStop(0, layers.lidColor);
    lidGrad.addColorStop(0.8, layers.skinUpper);
    lidGrad.addColorStop(1, layers.skinShadow);
    ctx.fillStyle = lidGrad;
    ctx.fillRect(-rx * 1.15, -ry * 1.2, rx * 2.3, lidBottomY + ry * 1.25);

    // Subtle curved lash fold along closing lid edge
    ctx.strokeStyle = 'rgba(26, 24, 34, 0.85)';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 0.92, lidBottomY - 1);
    ctx.quadraticCurveTo(0, lidBottomY + 4.5, rx * 0.92, lidBottomY - 1);
    ctx.stroke();
  }

  ctx.restore();
}

function drawAnimatedMouth(
  ctx: CanvasRenderingContext2D,
  pose: RobotRigPose,
  layers: ExtractedLayers
) {
  const open = pose.mouthOpen; // Strictly 0 when audio is inactive!

  // When audio is inactive and smile matches the character's warm neutral expression,
  // blend a feather-soft closed-mouth smile over the static teeth so silent state is unmistakably closed!
  ctx.save();
  ctx.translate(MOUTH_CENTER.x - HEAD_BOX.x, MOUTH_CENTER.y - HEAD_BOX.y);
  ctx.rotate(HEAD_TILT_RAD);

  const smileLift = (pose.mouthSmile - 0.32) * 6.5;
  const halfW = (24 + pose.mouthWide * 6 - pose.mouthRound * 6) * (1 - open * 0.05);

  // Softly feathered local skin gradient mask so there is NEVER a harsh rectangular or oval patch edge
  const skinMask = ctx.createRadialGradient(0, 1, 10, 0, 1, MOUTH_CENTER.rx * 0.98);
  skinMask.addColorStop(0, layers.skinBase);
  skinMask.addColorStop(0.55, layers.skinUpper);
  skinMask.addColorStop(0.84, 'rgba(220, 168, 138, 0.55)');
  skinMask.addColorStop(1, 'rgba(220, 168, 138, 0)');
  ctx.fillStyle = skinMask;
  ctx.beginPath();
  ctx.ellipse(0, 1, MOUTH_CENTER.rx * 0.98, MOUTH_CENTER.ry * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();

  if (open < 0.04) {
    // Natural, warm closed-mouth Pixar smile line with subtle upper-lip shading
    ctx.strokeStyle = 'rgba(138, 72, 68, 0.78)';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-halfW, -smileLift * 0.35);
    ctx.quadraticCurveTo(0, 5.5 + smileLift * 0.7, halfW, -smileLift * 0.35);
    ctx.stroke();

    // Soft lower-lip specular sheen
    ctx.strokeStyle = 'rgba(255, 224, 208, 0.35)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-halfW * 0.45, 7 + smileLift * 0.25);
    ctx.quadraticCurveTo(0, 9.5 + smileLift * 0.35, halfW * 0.45, 7 + smileLift * 0.25);
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Open articulated talking mouth with teeth + shadowed oral cavity + lower lip contour
  const openH = 4 + open * 17;
  ctx.beginPath();
  ctx.moveTo(-halfW, -2 - smileLift * 0.3);
  ctx.quadraticCurveTo(0, -4 - openH * 0.12, halfW, -2 - smileLift * 0.3);
  ctx.quadraticCurveTo(0, 7 + openH + smileLift * 0.25, -halfW, -2 - smileLift * 0.3);
  ctx.closePath();

  ctx.save();
  ctx.clip();

  const cavGrad = ctx.createLinearGradient(0, -6, 0, openH + 10);
  cavGrad.addColorStop(0, '#3a1419');
  cavGrad.addColorStop(0.55, '#591b22');
  cavGrad.addColorStop(1, '#7a2c32');
  ctx.fillStyle = cavGrad;
  ctx.fillRect(-halfW - 6, -12, halfW * 2 + 12, openH + 28);

  ctx.fillStyle = '#c46368';
  ctx.beginPath();
  ctx.ellipse(0, openH * 0.75 + 4, halfW * 0.56, Math.max(4, openH * 0.4), 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f6f7fa';
  ctx.beginPath();
  ctx.roundRect(-halfW * 0.76, -5, halfW * 1.52, Math.min(10, 4.5 + open * 5), 4);
  ctx.fill();

  ctx.restore();

  ctx.strokeStyle = 'rgba(150, 80, 76, 0.85)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.restore();
}

function drawArticulatedRoboticGestureOverlay(
  ctx: CanvasRenderingContext2D,
  pose: RobotRigPose,
  layers: ExtractedLayers,
  glowRgb: string
) {
  if (pose.rightArmMode === 'rest') {
    const dy = (pose.rightArmRaise - 0.08) * 10;
    ctx.drawImage(layers.rightArm, RIGHT_ARM_SRC.x, RIGHT_ARM_SRC.y - dy);
    return;
  }

  ctx.save();
  ctx.translate(RIGHT_SHOULDER.x, RIGHT_SHOULDER.y);

  if (pose.rightArmMode === 'wave') {
    const pivotAngle = 0.24 + pose.rightArmWaveAngle;
    ctx.rotate(pivotAngle);
    ctx.translate(-RIGHT_SHOULDER.x, -RIGHT_SHOULDER.y);
    ctx.drawImage(
      layers.rightArm,
      RIGHT_ARM_SRC.x - 16,
      RIGHT_ARM_SRC.y - pose.rightArmRaise * 78
    );
    ctx.beginPath();
    ctx.arc(445, 650 - pose.rightArmRaise * 78, 13, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${glowRgb}, 0.82)`;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  } else if (pose.rightArmMode === 'thumbsUp') {
    ctx.rotate(0.14);
    ctx.translate(-RIGHT_SHOULDER.x, -RIGHT_SHOULDER.y);
    ctx.drawImage(layers.rightArm, RIGHT_ARM_SRC.x - 8, RIGHT_ARM_SRC.y - 52);
  } else if (pose.rightArmMode === 'chinThink') {
    ctx.rotate(-0.12);
    ctx.translate(-RIGHT_SHOULDER.x, -RIGHT_SHOULDER.y);
    ctx.drawImage(layers.rightArm, RIGHT_ARM_SRC.x + 22, RIGHT_ARM_SRC.y - 42);
  } else if (pose.rightArmMode === 'reassure') {
    ctx.rotate(0.05 + pose.rightArmWaveAngle * 0.45);
    ctx.translate(-RIGHT_SHOULDER.x, -RIGHT_SHOULDER.y);
    ctx.drawImage(layers.rightArm, RIGHT_ARM_SRC.x - 6, RIGHT_ARM_SRC.y - 20);
  } else {
    ctx.rotate(pose.rightArmWaveAngle * 0.85);
    ctx.translate(-RIGHT_SHOULDER.x, -RIGHT_SHOULDER.y);
    ctx.drawImage(
      layers.rightArm,
      RIGHT_ARM_SRC.x - 8,
      RIGHT_ARM_SRC.y - pose.rightArmRaise * 32
    );
  }
  ctx.restore();
}

const STATE_BADGE_META: Record<
  RobotTutorState,
  { label: string; dotClass: string }
> = {
  IDLE: { label: 'Ready to chat', dotClass: 'bg-cyan-400' },
  LISTENING: { label: 'Listening closely', dotClass: 'bg-emerald-400 animate-pulse' },
  THINKING: { label: 'Thinking...', dotClass: 'bg-violet-400 animate-pulse' },
  SPEAKING: { label: 'Speaking', dotClass: 'bg-cyan-400 animate-pulse' },
  HAPPY: { label: 'Encouraging you', dotClass: 'bg-emerald-400' },
  CORRECT: { label: 'Great answer!', dotClass: 'bg-emerald-400' },
  INCORRECT: { label: 'Gentle tip', dotClass: 'bg-amber-400' },
  EXPLAINING: { label: 'Explaining clearly', dotClass: 'bg-sky-400 animate-pulse' },
  GREETING: { label: 'Saying hello', dotClass: 'bg-cyan-400' },
  GOODBYE: { label: 'See you soon!', dotClass: 'bg-indigo-400' },
};

export const RobotTutorStage = memo(function RobotTutorStage({
  tutorState,
  visemesRef,
  isAudioSpeaking,
  micEnergyRef,
  targetLangName,
  compact = false,
  className = '',
  interactive = true,
  showStateBadge = true,
  onStartSpeaking,
  sessionActive,
}: RobotTutorStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layersRef = useRef<ExtractedLayers | null>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const stateStartRef = useRef<{ state: RobotTutorState; at: number }>({
    state: tutorState,
    at: performance.now(),
  });
  const livePropsRef = useRef({ tutorState, isAudioSpeaking, visemesRef, micEnergyRef });
  livePropsRef.current = { tutorState, isAudioSpeaking, visemesRef, micEnergyRef };

  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (stateStartRef.current.state !== tutorState) {
      stateStartRef.current = { state: tutorState, at: performance.now() };
    }
  }, [tutorState]);

  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      layersRef.current = buildExtractedLayers(img);
      setReady(true);
    };
    img.src = ROBOT_TUTOR_IMAGE_URL;
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startMs = performance.now();

    const renderFrame = (nowMs: number) => {
      const layers = layersRef.current;
      if (!layers) {
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(320, Math.round(rect.width * dpr));
      const targetH = Math.max(180, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { tutorState: activeState, isAudioSpeaking: speakingNow, visemesRef: vRef, micEnergyRef: mRef } =
        livePropsRef.current;
      const elapsedSec = (nowMs - startMs) / 1000;
      const stateElapsedSec = Math.max(0, (nowMs - stateStartRef.current.at) / 1000);

      const pose = computeRobotRigPose({
        state: activeState,
        elapsedSec,
        stateElapsedSec,
        visemes: vRef?.current ?? null,
        isAudioSpeaking: speakingNow,
        micEnergy: mRef?.current ?? 0,
        pointerX: pointerRef.current.x,
        pointerY: pointerRef.current.y,
        reducedMotion,
      });

      const glowRgb = getGlowRgb(pose.glowTone);

      // Cover scaling preserving 16:9 aspect ratio cleanly
      const scale = Math.max(targetW / SRC_W, targetH / SRC_H);
      const drawW = SRC_W * scale;
      const drawH = SRC_H * scale;
      const offsetX = (targetW - drawW) / 2;
      const offsetY = (targetH - drawH) / 2;

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.save();
      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      // 1. Studio backdrop with slight gaze parallax (use arm-masked backdrop during active gestures to prevent double-arm ghosting)
      const parX = -pointerRef.current.x * 5;
      const parY = -pointerRef.current.y * 3;
      const activeBackdrop =
        pose.rightArmMode === 'rest' ? layers.backdrop : layers.backdropArmMasked;
      ctx.save();
      ctx.translate(parX, parY);
      ctx.scale(1.01, 1.01);
      ctx.drawImage(activeBackdrop, -8, -4);
      ctx.restore();

      // Reactive mic cyan ring
      ctx.save();
      ctx.translate(MIC_RING.x + parX, MIC_RING.y + parY);
      ctx.rotate(-0.46);
      ctx.beginPath();
      ctx.ellipse(0, 0, MIC_RING.rx, MIC_RING.ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${glowRgb}, ${0.28 + pose.micGlowIntensity * 0.55})`;
      ctx.lineWidth = 4 + pose.micGlowIntensity * 3;
      ctx.stroke();
      ctx.restore();

      // 2. Seated robotic torso & chest armor layer (with breathing)
      ctx.save();
      ctx.translate(480, 380 + pose.torsoBreathY);
      ctx.drawImage(layers.torso, 0, 0);
      ctx.restore();

      // Pulsing chest cyan reactor core synced to audio & correctness state
      ctx.save();
      const coreY = CHEST_CORE.y + pose.torsoBreathY;
      const coreGrad = ctx.createRadialGradient(
        CHEST_CORE.x,
        coreY,
        6,
        CHEST_CORE.x,
        coreY,
        CHEST_CORE.r * (1.2 + pose.chestGlowIntensity * 0.45)
      );
      coreGrad.addColorStop(0, `rgba(${glowRgb}, ${0.42 * pose.chestGlowIntensity})`);
      coreGrad.addColorStop(0.55, `rgba(${glowRgb}, ${0.22 * pose.chestGlowIntensity})`);
      coreGrad.addColorStop(1, `rgba(${glowRgb}, 0)`);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(
        CHEST_CORE.x,
        coreY,
        CHEST_CORE.r * (1.3 + pose.chestGlowIntensity * 0.45),
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();

      // 3. Articulated robotic arm/hand gesture overlay
      drawArticulatedRoboticGestureOverlay(ctx, pose, layers, glowRgb);

      // 4. Articulated head + headphones + live animated eyes & lip-synced mouth
      ctx.save();
      const headXShift = pose.headYaw * 16;
      const headYShift = pose.headPitch * 14 + pose.headBobY + pose.torsoBreathY * 0.7;
      const yawScaleX = 1 - Math.abs(pose.headYaw) * 0.1;
      ctx.translate(HEAD_PIVOT.x + headXShift, HEAD_PIVOT.y + headYShift);
      ctx.rotate(pose.headRoll);
      ctx.scale(yawScaleX, 1);
      ctx.translate(-HEAD_PIVOT.x + HEAD_BOX.x, -HEAD_PIVOT.y + HEAD_BOX.y);

      ctx.drawImage(layers.head, 0, 0);

      // Animated Left & Right Headphone LED Rings
      for (const hp of [HP_LEFT, HP_RIGHT]) {
        const hg = ctx.createRadialGradient(
          hp.x - HEAD_BOX.x,
          hp.y - HEAD_BOX.y,
          hp.r * 0.35,
          hp.x - HEAD_BOX.x,
          hp.y - HEAD_BOX.y,
          hp.r * 1.45
        );
        hg.addColorStop(0, `rgba(${glowRgb}, ${0.32 * pose.headphoneGlowIntensity})`);
        hg.addColorStop(0.65, `rgba(${glowRgb}, ${0.18 * pose.headphoneGlowIntensity})`);
        hg.addColorStop(1, `rgba(${glowRgb}, 0)`);
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(hp.x - HEAD_BOX.x, hp.y - HEAD_BOX.y, hp.r * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }

      // Live Articulated Eyes & Blinks (preserving authentic 3D eyes)
      drawAnimatedEye(ctx, EYE_LEFT, layers.leftIrisPatch, pose, layers);
      drawAnimatedEye(ctx, EYE_RIGHT, layers.rightIrisPatch, pose, layers);

      // Live Audio-Synced Mouth (cleanly closed when not speaking)
      drawAnimatedMouth(ctx, pose, layers);

      ctx.restore();
      ctx.restore();

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [ready]);

  const badge = STATE_BADGE_META[tutorState] ?? STATE_BADGE_META.IDLE;

  return (
    <div
      data-tutor-state={tutorState}
      onPointerMove={(e) => {
        if (!interactive) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
        pointerRef.current = { x: nx, y: ny };
      }}
      onPointerLeave={() => {
        pointerRef.current = { x: 0, y: 0 };
      }}
      className={`relative overflow-hidden rounded-2xl border border-slate-200/80 bg-[#08101e] shadow-sm dark:border-slate-700/80 ${className}`}
    >
      <canvas
        ref={canvasRef}
        data-testid="robot-tutor-canvas"
        aria-label="LingoBot interactive animated AI language tutor"
        className={`block w-full ${compact ? 'aspect-[1672/941]' : 'aspect-[1672/941]'}`}
      />

      {!ready && (
        <img
          src={ROBOT_TUTOR_IMAGE_URL}
          alt="LingoBot AI Language Tutor"
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}

      {showStateBadge && (
        <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-2 rounded-xl border border-white/15 bg-slate-950/75 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
          <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
          <span>LingoBot</span>
          <span className="text-slate-400">·</span>
          <span className="text-cyan-200">{badge.label}</span>
          {targetLangName && (
            <>
              <span className="hidden text-slate-500 sm:inline">·</span>
              <span className="hidden text-slate-300 sm:inline">{targetLangName}</span>
            </>
          )}
        </div>
      )}

      {onStartSpeaking && !sessionActive && (
        <div className="absolute right-2.5 bottom-2.5">
          <button
            type="button"
            onClick={onStartSpeaking}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 shadow-lg transition hover:bg-cyan-400 focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            Start Speaking with LingoBot
          </button>
        </div>
      )}
    </div>
  );
});

export default RobotTutorStage;

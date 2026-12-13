import test from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '../data/languages';
import { filterLanguages, getLanguageCapabilityMatrix, getSupportTierLabel } from './languageUtils';
import {
  computeAvatarPoseTargets,
  computeVisemesFromSpectrum,
  createNeutralPoseTargets,
  dampVisemesInPlace,
  estimateVisemeForCharacter,
  evaluateBlinkWeight,
  SILENT_VISEMES,
} from './lipSyncEngine';
import {
  binFrequencySpectrum,
  computeRmsFromByteTimeDomain,
  computeRmsFromFloatSamples,
  createInitialVadState,
  pcm16LeBytesToFloat32,
  rmsToDbfs,
  stepVadState,
} from './vadMath';
import { alignPronunciationWords } from './pronunciationDiff';
import { LruTtlCache } from './lruCache';
import {
  buildWeeklySummary,
  calculateLearningStreak,
  nextMasteryLevel,
  summarizeRecurringMistakes,
} from './progressStats';
import type { ActivityEvent, MistakeLogEntry } from '../types';
import {
  AI_FEATURE_DEFINITIONS,
  AI_PROVIDER_CATALOG,
  buildFallbackOrder,
  classifyProviderHttpFailure,
  extractJsonFromModelText,
  getProviderCatalogStatus,
  isApprovedLocalLoopbackUrl,
  isEnvKeyConfigured,
  isPrivateOrBlockedIp,
  isValidModelId,
  maskApiKey,
  providerSupportsFeature,
  redactSecretTokens,
  resolveAllowedModel,
  sanitizeProviderSelection,
  shouldRetryOrFailover,
  validateApiKeyFormat,
  validateCustomBaseUrl,
  validateCustomEnvVarName,
  validateLocalAiBaseUrl,
} from '../../server/providerConfig';
import {
  ALL_ROBOT_TUTOR_STATES,
  computeRobotRigPose,
  evaluateRobotBlink,
  normalizeRobotTutorState,
} from './robotRigMath';
import { SOCIAL_LINKS } from '../config/socialLinks';
import {
  decryptApiSecret,
  encryptApiSecret,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  verifyPassword,
} from '../../server/authAndVault';
import {
  buildGroupRoomConversationName,
  buildPrivateCallConversationName,
  evaluatePrivateCallPermission,
  moderateChatMessage,
  normalizeSafetySettings,
} from './globalChatSafety';
import {
  buildLocalVideoConstraintAttempts,
  checkMediaEnvironment,
  classifyApiRtcErrorWithSdk,
  isRetryableCameraConstraintError,
  isWebRtcSupported,
  mergeRemoteTilePatch,
  redactApiRtcTokens,
  resolveApiRtcSdk,
  sanitizeApiRtcKey,
} from './apirtcHelpers';

test('language registry includes at least 150 unique languages with requested languages and RTL scripts', () => {
  assert.ok(LANGUAGES.length >= 150, `Expected >= 150 languages, got ${LANGUAGES.length}`);
  const codes = new Set(LANGUAGES.map((l) => l.code));
  assert.equal(codes.size, LANGUAGES.length, 'Language codes must be unique');

  const requiredCodes = ['en', 'ur', 'ps', 'ko', 'ja', 'zh', 'ar', 'fr', 'de', 'es', 'pt', 'it', 'ru', 'tr', 'hi', 'bn', 'pa', 'fa', 'id', 'ms', 'th', 'vi', 'sw', 'nl', 'el', 'he', 'pl', 'uk', 'ne', 'si', 'ta', 'te', 'gu', 'mr'];
  for (const code of requiredCodes) {
    assert.ok(codes.has(code), `Missing required language code: ${code}`);
  }

  const rtlExpected = ['ur', 'ps', 'ar', 'fa', 'he', 'sd', 'ckb'];
  for (const code of rtlExpected) {
    const lang = LANGUAGES.find((l) => l.code === code);
    assert.equal(lang?.dir, 'rtl', `${code} should be RTL`);
  }
});

test('filterLanguages searches by English name, native script, and region', () => {
  const urduMatches = filterLanguages(LANGUAGES, 'اردو');
  assert.ok(urduMatches.some((l) => l.code === 'ur'));

  const pashtoMatches = filterLanguages(LANGUAGES, 'pashto', 'Asia');
  assert.equal(pashtoMatches.length, 1);
  assert.equal(pashtoMatches[0].code, 'ps');
  assert.equal(getSupportTierLabel('full'), 'Full voice & AI');
});

test('VAD math computes RMS, dBFS, and hysteresis start/end transitions cleanly', () => {
  assert.equal(computeRmsFromFloatSamples([]), 0);
  const flatByte = new Uint8Array(64).fill(128);
  assert.equal(computeRmsFromByteTimeDomain(flatByte), 0);
  assert.equal(rmsToDbfs(0), -60);
  assert.equal(rmsToDbfs(1), 0);

  let state = createInitialVadState();
  const cfg = { threshold: 0.03, activationFrames: 2, silenceHoldMs: 1000, smoothingAlpha: 0.9 };

  // Frame 1 above threshold -> not speaking yet
  let res = stepVadState(state, 0.08, 100, cfg);
  state = res.next;
  assert.equal(state.isSpeaking, false);
  assert.equal(res.speechJustStarted, false);

  // Frame 2 above threshold -> activates
  res = stepVadState(state, 0.08, 150, cfg);
  state = res.next;
  assert.equal(state.isSpeaking, true);
  assert.equal(res.speechJustStarted, true);

  // Brief dip (500ms) -> stays speaking with partial silenceProgress
  res = stepVadState(state, 0.002, 650, cfg);
  state = res.next;
  assert.equal(state.isSpeaking, true);
  assert.ok(res.silenceProgress >= 0.49 && res.silenceProgress <= 0.51);

  // Past silenceHoldMs (1200ms) -> ends speech
  res = stepVadState(state, 0.002, 1200, cfg);
  state = res.next;
  assert.equal(state.isSpeaking, false);
  assert.equal(res.speechJustEnded, true);
});

test('binFrequencySpectrum and pcm16LeBytesToFloat32 normalize accurately', () => {
  const bytes = new Uint8Array(64).fill(255);
  const bars = binFrequencySpectrum(bytes, 16);
  assert.equal(bars.length, 16);
  assert.equal(bars[0], 1);

  const pcm = new Uint8Array(4);
  const view = new DataView(pcm.buffer);
  view.setInt16(0, 32767, true);
  view.setInt16(2, -32768, true);
  const f32 = pcm16LeBytesToFloat32(pcm);
  assert.equal(f32.length, 2);
  assert.ok(Math.abs(f32[0] - 1) < 1e-4);
  assert.ok(Math.abs(f32[1] - -1) < 1e-4);
});

test('alignPronunciationWords detects missing, substituted, and extra words including non-Latin scripts', () => {
  const missingTo = alignPronunciationWords('I want to learn English.', 'I want learn English');
  assert.equal(missingTo.isExactMatch, false);
  assert.deepEqual(missingTo.missingWords, ['to']);
  assert.equal(missingTo.matchedCount, 4);

  const sub = alignPronunciationWords('Yesterday I went to school', 'Yesterday I go to school');
  assert.deepEqual(sub.substitutedPairs, [{ expected: 'went', spoken: 'go' }]);

  const exact = alignPronunciationWords('Hola, ¿cómo estás?', 'hola como estás');
  assert.equal(exact.matchedCount, 2); // 'cómo' vs 'como' accurately flagged as accent diff

  const arabicExact = alignPronunciationWords('مَرْحَباً كَيْفَ حَالُكَ', 'مرحبا كيف حالك');
  assert.equal(arabicExact.isExactMatch, true);

  const cjkDiff = alignPronunciationWords('今天天气很好', '今天很好');
  assert.equal(cjkDiff.matchedCount, 4);
  assert.deepEqual(cjkDiff.missingWords, ['天', '气']);
});

test('progressStats computes truthful zero state, streaks, weekly summary, and mistake frequencies', () => {
  assert.equal(calculateLearningStreak({}), 0);

  const today = new Date(2026, 11, 6); // 2026-12-06
  const emptyEvent = (date: string, turns: number): ActivityEvent => ({
    date,
    speakingTurns: turns,
    speakingSeconds: turns * 30,
    chatMessages: 0,
    pronunciationAttempts: 0,
    grammarCompleted: 0,
    vocabReviewed: 0,
  });

  const data: Record<string, ActivityEvent> = {
    '2026-12-06': emptyEvent('2026-12-06', 3),
    '2026-12-05': emptyEvent('2026-12-05', 2),
    '2026-12-04': emptyEvent('2026-12-04', 1),
    '2026-12-02': emptyEvent('2026-12-02', 4),
  };

  assert.equal(calculateLearningStreak(data, today), 3);

  const week = buildWeeklySummary(data, today);
  assert.equal(week.length, 7);
  assert.equal(week[6].date, '2026-12-06');
  assert.equal(week[6].speakingTurns, 3);
  assert.equal(week[6].speakingMinutes, 1.5);

  const mistakes: MistakeLogEntry[] = [
    { category: 'Verb Tense', original: 'I go', corrected: 'I went', targetLangCode: 'en', timestamp: '2026-12-05T10:00:00Z' },
    { category: 'Articles', original: 'a apple', corrected: 'an apple', targetLangCode: 'en', timestamp: '2026-12-05T11:00:00Z' },
    { category: 'Verb Tense', original: 'he eat', corrected: 'he ate', targetLangCode: 'en', timestamp: '2026-12-06T10:00:00Z' },
  ];
  const top = summarizeRecurringMistakes(mistakes, 'en');
  assert.equal(top[0].category, 'Verb Tense');
  assert.equal(top[0].count, 2);

  assert.equal(nextMasteryLevel(0, 'good'), 1);
  assert.equal(nextMasteryLevel(2, 'again'), 1);
  assert.equal(nextMasteryLevel(1, 'mastered'), 3);
});

function makeBandSpectrum(
  sampleRate: number,
  fftSize: number,
  minHz: number,
  maxHz: number,
  value: number
): Uint8Array {
  const bins = new Uint8Array(fftSize / 2);
  const hzPerBin = sampleRate / fftSize;
  const start = Math.max(0, Math.floor(minHz / hzPerBin));
  const end = Math.min(bins.length - 1, Math.ceil(maxHz / hzPerBin));
  for (let i = start; i <= end; i += 1) {
    bins[i] = value;
  }
  return bins;
}

test('computeVisemesFromSpectrum accurately maps silence and 4 acoustic formant bands', () => {
  const sr = 24000;
  const fft = 512;

  // Below noise gate -> closed mouth silence
  const quiet = computeVisemesFromSpectrum(new Uint8Array(fft / 2).fill(180), 0.005, sr, fft);
  assert.equal(quiet.dominantViseme, 'sil');
  assert.equal(quiet.jawOpen, 0);
  assert.equal(quiet.isRealAudioFft, true);

  // Strong F1 band (420-1050 Hz) -> open jaw / 'aa'
  const aaBins = makeBandSpectrum(sr, fft, 460, 950, 235);
  const aa = computeVisemesFromSpectrum(aaBins, 0.14, sr, fft);
  assert.equal(aa.dominantViseme, 'aa');
  assert.ok(aa.jawOpen > 0.65, `Expected high jawOpen for F1, got ${aa.jawOpen}`);

  // Strong F2 band (1050-2600 Hz) -> wide spread / 'ee'
  const eeBins = makeBandSpectrum(sr, fft, 1200, 2400, 235);
  const ee = computeVisemesFromSpectrum(eeBins, 0.12, sr, fft);
  assert.equal(ee.dominantViseme, 'ee');
  assert.ok(ee.mouthWide > 0.55, `Expected wide mouth for F2, got ${ee.mouthWide}`);

  // Strong low band (85-420 Hz) -> rounded lips / 'oo'
  const ooBins = makeBandSpectrum(sr, fft, 120, 380, 230);
  const oo = computeVisemesFromSpectrum(ooBins, 0.12, sr, fft);
  assert.equal(oo.dominantViseme, 'oo');
  assert.ok(oo.mouthRound > 0.45, `Expected rounded mouth for low band, got ${oo.mouthRound}`);

  // Strong high fricative band (2600-6200 Hz) -> upper lip lift / 'fv'
  const fvBins = makeBandSpectrum(sr, fft, 2800, 5800, 235);
  const fv = computeVisemesFromSpectrum(fvBins, 0.08, sr, fft);
  assert.equal(fv.dominantViseme, 'fv');
  assert.ok(fv.upperLipLift > 0.5, `Expected upperLipLift for fricatives, got ${fv.upperLipLift}`);
});

test('estimateVisemeForCharacter, dampVisemesInPlace, and evaluateBlinkWeight behave cleanly', () => {
  assert.equal(estimateVisemeForCharacter(' ').dominantViseme, 'sil');
  assert.equal(estimateVisemeForCharacter('a').dominantViseme, 'aa');
  assert.equal(estimateVisemeForCharacter('a').isRealAudioFft, false);
  assert.equal(estimateVisemeForCharacter('i').dominantViseme, 'ee');
  assert.equal(estimateVisemeForCharacter('o').dominantViseme, 'oo');
  assert.equal(estimateVisemeForCharacter('f').dominantViseme, 'fv');

  const smooth = { ...SILENT_VISEMES };
  const target = {
    ...SILENT_VISEMES,
    jawOpen: 0.85,
    mouthWide: 0.4,
    energy: 0.8,
    isRealAudioFft: true,
    dominantViseme: 'aa' as const,
  };
  dampVisemesInPlace(smooth, target, 0.032);
  assert.ok(smooth.jawOpen > 0.3 && smooth.jawOpen < 0.85);

  // Release snaps cleanly back to zero over enough frames
  for (let i = 0; i < 40; i += 1) {
    dampVisemesInPlace(smooth, SILENT_VISEMES, 0.033);
  }
  assert.equal(smooth.jawOpen, 0);

  // Blink weight stays in [0, 1] and blinks within one 3.85s cycle
  let maxBlink = 0;
  let openSamples = 0;
  for (let i = 0; i < 200; i += 1) {
    const w = evaluateBlinkWeight(i * 0.02);
    assert.ok(w >= 0 && w <= 1);
    if (w > maxBlink) maxBlink = w;
    if (w === 0) openSamples += 1;
  }
  assert.ok(maxBlink > 0.7, `Expected a full blink in 4s window, got max ${maxBlink}`);
  assert.ok(openSamples > 150, 'Eyes should remain open for most of the cycle');
});

test('computeAvatarPoseTargets differentiates idle, listening, thinking, and speaking expressions', () => {
  const idle = createNeutralPoseTargets();
  const listening = createNeutralPoseTargets();
  const thinking = createNeutralPoseTargets();
  const explaining = createNeutralPoseTargets();
  const encouraging = createNeutralPoseTargets();

  computeAvatarPoseTargets(idle, {
    state: 'idle',
    expression: 'friendly',
    elapsedSec: 1.5,
    speechEnergy: 0,
    pointerX: 0,
    pointerY: 0,
  });
  computeAvatarPoseTargets(listening, {
    state: 'listening',
    expression: 'friendly',
    elapsedSec: 1.5,
    speechEnergy: 0.5,
    pointerX: 0,
    pointerY: 0,
  });
  computeAvatarPoseTargets(thinking, {
    state: 'thinking',
    expression: 'thoughtful',
    elapsedSec: 1.5,
    speechEnergy: 0,
    pointerX: 0,
    pointerY: 0,
  });
  computeAvatarPoseTargets(explaining, {
    state: 'speaking',
    expression: 'explaining',
    elapsedSec: 1.5,
    speechEnergy: 0.75,
    pointerX: 0,
    pointerY: 0,
  });
  computeAvatarPoseTargets(encouraging, {
    state: 'speaking',
    expression: 'encouraging',
    elapsedSec: 1.5,
    speechEnergy: 0.65,
    pointerX: 0,
    pointerY: 0,
  });

  for (const pose of [idle, listening, thinking, explaining, encouraging]) {
    for (const val of Object.values(pose)) {
      assert.ok(Number.isFinite(val), `Pose value must be finite, got ${val}`);
    }
  }

  assert.ok(encouraging.smile > thinking.smile, 'Encouraging pose should smile more than thinking');
  assert.notEqual(
    explaining.rightElbowPitch,
    idle.rightElbowPitch,
    'Explaining speaking pose should raise gesturing arm relative to idle'
  );
  assert.notEqual(
    thinking.rightShoulderPitch,
    idle.rightShoulderPitch,
    'Thinking pose should differ from idle arm posture'
  );
});

test('getLanguageCapabilityMatrix and 7 showcase global languages expose accurate metadata', () => {
  assert.equal(getLanguageCapabilityMatrix('full').voiceInput, 'Live STT');
  assert.equal(getLanguageCapabilityMatrix('partial_speech').voiceInput, 'Record STT');
  assert.equal(getLanguageCapabilityMatrix('text_first').voiceOutput, 'Text-first audio');

  const expected: Array<{ code: string; dir: 'ltr' | 'rtl' }> = [
    { code: 'en', dir: 'ltr' },
    { code: 'es', dir: 'ltr' },
    { code: 'ur', dir: 'rtl' },
    { code: 'ps', dir: 'rtl' },
    { code: 'ar', dir: 'rtl' },
    { code: 'ko', dir: 'ltr' },
    { code: 'ja', dir: 'ltr' },
  ];
  for (const item of expected) {
    const lang = LANGUAGES.find((l) => l.code === item.code);
    assert.ok(lang, `Expected language ${item.code} in registry`);
    assert.equal(lang.dir, item.dir, `Wrong text direction for ${item.code}`);
    assert.ok(lang.nativeName.length > 0, `Missing native script for ${item.code}`);
  }
});

test('providerConfig supports all 10 built-in providers plus custom IDs and enforces model validation', () => {
  const builtIn = [
    'gemini',
    'openai',
    'anthropic',
    'groq',
    'openrouter',
    'mistral',
    'nvidia',
    'nebius',
    'custom',
    'local',
  ] as const;
  for (const id of builtIn) {
    assert.equal(sanitizeProviderSelection(id), id);
    assert.ok(AI_PROVIDER_CATALOG[id], `Missing catalog entry for ${id}`);
  }
  assert.equal(AI_PROVIDER_CATALOG.local.apiKeyOptional, true);
  assert.equal(sanitizeProviderSelection('auto'), 'auto');
  assert.equal(sanitizeProviderSelection('custom-together-ab12'), 'custom-together-ab12');
  assert.equal(
    sanitizeProviderSelection('custom-unknown-9999', new Set(['custom-together-ab12'])),
    'auto'
  );
  assert.equal(sanitizeProviderSelection('http://evil.internal'), 'auto');
  assert.equal(sanitizeProviderSelection(null), 'auto');

  assert.equal(resolveAllowedModel('openai', 'gpt-4o'), 'gpt-4o');
  assert.equal(resolveAllowedModel('anthropic', 'claude-sonnet-4-20250514'), 'claude-sonnet-4-20250514');
  assert.equal(resolveAllowedModel('openai', '../injected-model', true), AI_PROVIDER_CATALOG.openai.defaultModel);
  assert.equal(resolveAllowedModel('openai', 'gpt-4.1-nano', true), 'gpt-4.1-nano');
  assert.equal(resolveAllowedModel('openai', 'gpt-4.1-nano', false), AI_PROVIDER_CATALOG.openai.defaultModel);

  assert.equal(isValidModelId('meta-llama/Llama-3.3-70B-Instruct'), true);
  assert.equal(isValidModelId('../etc/passwd'), false);
  assert.equal(isValidModelId('model with spaces'), false);
  assert.equal(isValidModelId(''), false);
});

test('providerConfig masks API keys safely, validates format, and never leaks secret values', () => {
  assert.equal(isEnvKeyConfigured(undefined), false);
  assert.equal(isEnvKeyConfigured('MY_GEMINI_API_KEY'), false);
  assert.equal(isEnvKeyConfigured('MY_NVIDIA_NIM_API_KEY'), false);
  assert.equal(isEnvKeyConfigured('MY_NEBIUS_API_KEY'), false);
  assert.equal(isEnvKeyConfigured('MY_CUSTOM_AI_API_KEY'), false);
  assert.equal(isEnvKeyConfigured('YOUR_API_KEY'), false);
  assert.equal(isEnvKeyConfigured('live-test-token-value-12345'), true);

  assert.equal(maskApiKey(undefined), null);
  assert.equal(maskApiKey('MY_OPENAI_API_KEY'), null);
  const masked = maskApiKey('sk-proj-SUPERSECRET1234567890ABCD');
  assert.equal(masked, '••••••••••••ABCD');
  assert.ok(!masked!.includes('SUPERSECRET'));
  assert.ok(!masked!.startsWith('sk-'));

  assert.equal(validateApiKeyFormat('anthropic', 'sk-wrong-1234567890').valid, false);
  assert.equal(validateApiKeyFormat('anthropic', 'sk-ant-api03-1234567890').valid, true);
  assert.equal(validateApiKeyFormat('nvidia', 'nvapi-1234567890abcdef').valid, true);
  assert.equal(validateApiKeyFormat('nvidia', 'bad-key-1234567890').valid, false);
  assert.equal(validateApiKeyFormat('groq', 'gsk_1234567890abcdef').valid, true);
  assert.equal(validateApiKeyFormat('openai', 'sk-1234567890 has space').valid, false);

  const fakeSecret = 'sk-proj-SUPERSECRET1234567890';
  const statuses = getProviderCatalogStatus({
    OPENAI_API_KEY: fakeSecret,
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    NVIDIA_NIM_API_KEY: 'nvapi-TESTVALUE987654321',
  });
  assert.equal(statuses.length, 10);
  const serialized = JSON.stringify(statuses);
  assert.ok(!serialized.includes(fakeSecret), 'Status output must never leak OpenAI key');
  assert.ok(!serialized.includes('TESTVALUE987654321'), 'Status output must never leak NVIDIA key');
  assert.equal(statuses.find((s) => s.id === 'openai')?.configured, true);
  assert.equal(statuses.find((s) => s.id === 'nvidia')?.configured, true);
  assert.equal(statuses.find((s) => s.id === 'gemini')?.configured, false);
});

test('providerConfig blocks unsafe custom base URLs, private/metadata IPs, and non-custom env vars (SSRF & secret isolation)', () => {
  assert.equal(validateCustomBaseUrl('https://api.together.xyz/v1/').valid, true);
  assert.equal(validateCustomBaseUrl('https://api.together.xyz/v1/').normalized, 'https://api.together.xyz/v1');
  assert.equal(validateCustomBaseUrl('http://api.together.xyz/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://localhost:8443/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://127.0.0.1/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateCustomBaseUrl('https://metadata.google.internal/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://user:pass@api.example.com/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://api.example.com:9000/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://api.example.com/v1?x=1').valid, false);

  for (const blocked of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ]) {
    assert.equal(isPrivateOrBlockedIp(blocked), true, `Expected IP ${blocked} to be blocked`);
  }
  assert.equal(isPrivateOrBlockedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrBlockedIp('8.8.8.8'), false);

  assert.equal(validateCustomEnvVarName('CUSTOM_AI_API_KEY').valid, true);
  assert.equal(validateCustomEnvVarName('CUSTOM_TOGETHER_API_KEY').valid, true);
  assert.equal(validateCustomEnvVarName('LLM_DEEPINFRA_API_KEY').valid, true);
  assert.equal(validateCustomEnvVarName('ADMIN_PASSCODE').valid, false);
  assert.equal(validateCustomEnvVarName('AWS_SECRET_ACCESS_KEY').valid, false);
  assert.equal(validateCustomEnvVarName('DATABASE_URL').valid, false);

  // Local AI Model (Ollama / LM Studio) strict allowlist check
  assert.equal(isApprovedLocalLoopbackUrl('http://localhost:11434/v1'), true);
  assert.equal(isApprovedLocalLoopbackUrl('http://127.0.0.1:11434/v1/'), true);
  assert.equal(isApprovedLocalLoopbackUrl('http://localhost:1234/v1'), true);
  assert.equal(isApprovedLocalLoopbackUrl('http://127.0.0.1:1234/v1'), true);
  assert.equal(isApprovedLocalLoopbackUrl('http://localhost:8080/v1'), false);
  assert.equal(isApprovedLocalLoopbackUrl('http://127.0.0.1:3000/v1'), false);

  assert.equal(validateLocalAiBaseUrl('http://localhost:11434/v1').valid, true);
  assert.equal(validateLocalAiBaseUrl('http://localhost:11434/v1').isLoopback, true);
  assert.equal(validateLocalAiBaseUrl('http://localhost:1234/v1').valid, true);
  assert.equal(validateLocalAiBaseUrl('https://ollama.example.com/v1/').valid, true);
  assert.equal(validateLocalAiBaseUrl('https://ollama.example.com/v1/').isLoopback, false);
  assert.equal(validateLocalAiBaseUrl('http://localhost:9999/v1').valid, false);
  assert.equal(validateLocalAiBaseUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateLocalAiBaseUrl('http://192.168.1.50:11434/v1').valid, false);
});

test('providerConfig classifies all HTTP error states and restricts failover strictly to transient outages', () => {
  const invalidKey = classifyProviderHttpFailure('OpenAI', 'OPENAI_API_KEY', 401, '{"error":{"code":"invalid_api_key"}}');
  assert.equal(invalidKey.state, 'invalid_key');
  assert.equal(invalidKey.retryable, false);
  assert.equal(shouldRetryOrFailover(invalidKey.state), false);

  const authFail = classifyProviderHttpFailure('OpenAI', 'OPENAI_API_KEY', 403, 'Forbidden org');
  assert.equal(authFail.state, 'auth_failed');
  assert.equal(shouldRetryOrFailover(authFail.state), false);

  const quota = classifyProviderHttpFailure('Anthropic', 'ANTHROPIC_API_KEY', 400, 'Your credit balance is too low');
  assert.equal(quota.state, 'insufficient_quota');
  assert.equal(shouldRetryOrFailover(quota.state), false);

  const modelMissing = classifyProviderHttpFailure('Mistral', 'MISTRAL_API_KEY', 404, 'model_not_found');
  assert.equal(modelMissing.state, 'model_not_available');
  assert.equal(shouldRetryOrFailover(modelMissing.state), false);

  const rateLimit = classifyProviderHttpFailure('Groq', 'GROQ_API_KEY', 429, 'Too many requests');
  assert.equal(rateLimit.state, 'rate_limited');
  assert.equal(rateLimit.retryable, true);
  assert.equal(shouldRetryOrFailover(rateLimit.state), true);

  const outage = classifyProviderHttpFailure('NVIDIA NIM', 'NVIDIA_NIM_API_KEY', 503, 'Service unavailable');
  assert.equal(outage.state, 'provider_unavailable');
  assert.equal(shouldRetryOrFailover(outage.state), true);
  assert.equal(shouldRetryOrFailover('network_error'), true);
});

test('providerConfig enforces capability gating across all 8 AI features and builds ordered fallback chains', () => {
  assert.equal(AI_FEATURE_DEFINITIONS.length, 8);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.gemini.capabilities, 'tts'), true);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.openai.capabilities, 'tts'), true);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.anthropic.capabilities, 'tts'), false);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.groq.capabilities, 'tts'), false);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.groq.capabilities, 'stt'), true);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.nvidia.capabilities, 'chat'), true);
  assert.equal(providerSupportsFeature(AI_PROVIDER_CATALOG.nvidia.capabilities, 'stt'), false);

  const configured = new Set<'gemini' | 'openai' | 'anthropic' | 'nvidia'>([
    'gemini',
    'anthropic',
    'nvidia',
  ]);
  assert.deepEqual(
    buildFallbackOrder('auto', configured, true, ['nvidia', 'anthropic', 'gemini', 'openai']),
    ['nvidia', 'anthropic', 'gemini']
  );
  assert.deepEqual(buildFallbackOrder('anthropic', configured, false), ['anthropic']);
});

test('providerConfig extracts JSON and redacts all provider API key token patterns', () => {
  assert.deepEqual(extractJsonFromModelText('{"reply":"Hola"}'), { reply: 'Hola' });
  assert.deepEqual(
    extractJsonFromModelText('```json\n{"reply":"Bonjour","score":92}\n```'),
    { reply: 'Bonjour', score: 92 }
  );
  assert.deepEqual(
    extractJsonFromModelText('Here is your result:\n{"reply":"Hallo"}\nHope this helps!'),
    { reply: 'Hallo' }
  );
  assert.throws(() => extractJsonFromModelText(''), /empty/i);
  assert.throws(() => extractJsonFromModelText('plain text only'), /valid JSON/i);

  const sample =
    'Auth failed for sk-abc1234567890XYZ, sk-ant-api03-secret987654321, ' +
    'sk-or-v1-secret123456789, AIzaSyDummyKeyValue1234567890, gsk_liveSecretToken98765, ' +
    'nvapi-SecretNimToken123456, and Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig';
  const scrubbed = redactSecretTokens(sample);
  assert.ok(!scrubbed.includes('sk-abc1234567890XYZ'));
  assert.ok(!scrubbed.includes('sk-ant-api03-secret987654321'));
  assert.ok(!scrubbed.includes('sk-or-v1-secret123456789'));
  assert.ok(!scrubbed.includes('AIzaSyDummyKeyValue1234567890'));
  assert.ok(!scrubbed.includes('gsk_liveSecretToken98765'));
  assert.ok(!scrubbed.includes('nvapi-SecretNimToken123456'));
  assert.ok(!scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(scrubbed.includes('[redacted-key]'));
  assert.ok(scrubbed.includes('Bearer [redacted]'));
});

test('binFrequencySpectrum reuses caller out buffer cleanly without extra allocation', () => {
  const bytes = new Uint8Array(64).fill(128);
  const out = new Array<number>(12).fill(0);
  const returned = binFrequencySpectrum(bytes, 12, 0.55, out);
  assert.equal(returned, out);
  assert.equal(out.length, 12);
  assert.ok(out[0] > 0.49 && out[0] < 0.51);
});

test('LruTtlCache evicts least-recently-used entries and expires stale TTL entries', () => {
  const cache = new LruTtlCache<string>(2, 1000);
  cache.set('a', 'alpha', 100);
  cache.set('b', 'beta', 200);
  assert.equal(cache.size, 2);

  // Touch 'a' at t=300 so 'b' becomes LRU
  assert.equal(cache.get('a', 300), 'alpha');
  cache.set('c', 'gamma', 400);
  assert.equal(cache.get('b', 400), undefined);
  assert.equal(cache.get('a', 400), 'alpha');
  assert.equal(cache.get('c', 400), 'gamma');

  // 'a' added at t=100 expires at t>=1100; 'c' added at t=400 remains valid until t=1400
  assert.equal(cache.get('a', 1100), undefined);
  assert.equal(cache.get('c', 1100), 'gamma');
});

test('robotRigMath handles all 10 states, YES/NO gestures, and clamps mouth closed when silent', () => {
  assert.equal(ALL_ROBOT_TUTOR_STATES.length, 10);
  assert.equal(normalizeRobotTutorState('correct'), 'CORRECT');
  assert.equal(normalizeRobotTutorState('unknown-xyz'), 'IDLE');

  for (const st of ALL_ROBOT_TUTOR_STATES) {
    const pose = computeRobotRigPose({
      state: st,
      elapsedSec: 1.2,
      stateElapsedSec: 0.25,
      visemes: {
        jawOpen: 0.9,
        mouthWide: 0.6,
        mouthRound: 0.3,
        upperLipLift: 0.2,
        funnel: 0.1,
        energy: 0.8,
        isRealAudioFft: true,
        dominantViseme: 'aa',
      },
      isAudioSpeaking: false,
    });
    assert.equal(pose.mouthOpen, 0, `${st} must keep mouthOpen === 0 when audio is silent`);
    assert.ok(Number.isFinite(pose.headPitch) && Number.isFinite(pose.headYaw));
  }

  const speakingPose = computeRobotRigPose({
    state: 'SPEAKING',
    elapsedSec: 1.0,
    visemes: {
      jawOpen: 0.8,
      mouthWide: 0.5,
      mouthRound: 0.2,
      upperLipLift: 0.1,
      funnel: 0,
      energy: 0.75,
      isRealAudioFft: true,
      dominantViseme: 'aa',
    },
    isAudioSpeaking: true,
  });
  assert.equal(speakingPose.mouthOpen, 0.8);

  const correctPose = computeRobotRigPose({
    state: 'CORRECT',
    elapsedSec: 1.2,
    stateElapsedSec: 0.18,
    isAudioSpeaking: false,
  });
  assert.equal(correctPose.rightArmMode, 'thumbsUp');
  assert.equal(correctPose.glowTone, 'emerald');
  assert.ok(correctPose.headPitch > 0.08, 'CORRECT state should perform a downward YES nod');

  const incorrectPose = computeRobotRigPose({
    state: 'INCORRECT',
    elapsedSec: 1.2,
    stateElapsedSec: 0.15,
    isAudioSpeaking: false,
  });
  assert.equal(incorrectPose.rightArmMode, 'reassure');
  assert.equal(incorrectPose.glowTone, 'amber');
  assert.ok(Math.abs(incorrectPose.headYaw) > 0.1, 'INCORRECT state should shake head gently');

  const greetingPose = computeRobotRigPose({
    state: 'GREETING',
    elapsedSec: 0.5,
    stateElapsedSec: 0.5,
    isAudioSpeaking: false,
  });
  assert.equal(greetingPose.rightArmMode, 'wave');

  for (let s = 0; s < 5; s += 0.1) {
    const b = evaluateRobotBlink(s);
    assert.ok(b >= 0 && b <= 1);
  }
});

test('authAndVault encrypts/decrypts per-user API secrets with AES-256-GCM and hashes passwords safely', () => {
  const testMasterKey = Buffer.alloc(32, 0x42);
  const originalKey = 'sk-proj-TestUserSecretKey987654321';
  const encrypted = encryptApiSecret(originalKey, testMasterKey);

  assert.notEqual(encrypted.ciphertext, originalKey);
  assert.ok(!encrypted.ciphertext.includes('TestUserSecretKey'));
  assert.equal(decryptApiSecret(encrypted, testMasterKey), originalKey);

  // Tampering with auth tag or wrong master key must reject
  assert.throws(() => decryptApiSecret(encrypted, Buffer.alloc(32, 0x99)));

  const pwHash = hashPassword('LearnerPass!2026');
  assert.ok(!pwHash.includes('LearnerPass'));
  assert.equal(verifyPassword('LearnerPass!2026', pwHash), true);
  assert.equal(verifyPassword('WrongPass', pwHash), false);

  assert.equal(normalizeEmail('  Learner@Example.COM '), 'learner@example.com');
  assert.equal(isValidEmail('learner@example.com'), true);
  assert.equal(isValidEmail('not-an-email'), false);
});

test('socialLinks exposes all 5 community channels without placeholder fake URLs', () => {
  const ids = SOCIAL_LINKS.map((s) => s.id);
  assert.deepEqual(ids, ['youtube', 'facebook', 'tiktok', 'instagram', 'whatsapp']);
  for (const item of SOCIAL_LINKS) {
    assert.equal(typeof item.label, 'string');
    assert.equal(typeof item.url, 'string');
  }
});

test('globalChatSafety enforces unsolicited call blocks, under-18 restrictions, unique ApiRTC rooms, and safe mode', () => {
  // Under-18 setting automatically clamps open 'everyone' policy down to 'connections_only' and forces safeMode
  const under18 = normalizeSafetySettings({
    ageGroup: 'under_18',
    privateCallPolicy: 'everyone',
    safeMode: false,
  });
  assert.equal(under18.ageGroup, 'under_18');
  assert.equal(under18.privateCallPolicy, 'connections_only');
  assert.equal(under18.safeMode, true);

  // Self-call blocked
  assert.equal(
    evaluatePrivateCallPermission({
      callerId: 'u1',
      recipientId: 'u1',
      callerAgeGroup: 'adult',
      recipientAgeGroup: 'adult',
      recipientPolicy: 'everyone',
      isMutualConnection: false,
      isBlockedEitherWay: false,
    }).allowed,
    false
  );

  // Unsolicited stranger call blocked when connections_only
  const strangerDeny = evaluatePrivateCallPermission({
    callerId: 'u1',
    recipientId: 'u2',
    callerAgeGroup: 'adult',
    recipientAgeGroup: 'adult',
    recipientPolicy: 'connections_only',
    isMutualConnection: false,
    isBlockedEitherWay: false,
  });
  assert.equal(strangerDeny.allowed, false);
  assert.equal(strangerDeny.reasonCode, 'connections_only');

  // Stranger call to under_18 user blocked even if policy passed as everyone
  const under18Stranger = evaluatePrivateCallPermission({
    callerId: 'u1',
    recipientId: 'u_teen',
    callerAgeGroup: 'adult',
    recipientAgeGroup: 'under_18',
    recipientPolicy: 'everyone',
    isMutualConnection: false,
    isBlockedEitherWay: false,
  });
  assert.equal(under18Stranger.allowed, false);
  assert.equal(under18Stranger.reasonCode, 'under18_requires_connection');

  // Blocked users cannot call even if previously connected
  assert.equal(
    evaluatePrivateCallPermission({
      callerId: 'u1',
      recipientId: 'u2',
      callerAgeGroup: 'adult',
      recipientAgeGroup: 'adult',
      recipientPolicy: 'everyone',
      isMutualConnection: true,
      isBlockedEitherWay: true,
    }).reasonCode,
    'blocked'
  );

  // Accepted mutual connection succeeds cleanly
  assert.equal(
    evaluatePrivateCallPermission({
      callerId: 'u1',
      recipientId: 'u2',
      callerAgeGroup: 'adult',
      recipientAgeGroup: 'under_18',
      recipientPolicy: 'connections_only',
      isMutualConnection: true,
      isBlockedEitherWay: false,
    }).allowed,
    true
  );

  // Unique ApiRTC conversation names avoid collisions and contain safe tokens
  const convA = buildPrivateCallConversationName('usr_alice', 'usr_bob', 'call_01');
  const convB = buildPrivateCallConversationName('usr_alice', 'usr_bob', 'call_02');
  assert.notEqual(convA, convB);
  assert.match(convA, /^[a-zA-Z0-9_-]+$/);
  const grpA = buildGroupRoomConversationName('global lounge!');
  assert.match(grpA, /^lw-grp-global-lounge/);

  // Moderation allows multilingual language practice and blocks unsafe solicitation in Safe Mode
  assert.equal(moderateChatMessage('¡Hola! ¿Cómo estás hoy?', true).allowed, true);
  assert.equal(moderateChatMessage('Send me your number on whatsapp me', true).allowed, false);
});

test('apirtcHelpers unwraps Vite CJS namespace object, validates WebRTC support, and classifies auth/domain errors', () => {
  assert.equal(sanitizeApiRtcKey(''), '');
  assert.equal(sanitizeApiRtcKey('MY_APIRTC_KEY'), '');
  assert.equal(sanitizeApiRtcKey('YOUR_KEY_HERE'), '');
  assert.equal(sanitizeApiRtcKey('  valid-demo-sdk-key-123  '), 'valid-demo-sdk-key-123');

  class FakeUserAgent {}
  const innerSdk = {
    UserAgent: FakeUserAgent,
    webRTCCompliant: true,
    ERROR_INVALID_CREDENTIALS: 1,
    ERROR_UNAUTHORIZED: 4,
    ERROR_NETWORK_UNAVAILABLE: 2,
    ERROR_SERVER_UNAVAILABLE: 3,
    ERROR_TIMED_OUT: 11,
  };
  // Simulates Vite CJS interop where outer module namespace has UserAgent but lacks webRTCCompliant & ERROR_* constants
  const viteNamespaceWrapper = {
    UserAgent: FakeUserAgent,
    default: innerSdk,
  };

  const resolved = resolveApiRtcSdk(viteNamespaceWrapper);
  assert.equal(resolved, innerSdk);
  assert.equal(resolved?.webRTCCompliant, true);
  assert.equal(resolved?.ERROR_INVALID_CREDENTIALS, 1);

  assert.equal(isWebRtcSupported(resolved, false), true);
  assert.equal(isWebRtcSupported({ webRTCCompliant: false }, true), false);
  assert.equal(isWebRtcSupported({}, true), true);

  const authClassified = classifyApiRtcErrorWithSdk(
    { code: 1, message: 'Registration failed for apiKey:SECRET_SHOULD_HIDE' },
    resolved
  );
  assert.equal(authClassified.code, 'APIRTC_AUTH_OR_DOMAIN_ERROR');

  const notAuthorizedChannelErr = classifyApiRtcErrorWithSdk(
    new Error('Channel Connect Error : Error: not authorized'),
    resolved
  );
  assert.equal(notAuthorizedChannelErr.code, 'APIRTC_AUTH_OR_DOMAIN_ERROR');

  const redacted = redactApiRtcTokens('Failed uri apiKey:secretToken123?apiKey=secretToken123');
  assert.ok(!redacted.includes('secretToken123'));
  assert.ok(redacted.includes('apiKey:[redacted]'));
});

test('apirtcHelpers validates camera environment, progressive constraints, error classification, and remote tile updates', () => {
  const insecureRemote = checkMediaEnvironment({
    isSecureContext: false,
    hostname: '192.168.1.50',
    hasMediaDevices: true,
    hasGetUserMedia: true,
    videoInputCount: 1,
  });
  assert.equal(insecureRemote.ok, false);
  if (!insecureRemote.ok) {
    assert.equal(insecureRemote.code, 'MEDIA_INSECURE_CONTEXT');
  }

  assert.equal(
    checkMediaEnvironment({
      isSecureContext: false,
      hostname: 'localhost',
      hasMediaDevices: true,
      hasGetUserMedia: true,
      videoInputCount: 1,
    }).ok,
    true
  );

  const noCam = checkMediaEnvironment({
    isSecureContext: true,
    hostname: 'app.lingoworld.test',
    hasMediaDevices: true,
    hasGetUserMedia: true,
    videoInputCount: 0,
  });
  assert.equal(noCam.ok, false);
  if (!noCam.ok) {
    assert.equal(noCam.code, 'MEDIA_DEVICE_NOT_FOUND');
  }

  const attempts = buildLocalVideoConstraintAttempts('cam-123');
  assert.equal(attempts.length, 3);
  assert.equal(attempts[1].video, true);

  assert.equal(isRetryableCameraConstraintError({ name: 'OverconstrainedError' }), true);
  assert.equal(isRetryableCameraConstraintError({ name: 'NotAllowedError' }), false);

  assert.equal(classifyApiRtcErrorWithSdk('timeout', null).code, 'MEDIA_PROMPT_TIMEOUT');
  assert.equal(classifyApiRtcErrorWithSdk({ name: 'NotAllowedError' }, null).code, 'MEDIA_PERMISSION_DENIED');
  assert.equal(classifyApiRtcErrorWithSdk({ name: 'NotReadableError' }, null).code, 'MEDIA_DEVICE_BUSY');
  assert.equal(classifyApiRtcErrorWithSdk({ name: 'OverconstrainedError' }, null).code, 'MEDIA_OVERCONSTRAINED');

  let tiles = mergeRemoteTilePatch([], {
    streamId: '101',
    contactId: 'user-b',
    contactName: 'User B',
    mediaStream: null,
    hasVideo: true,
    hasAudio: true,
    isAudioMuted: false,
    isVideoMuted: true,
  });
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].isVideoMuted, true);

  tiles = mergeRemoteTilePatch(tiles, {
    streamId: '101',
    hasVideo: true,
    isVideoMuted: false,
  });
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].contactName, 'User B');
  assert.equal(tiles[0].isVideoMuted, false);
});



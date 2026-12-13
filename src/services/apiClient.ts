import type {
  AiProviderSelection,
  AuthUserSummary,
  BuiltInProviderId,
  ChatMode,
  GeminiVoiceName,
  LoadModelsResult,
  ProviderTestResult,
  ServerHealth,
  SpeakingPace,
  TutorAnimationState,
  TutorCorrection,
  TutorExpression,
  UserProvidersSnapshot,
  VocabSuggestion,
} from '../types';

interface ClientAiRouting {
  provider: AiProviderSelection;
  model: string;
  autoFallback: boolean;
}

let activeRouting: ClientAiRouting = {
  provider: 'auto',
  model: '',
  autoFallback: false,
};

let inflightHealthPromise: Promise<ServerHealth> | null = null;
let inflightProvidersPromise: Promise<UserProvidersSnapshot> | null = null;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal;

  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
    return fetch(input, { ...init, credentials: 'include', signal: controller.signal });
  }

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = globalThis.setTimeout(() => {
    controller.abort(
      new DOMException(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`, 'TimeoutError')
    );
  }, timeoutMs);

  try {
    return await fetch(input, { ...init, credentials: 'include', signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function setActiveAiRouting(next: ClientAiRouting): void {
  activeRouting = {
    provider: next.provider || 'auto',
    model: (next.model || '').trim(),
    autoFallback: Boolean(next.autoFallback),
  };
}

function buildAiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (activeRouting.provider && activeRouting.provider !== 'auto') {
    headers['X-AI-Provider'] = activeRouting.provider;
    if (activeRouting.model) {
      headers['X-AI-Model'] = activeRouting.model;
    }
  }
  return headers;
}

export class ApiClientError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    if (!res.ok) {
      throw new ApiClientError(`Server returned HTTP ${res.status}`, res.status);
    }
    throw new ApiClientError('Invalid JSON response from server.', res.status);
  }
  if (!res.ok) {
    const obj = payload as { error?: string; code?: string } | null;
    throw new ApiClientError(
      obj?.error || `Request failed with status ${res.status}`,
      res.status,
      obj?.code
    );
  }
  return payload as T;
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  if (inflightHealthPromise) return inflightHealthPromise;
  inflightHealthPromise = (async () => {
    const res = await fetchWithTimeout('/api/health', undefined, 12_000);
    return parseJsonResponse<ServerHealth>(res);
  })().finally(() => {
    inflightHealthPromise = null;
  });
  return inflightHealthPromise;
}

// --- User Account Authentication API ---

export interface AuthSessionResponse {
  ok?: boolean;
  authenticated: boolean;
  user: AuthUserSummary | null;
  recoveryCode?: string;
  newRecoveryCode?: string;
  snapshot: UserProvidersSnapshot;
}

export async function fetchAuthSession(): Promise<AuthSessionResponse> {
  const res = await fetchWithTimeout('/api/auth/me', undefined, 12_000);
  return parseJsonResponse<AuthSessionResponse>(res);
}

export async function registerUserAccount(input: {
  name: string;
  email: string;
  password: string;
  nativeLangCode?: string;
  targetLangCode?: string;
  level?: string;
}): Promise<AuthSessionResponse> {
  const res = await fetchWithTimeout(
    '/api/auth/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    15_000
  );
  return parseJsonResponse<AuthSessionResponse>(res);
}

export async function loginUserAccount(input: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const res = await fetchWithTimeout(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    15_000
  );
  return parseJsonResponse<AuthSessionResponse>(res);
}

export async function recoverUserAccountPassword(input: {
  email: string;
  recoveryCode: string;
  newPassword: string;
}): Promise<AuthSessionResponse> {
  const res = await fetchWithTimeout(
    '/api/auth/recover',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    15_000
  );
  return parseJsonResponse<AuthSessionResponse>(res);
}

export async function logoutUserAccount(): Promise<AuthSessionResponse> {
  const res = await fetchWithTimeout(
    '/api/auth/logout',
    { method: 'POST', headers: { 'Content-Type': 'application/json' } },
    12_000
  );
  return parseJsonResponse<AuthSessionResponse>(res);
}

export async function updateServerUserProfile(patch: {
  name?: string;
  nativeLangCode?: string;
  targetLangCode?: string;
  level?: string;
}): Promise<{ ok: boolean; user: AuthUserSummary }> {
  const res = await fetchWithTimeout(
    '/api/auth/profile',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    12_000
  );
  return parseJsonResponse(res);
}

// --- Per-User Encrypted API Provider & Key Management ---

export async function fetchUserProvidersSnapshot(): Promise<UserProvidersSnapshot> {
  if (inflightProvidersPromise) return inflightProvidersPromise;
  inflightProvidersPromise = (async () => {
    const res = await fetchWithTimeout('/api/user/providers', undefined, 12_000);
    return parseJsonResponse<UserProvidersSnapshot>(res);
  })().finally(() => {
    inflightProvidersPromise = null;
  });
  return inflightProvidersPromise;
}

export async function saveUserProviderSettings(
  providerId: BuiltInProviderId,
  payload: {
    apiKey?: string;
    selectedModel?: string;
    baseUrl?: string;
    enabled?: boolean;
    activate?: boolean;
    autoFallback?: boolean;
  }
): Promise<{ ok: boolean; snapshot: UserProvidersSnapshot }> {
  const res = await fetchWithTimeout(
    `/api/user/providers/${encodeURIComponent(providerId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    15_000
  );
  return parseJsonResponse(res);
}

export async function removeUserProviderKey(
  providerId: BuiltInProviderId
): Promise<{ ok: boolean; snapshot: UserProvidersSnapshot }> {
  const res = await fetchWithTimeout(
    `/api/user/providers/${encodeURIComponent(providerId)}`,
    {
      method: 'DELETE',
    },
    12_000
  );
  return parseJsonResponse(res);
}

export async function testUserProviderConnection(
  providerId: BuiltInProviderId,
  options?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  }
): Promise<{ result: ProviderTestResult; snapshot: UserProvidersSnapshot }> {
  const res = await fetchWithTimeout(
    `/api/user/providers/${encodeURIComponent(providerId)}/test`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    },
    25_000
  );
  return parseJsonResponse(res);
}

export async function fetchUserProviderModels(
  providerId: BuiltInProviderId,
  options?: {
    apiKey?: string;
    baseUrl?: string;
  }
): Promise<LoadModelsResult> {
  const res = await fetchWithTimeout(
    `/api/user/providers/${encodeURIComponent(providerId)}/models`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    },
    20_000
  );
  return parseJsonResponse<LoadModelsResult>(res);
}

export async function activateUserProviderSelection(
  providerId: BuiltInProviderId,
  model?: string
): Promise<{ ok: boolean; snapshot: UserProvidersSnapshot }> {
  const res = await fetchWithTimeout(
    `/api/user/providers/${encodeURIComponent(providerId)}/activate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(model ? { model } : {}),
    },
    12_000
  );
  return parseJsonResponse(res);
}

export async function updateUserRoutingSettings(patch: {
  autoFallback?: boolean;
  activeProvider?: BuiltInProviderId | null;
}): Promise<{ ok: boolean; snapshot: UserProvidersSnapshot }> {
  const res = await fetchWithTimeout(
    '/api/user/routing',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    12_000
  );
  return parseJsonResponse(res);
}

// --- Core Language Learning AI Endpoints ---

export interface SpeakingTurnPayload {
  transcript: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  nativeLang: string;
  targetLang: string;
  level: string;
  scenarioTitle?: string;
  scenarioRole?: string;
  scenarioGoal?: string;
  recurringMistakes?: string[];
  isOpening?: boolean;
}

export interface SpeakingTurnResponse {
  spokenReply: string;
  transliteration: string;
  nativeTranslation: string;
  tutorExpression?: TutorExpression;
  tutorState?: TutorAnimationState;
  isCorrectAnswer?: boolean | null;
  hasCorrection: boolean;
  correction: TutorCorrection | null;
  followUpPrompt: string;
  suggestedVocab: VocabSuggestion[];
  providerUsed?: string;
  providerName?: string;
  modelUsed?: string;
  fellBackFrom?: string;
}

export async function sendSpeakingTurn(
  payload: SpeakingTurnPayload,
  signal?: AbortSignal
): Promise<SpeakingTurnResponse> {
  const res = await fetchWithTimeout(
    '/api/speaking/turn',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(payload),
      signal,
    },
    32_000
  );
  const data = await parseJsonResponse<SpeakingTurnResponse>(res);
  return {
    ...data,
    providerUsed: res.headers.get('x-ai-provider-used') || undefined,
    providerName: res.headers.get('x-ai-provider-name') || undefined,
    modelUsed: res.headers.get('x-ai-model-used') || undefined,
    fellBackFrom: res.headers.get('x-ai-fallback-from') || undefined,
  };
}

export interface TtsRequestOptions {
  text: string;
  voice: GeminiVoiceName;
  pace: SpeakingPace;
  targetLang?: string;
}

export async function fetchTtsWavArrayBuffer(
  options: TtsRequestOptions,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const res = await fetchWithTimeout(
    '/api/tts',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(options),
      signal,
    },
    32_000
  );
  if (!res.ok) {
    let message = `Speech synthesis failed (HTTP ${res.status})`;
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data?.error) message = data.error;
      code = data?.code;
    } catch {
      // ignore non-json error body
    }
    throw new ApiClientError(message, res.status, code);
  }
  return res.arrayBuffer();
}

export interface TtsStreamCallbacks {
  onMeta?: (meta: { sampleRate: number; channels: number; bitDepth: number }) => void;
  onPcmChunk: (bytes: Uint8Array, index: number) => void;
  onDone?: (chunks: number) => void;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function streamTtsPcm(
  options: TtsRequestOptions,
  callbacks: TtsStreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/tts/stream', {
    method: 'POST',
    credentials: 'include',
    headers: buildAiHeaders(),
    body: JSON.stringify(options),
    signal,
  });

  if (!res.ok || !res.body) {
    let msg = `TTS stream failed (HTTP ${res.status})`;
    let code: string | undefined;
    try {
      const err = (await res.json()) as { error?: string; code?: string };
      if (err?.error) msg = err.error;
      code = err?.code;
    } catch {
      // ignore
    }
    throw new ApiClientError(msg, res.status, code);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatchEvent = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    const parsed = JSON.parse(rawData);

    if (eventName === 'meta') {
      callbacks.onMeta?.(parsed);
    } else if (eventName === 'chunk' && typeof parsed.data === 'string') {
      callbacks.onPcmChunk(base64ToUint8Array(parsed.data), Number(parsed.index ?? 0));
    } else if (eventName === 'done') {
      callbacks.onDone?.(Number(parsed.chunks ?? 0));
    } else if (eventName === 'error') {
      throw new ApiClientError(parsed.error || 'TTS stream error', 502, parsed.code);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf('\n\n');
    while (separatorIdx !== -1) {
      const block = buffer.slice(0, separatorIdx).trim();
      buffer = buffer.slice(separatorIdx + 2);
      if (block) dispatchEvent(block);
      separatorIdx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    dispatchEvent(buffer.trim());
  }
}

export async function transcribeAudioClip(params: {
  audioBase64: string;
  mimeType: string;
  targetLang?: string;
}): Promise<{ transcript: string }> {
  const res = await fetchWithTimeout(
    '/api/transcribe',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    45_000
  );
  return parseJsonResponse<{ transcript: string }>(res);
}

export interface ChatResponse {
  reply: string;
  correctedSentence: string;
  explanation: string;
  additionalExample?: string;
  alternatives: string[];
  keyWords: VocabSuggestion[];
  providerUsed?: string;
  providerName?: string;
  modelUsed?: string;
  fellBackFrom?: string;
}

export async function sendChatMessage(params: {
  message: string;
  mode: ChatMode;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  nativeLang: string;
  targetLang: string;
  level: string;
}): Promise<ChatResponse> {
  const res = await fetchWithTimeout(
    '/api/chat',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    32_000
  );
  const data = await parseJsonResponse<ChatResponse>(res);
  return {
    ...data,
    providerUsed: res.headers.get('x-ai-provider-used') || undefined,
    providerName: res.headers.get('x-ai-provider-name') || undefined,
    modelUsed: res.headers.get('x-ai-model-used') || undefined,
    fellBackFrom: res.headers.get('x-ai-fallback-from') || undefined,
  };
}

export interface GeneratedPhrase {
  text: string;
  phonetic: string;
  translation: string;
  focusSound: string;
}

export async function fetchPronunciationPhrases(params: {
  targetLang: string;
  nativeLang: string;
  level: string;
  topic?: string;
}): Promise<{ phrases: GeneratedPhrase[] }> {
  const res = await fetchWithTimeout(
    '/api/pronunciation/phrase',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    32_000
  );
  return parseJsonResponse<{ phrases: GeneratedPhrase[] }>(res);
}

export interface PronunciationCoachingResult {
  summary: string;
  suggestedModel: string;
  clarityNote: string;
  tips: Array<{
    segment: string;
    guidance: string;
    mouthHint: string;
  }>;
  grammarNote: string;
}

export async function analyzePronunciation(params: {
  expected: string;
  spoken: string;
  targetLang: string;
  nativeLang: string;
  level: string;
  missingWords: string[];
  substitutedPairs: Array<{ expected: string; spoken: string }>;
}): Promise<PronunciationCoachingResult> {
  const res = await fetchWithTimeout(
    '/api/pronunciation/analyze',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    32_000
  );
  return parseJsonResponse<PronunciationCoachingResult>(res);
}

export interface GrammarLessonResponse {
  title: string;
  overview: string;
  coreFormula: string;
  rules: Array<{
    heading: string;
    explanation: string;
    exampleTarget: string;
    examplePronunciation: string;
    exampleNative: string;
  }>;
  commonMistakes: Array<{
    incorrect: string;
    correct: string;
    why: string;
  }>;
  exercises: Array<{
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  }>;
}

export async function fetchGrammarLesson(params: {
  topic: string;
  targetLang: string;
  nativeLang: string;
  level: string;
}): Promise<GrammarLessonResponse> {
  const res = await fetchWithTimeout(
    '/api/grammar/lesson',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    35_000
  );
  return parseJsonResponse<GrammarLessonResponse>(res);
}

export interface GeneratedVocabWord {
  word: string;
  pronunciation: string;
  partOfSpeech: string;
  meaning: string;
  example: string;
  exampleTranslation: string;
  synonyms: string[];
  antonyms: string[];
}

export async function fetchVocabularyPack(params: {
  targetLang: string;
  nativeLang: string;
  level: string;
  topic: string;
}): Promise<{ words: GeneratedVocabWord[] }> {
  const res = await fetchWithTimeout(
    '/api/vocabulary/generate',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    35_000
  );
  return parseJsonResponse<{ words: GeneratedVocabWord[] }>(res);
}

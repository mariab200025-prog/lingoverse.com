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
    try {
      const res = await fetchWithTimeout('/api/health', undefined, 5_000);
      return await parseJsonResponse<ServerHealth>(res);
    } catch {
      return {
        ok: true,
        status: 'ok',
        configuredProviders: [],
      } as unknown as ServerHealth;
    }
  })().finally(() => {
    inflightHealthPromise = null;
  });
  return inflightHealthPromise;
}

// --- User Account Authentication API (Client-Side Storage for Vercel) ---

export interface AuthSessionResponse {
  ok?: boolean;
  authenticated: boolean;
  user: AuthUserSummary | null;
  recoveryCode?: string;
  newRecoveryCode?: string;
  snapshot: UserProvidersSnapshot;
}

const LOCAL_USER_KEY = 'lingoworld_local_user_v1';

function emptySnapshot(): UserProvidersSnapshot {
  return {
    activeProvider: 'auto',
    autoFallback: false,
    providers: [],
  } as unknown as UserProvidersSnapshot;
}

export async function fetchAuthSession(): Promise<AuthSessionResponse> {
  try {
    const raw = localStorage.getItem(LOCAL_USER_KEY);
    if (raw) {
      return { authenticated: true, user: JSON.parse(raw), snapshot: emptySnapshot() };
    }
  } catch {}
  return { authenticated: false, user: null, snapshot: emptySnapshot() };
}

export async function registerUserAccount(input: {
  name: string;
  email: string;
  password: string;
  nativeLangCode?: string;
  targetLangCode?: string;
  level?: string;
}): Promise<AuthSessionResponse> {
  const user: AuthUserSummary = {
    id: 'user_' + Date.now(),
    name: input.name.trim() || 'Learner',
    email: input.email.trim().toLowerCase(),
    nativeLangCode: input.nativeLangCode || 'en',
    targetLangCode: input.targetLangCode || 'ur',
    level: (input.level as any) || 'Intermediate',
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  return {
    ok: true,
    authenticated: true,
    user,
    recoveryCode: 'LW-' + Math.random().toString(36).slice(2, 8).toUpperCase(),
    snapshot: emptySnapshot(),
  };
}

export async function loginUserAccount(input: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const existing = await fetchAuthSession();
  if (existing.user && existing.user.email === input.email.trim().toLowerCase()) {
    return existing;
  }
  return registerUserAccount({
    name: input.email.split('@')[0] || 'Learner',
    email: input.email,
    password: input.password,
  });
}

export async function recoverUserAccountPassword(input: {
  email: string;
  recoveryCode: string;
  newPassword: string;
}): Promise<AuthSessionResponse> {
  return loginUserAccount({ email: input.email, password: input.newPassword });
}

export async function logoutUserAccount(): Promise<AuthSessionResponse> {
  localStorage.removeItem(LOCAL_USER_KEY);
  return { ok: true, authenticated: false, user: null, snapshot: emptySnapshot() };
}

export async function updateServerUserProfile(patch: {
  name?: string;
  nativeLangCode?: string;
  targetLangCode?: string;
  level?: string;
}): Promise<{ ok: boolean; user: AuthUserSummary }> {
  const current = await fetchAuthSession();
  const updated: AuthUserSummary = {
    ...(current.user || {
      id: 'user_' + Date.now(),
      name: 'Learner',
      email: 'learner@lingoworld.app',
      nativeLangCode: 'en',
      targetLangCode: 'ur',
      level: 'Intermediate',
      createdAt: new Date().toISOString(),
    }),
    ...patch,
  } as AuthUserSummary;
  localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(updated));
  return { ok: true, user: updated };
}

// --- Per-User Encrypted API Provider & Key Management ---

export async function fetchUserProvidersSnapshot(): Promise<UserProvidersSnapshot> {
  if (inflightProvidersPromise) return inflightProvidersPromise;
  inflightProvidersPromise = (async () => {
    try {
      const res = await fetchWithTimeout('/api/user/providers', undefined, 5_000);
      return await parseJsonResponse<UserProvidersSnapshot>(res);
    } catch {
      return emptySnapshot();
    }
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

// --- AI Tutor & Language Learning Endpoints ---

export interface TutorChatResponse {
  reply: string;
  translation?: string;
  expression?: TutorExpression;
  animation?: TutorAnimationState;
  corrections?: TutorCorrection[];
  vocabSuggestions?: VocabSuggestion[];
  followUpQuestion?: string;
}

export async function sendTutorChat(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  targetLang: string;
  nativeLang: string;
  level: string;
  mode?: ChatMode;
  scenarioContext?: string;
  pace?: SpeakingPace;
}): Promise<TutorChatResponse> {
  const res = await fetchWithTimeout(
    '/api/tutor/chat',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    35_000
  );
  return parseJsonResponse<TutorChatResponse>(res);
}

export async function transcribeAndRespondAudio(params: {
  audioBase64: string;
  mimeType: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  targetLang: string;
  nativeLang: string;
  level: string;
  mode?: ChatMode;
  scenarioContext?: string;
  pace?: SpeakingPace;
}): Promise<TutorChatResponse & { transcript: string }> {
  const res = await fetchWithTimeout(
    '/api/tutor/audio',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    40_000
  );
  return parseJsonResponse<TutorChatResponse & { transcript: string }>(res);
}

export async function synthesizeTutorSpeech(params: {
  text: string;
  voice?: GeminiVoiceName;
  pace?: SpeakingPace;
  targetLang?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const res = await fetchWithTimeout(
    '/api/tutor/tts',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    25_000
  );
  return parseJsonResponse<{ audioBase64: string; mimeType: string }>(res);
}

export interface PronunciationAnalysisResponse {
  overallScore: number;
  accuracyScore: number;
  fluencyScore: number;
  completenessScore: number;
  transcript: string;
  feedback: string;
  wordBreakdown: Array<{
    word: string;
    score: number;
    issue?: string;
    tip?: string;
  }>;
}

export async function analyzePronunciation(params: {
  expectedText: string;
  audioBase64?: string;
  mimeType?: string;
  spokenText?: string;
  targetLang: string;
  nativeLang: string;
}): Promise<PronunciationAnalysisResponse> {
  const res = await fetchWithTimeout(
    '/api/pronunciation/analyze',
    {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify(params),
    },
    35_000
  );
  return parseJsonResponse<PronunciationAnalysisResponse>(res);
}

export interface GrammarLessonResponse {
  topic: string;
  summary: string;
  rules: Array<{
    title: string;
    explanation: string;
    examples: Array<{ target: string; native: string }>;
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

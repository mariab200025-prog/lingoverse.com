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

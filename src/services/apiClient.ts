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

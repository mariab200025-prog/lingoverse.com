import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import path from 'path';
import type { Request, Response } from 'express';
import {
  AI_PROVIDER_CATALOG,
  PROVIDER_PRIORITY_ORDER,
  isApprovedLocalLoopbackUrl,
  isBuiltInProviderId,
  isPrivateOrBlockedIp,
  isValidModelId,
  maskApiKey,
  resolveAllowedModel,
  validateApiKeyFormat,
  validateCustomBaseUrl,
  validateLocalAiBaseUrl,
  type AiProviderCapabilities,
  type AiProviderModelOption,
  type BuiltInProviderId,
  type ConcreteAiProviderId,
  type ProviderTestState,
} from './providerConfig.ts';

export interface EncryptedSecretPayload {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface UserStoredProviderConfig {
  encryptedApiKey: EncryptedSecretPayload | null;
  maskedKey: string | null;
  selectedModel: string;
  baseUrl?: string;
  enabled: boolean;
  lastTestState: ProviderTestState;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  updatedAt: string;
}

export interface UserProviderPublicView {
  id: BuiltInProviderId;
  name: string;
  shortName: string;
  description: string;
  configured: boolean;
  enabled: boolean;
  maskedKey: string | null;
  selectedModel: string;
  defaultModel: string;
  baseUrl: string;
  allowBaseUrlEdit: boolean;
  apiKeyOptional: boolean;
  keyPrefixHint?: string;
  models: AiProviderModelOption[];
  capabilities: AiProviderCapabilities;
  lastTestState: ProviderTestState;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
}

export interface UserProvidersSnapshot {
  activeProvider: BuiltInProviderId | null;
  autoFallback: boolean;
  effectiveProviderId: BuiltInProviderId | null;
  effectiveProviderName: string | null;
  effectiveModel: string | null;
  anyProviderConfigured: boolean;
  providers: UserProviderPublicView[];
}

export interface StoredUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  recoveryCodeHash: string;
  nativeLangCode: string;
  targetLangCode: string;
  level: string;
  createdAt: string;
  updatedAt: string;
  vault: {
    activeProvider: BuiltInProviderId | null;
    autoFallback: boolean;
    providers: Partial<Record<BuiltInProviderId, UserStoredProviderConfig>>;
  };
}

export interface PublicUserProfile {
  id: string;
  name: string;
  email: string;
  nativeLangCode: string;
  targetLangCode: string;
  level: string;
  createdAt: string;
}

interface StoredSessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: number;
}

interface PersistedVaultDatabase {
  version: 2;
  users: StoredUserRecord[];
  sessions: StoredSessionRecord[];
}

export const SESSION_COOKIE_NAME = 'lw_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_DB_FILE = path.join(DATA_DIR, 'users-vault.json');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.vault.key');

let cachedMasterKey: Buffer | null = null;
let dbCache: PersistedVaultDatabase | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getOrCreateVaultMasterKey(envSecret = process.env.API_VAULT_SECRET): Buffer {
  if (envSecret && envSecret.trim().length >= 16) {
    return crypto.scryptSync(envSecret.trim(), 'lingoworld-user-api-vault-v2', 32);
  }
  if (cachedMasterKey) return cachedMasterKey;

  ensureDataDir();
  if (fs.existsSync(VAULT_KEY_FILE)) {
    const rawHex = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(rawHex)) {
      cachedMasterKey = Buffer.from(rawHex, 'hex');
      return cachedMasterKey;
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  try {
    fs.chmodSync(VAULT_KEY_FILE, 0o600);
  } catch {
    // Best effort on restricted filesystems
  }
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export function encryptApiSecret(
  plaintext: string,
  masterKey = getOrCreateVaultMasterKey()
): EncryptedSecretPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptApiSecret(
  payload: EncryptedSecretPayload,
  masterKey = getOrCreateVaultMasterKey()
): string {
  const iv = Buffer.from(payload.iv, 'base64');
  const tag = Buffer.from(payload.tag, 'base64');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function hashPassword(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(secret, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateRecoveryCode(): string {
  const raw = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `LW-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function loadDatabase(): PersistedVaultDatabase {
  if (dbCache) return dbCache;
  ensureDataDir();
  if (fs.existsSync(VAULT_DB_FILE)) {
    try {
      const raw = fs.readFileSync(VAULT_DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedVaultDatabase>;
      if (parsed && Array.isArray(parsed.users)) {
        const now = Date.now();
        dbCache = {
          version: 2,
          users: parsed.users,
          sessions: Array.isArray(parsed.sessions)
            ? parsed.sessions.filter((s) => s && typeof s.expiresAt === 'number' && s.expiresAt > now)
            : [],
        };
        return dbCache;
      }
    } catch {
      // Recover cleanly with empty store if file corrupted
    }
  }
  dbCache = { version: 2, users: [], sessions: [] };
  persistDatabase(dbCache);
  return dbCache;
}

function persistDatabase(db: PersistedVaultDatabase): void {
  ensureDataDir();
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.expiresAt > now).slice(-250);
  const tmpFile = `${VAULT_DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, VAULT_DB_FILE);
  try {
    fs.chmodSync(VAULT_DB_FILE, 0o600);
  } catch {
    // Best effort
  }
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().slice(0, 160);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function toPublicUser(user: StoredUserRecord): PublicUserProfile {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    nativeLangCode: user.nativeLangCode,
    targetLangCode: user.targetLangCode,
    level: user.level,
    createdAt: user.createdAt,
  };
}

export interface DirectoryLearnerSummary {
  id: string;
  name: string;
  nativeLangCode: string;
  targetLangCode: string;
  level: string;
}

export function listRegisteredUsersPublic(): DirectoryLearnerSummary[] {
  const db = loadDatabase();
  return db.users.map((u) => ({
    id: u.id,
    name: u.name,
    nativeLangCode: u.nativeLangCode,
    targetLangCode: u.targetLangCode,
    level: u.level,
  }));
}

function createSessionForUser(db: PersistedVaultDatabase, userId: string): {
  token: string;
  expiresAt: number;
} {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.sessions.push({
    tokenHash: hashSessionToken(token),
    userId,
    createdAt: new Date().toISOString(),
    expiresAt,
  });
  persistDatabase(db);
  return { token, expiresAt };
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function extractSessionTokenFromRequest(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && /^[a-f0-9]{64}$/i.test(cookieToken)) {
    return cookieToken;
  }
  const auth = req.header('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (/^[a-f0-9]{64}$/i.test(token)) {
      return token;
    }
  }
  return null;
}

export function setSessionCookie(res: Response, req: Request, token: string): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function getUserFromRequest(req: Request): StoredUserRecord | null {
  const token = extractSessionTokenFromRequest(req);
  if (!token) return null;
  const db = loadDatabase();
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  const session = db.sessions.find((s) => s.tokenHash === tokenHash && s.expiresAt > now);
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) ?? null;
}

export function registerUser(input: {
  name: unknown;
  email: unknown;
  password: unknown;
  nativeLangCode?: unknown;
  targetLangCode?: unknown;
  level?: unknown;
}):
  | { ok: true; user: PublicUserProfile; token: string; recoveryCode: string }
  | { ok: false; status: number; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';

  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Please enter your name (at least 2 characters).' };
  }
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }
  if (password.length < 6 || password.length > 128) {
    return {
      ok: false,
      status: 400,
      error: 'Password must be between 6 and 128 characters.',
    };
  }

  const db = loadDatabase();
  if (db.users.some((u) => u.email === email)) {
    return {
      ok: false,
      status: 409,
      error: 'An account with this email already exists. Please sign in instead.',
    };
  }

  const nowIso = new Date().toISOString();
  const recoveryCode = generateRecoveryCode();
  const user: StoredUserRecord = {
    id: `usr_${crypto.randomUUID()}`,
    name,
    email,
    passwordHash: hashPassword(password),
    recoveryCodeHash: hashPassword(recoveryCode),
    nativeLangCode:
      typeof input.nativeLangCode === 'string' && input.nativeLangCode.trim()
        ? input.nativeLangCode.trim().slice(0, 16)
        : 'en',
    targetLangCode:
      typeof input.targetLangCode === 'string' && input.targetLangCode.trim()
        ? input.targetLangCode.trim().slice(0, 16)
        : 'es',
    level:
      typeof input.level === 'string' && input.level.trim()
        ? input.level.trim().slice(0, 40)
        : 'Beginner',
    createdAt: nowIso,
    updatedAt: nowIso,
    vault: {
      // Strictly NO pre-installed or auto-activated developer API key
      activeProvider: null,
      autoFallback: false,
      providers: {},
    },
  };

  db.users.push(user);
  const session = createSessionForUser(db, user.id);

  return {
    ok: true,
    user: toPublicUser(user),
    token: session.token,
    recoveryCode,
  };
}

export function loginUser(input: {
  email: unknown;
  password: unknown;
}):
  | { ok: true; user: PublicUserProfile; token: string }
  | { ok: false; status: number; error: string } {
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';
  if (!email || !password) {
    return { ok: false, status: 400, error: 'Email and password are required.' };
  }

  const db = loadDatabase();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { ok: false, status: 401, error: 'Incorrect email or password.' };
  }

  const session = createSessionForUser(db, user.id);
  return {
    ok: true,
    user: toPublicUser(user),
    token: session.token,
  };
}

export function recoverUserPassword(input: {
  email: unknown;
  recoveryCode: unknown;
  newPassword: unknown;
}):
  | { ok: true; user: PublicUserProfile; token: string; newRecoveryCode: string }
  | { ok: false; status: number; error: string } {
  const email = normalizeEmail(input.email);
  const recoveryCode =
    typeof input.recoveryCode === 'string' ? input.recoveryCode.trim().toUpperCase() : '';
  const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';

  if (!email || !recoveryCode || newPassword.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'Email, recovery code, and a new password (min 6 characters) are required.',
    };
  }

  const db = loadDatabase();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(recoveryCode, user.recoveryCodeHash)) {
    return { ok: false, status: 401, error: 'Email or recovery code is invalid.' };
  }

  const newRecoveryCode = generateRecoveryCode();
  user.passwordHash = hashPassword(newPassword);
  user.recoveryCodeHash = hashPassword(newRecoveryCode);
  user.updatedAt = new Date().toISOString();

  // Invalidate older sessions on password reset
  db.sessions = db.sessions.filter((s) => s.userId !== user.id);
  const session = createSessionForUser(db, user.id);

  return {
    ok: true,
    user: toPublicUser(user),
    token: session.token,
    newRecoveryCode,
  };
}

export function logoutUserSession(req: Request): void {
  const token = extractSessionTokenFromRequest(req);
  if (!token) return;
  const db = loadDatabase();
  const tokenHash = hashSessionToken(token);
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
  if (db.sessions.length !== before) {
    persistDatabase(db);
  }
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: unknown;
    nativeLangCode?: unknown;
    targetLangCode?: unknown;
    level?: unknown;
  }
): { ok: true; user: PublicUserProfile } | { ok: false; status: number; error: string } {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'Account not found.' };

  if (typeof patch.name === 'string') {
    const clean = patch.name.trim().slice(0, 80);
    if (clean.length < 2) {
      return { ok: false, status: 400, error: 'Display name must be at least 2 characters.' };
    }
    user.name = clean;
  }
  if (typeof patch.nativeLangCode === 'string' && patch.nativeLangCode.trim()) {
    user.nativeLangCode = patch.nativeLangCode.trim().slice(0, 16);
  }
  if (typeof patch.targetLangCode === 'string' && patch.targetLangCode.trim()) {
    user.targetLangCode = patch.targetLangCode.trim().slice(0, 16);
  }
  if (typeof patch.level === 'string' && patch.level.trim()) {
    user.level = patch.level.trim().slice(0, 40);
  }
  user.updatedAt = new Date().toISOString();
  persistDatabase(db);
  return { ok: true, user: toPublicUser(user) };
}

function getUserRecordById(userId: string): StoredUserRecord | null {
  const db = loadDatabase();
  return db.users.find((u) => u.id === userId) ?? null;
}

export function isUserProviderConfigured(
  user: StoredUserRecord,
  providerId: BuiltInProviderId
): boolean {
  const entry = user.vault.providers[providerId];
  if (!entry) return false;
  if (providerId === 'local') {
    return Boolean(entry.baseUrl && entry.baseUrl.trim().length > 0 && entry.enabled);
  }
  return Boolean(entry.encryptedApiKey && entry.enabled);
}

export function getUserProvidersSnapshot(userId: string): UserProvidersSnapshot {
  const user = getUserRecordById(userId);
  if (!user) {
    return {
      activeProvider: null,
      autoFallback: false,
      effectiveProviderId: null,
      effectiveProviderName: null,
      effectiveModel: null,
      anyProviderConfigured: false,
      providers: PROVIDER_PRIORITY_ORDER.map((id) => {
        const def = AI_PROVIDER_CATALOG[id];
        return {
          id,
          name: def.name,
          shortName: def.shortName,
          description: def.description,
          configured: false,
          enabled: false,
          maskedKey: null,
          selectedModel: def.defaultModel,
          defaultModel: def.defaultModel,
          baseUrl: def.defaultBaseUrl,
          allowBaseUrlEdit: def.allowBaseUrlEdit,
          apiKeyOptional: Boolean(def.apiKeyOptional),
          keyPrefixHint: def.keyPrefixHint,
          models: def.models,
          capabilities: def.capabilities,
          lastTestState: 'not_configured',
          lastTestedAt: null,
          lastTestMessage: null,
        };
      }),
    };
  }

  const providers: UserProviderPublicView[] = PROVIDER_PRIORITY_ORDER.map((id) => {
    const def = AI_PROVIDER_CATALOG[id];
    const saved = user.vault.providers[id];
    const configured = isUserProviderConfigured(user, id);
    return {
      id,
      name: def.name,
      shortName: def.shortName,
      description: def.description,
      configured,
      enabled: saved ? saved.enabled : false,
      maskedKey: saved?.maskedKey ?? null,
      selectedModel: saved?.selectedModel || def.defaultModel,
      defaultModel: def.defaultModel,
      baseUrl: saved?.baseUrl || def.defaultBaseUrl,
      allowBaseUrlEdit: def.allowBaseUrlEdit,
      apiKeyOptional: Boolean(def.apiKeyOptional),
      keyPrefixHint: def.keyPrefixHint,
      models: def.models,
      capabilities: def.capabilities,
      lastTestState: configured ? saved?.lastTestState || 'untested' : 'not_configured',
      lastTestedAt: saved?.lastTestedAt ?? null,
      lastTestMessage: saved?.lastTestMessage ?? null,
    };
  });

  const activeId = user.vault.activeProvider;
  const activeEntry =
    activeId && providers.find((p) => p.id === activeId && p.configured && p.enabled);
  const firstConfigured = providers.find((p) => p.configured && p.enabled);
  const effective = activeEntry ?? firstConfigured ?? null;

  return {
    activeProvider: activeId,
    autoFallback: Boolean(user.vault.autoFallback),
    effectiveProviderId: effective?.id ?? null,
    effectiveProviderName: effective?.name ?? null,
    effectiveModel: effective?.selectedModel ?? null,
    anyProviderConfigured: providers.some((p) => p.configured && p.enabled),
    providers,
  };
}

export function getUserDecryptedKey(
  userId: string,
  providerId: BuiltInProviderId
): string | null {
  const user = getUserRecordById(userId);
  if (!user) return null;
  const saved = user.vault.providers[providerId];
  if (!saved || !saved.encryptedApiKey) return null;
  try {
    return decryptApiSecret(saved.encryptedApiKey);
  } catch {
    return null;
  }
}

export function getUserProviderBaseUrl(
  userId: string,
  providerId: BuiltInProviderId
): string {
  const user = getUserRecordById(userId);
  const def = AI_PROVIDER_CATALOG[providerId];
  const saved = user?.vault.providers[providerId];
  return saved?.baseUrl || def.defaultBaseUrl;
}

export function getUserProviderModel(
  userId: string,
  providerId: BuiltInProviderId
): string {
  const user = getUserRecordById(userId);
  const def = AI_PROVIDER_CATALOG[providerId];
  const saved = user?.vault.providers[providerId];
  return saved?.selectedModel || def.defaultModel;
}

export function getUserOrderedConfiguredProviders(
  userId: string,
  preferredProvider?: BuiltInProviderId | 'auto'
): BuiltInProviderId[] {
  const user = getUserRecordById(userId);
  if (!user) return [];
  const configured = PROVIDER_PRIORITY_ORDER.filter((id) => isUserProviderConfigured(user, id));
  if (configured.length === 0) return [];

  const chosen =
    preferredProvider && preferredProvider !== 'auto'
      ? preferredProvider
      : user.vault.activeProvider;

  if (!chosen) return [];
  if (!user.vault.autoFallback) {
    return configured.includes(chosen) ? [chosen] : [];
  }
  if (!configured.includes(chosen)) {
    return configured;
  }
  return [chosen, ...configured.filter((id) => id !== chosen)];
}

export function saveUserProviderConfig(
  userId: string,
  providerId: BuiltInProviderId,
  input: {
    apiKey?: unknown;
    selectedModel?: unknown;
    baseUrl?: unknown;
    enabled?: unknown;
    activate?: unknown;
    autoFallback?: unknown;
  }
):
  | { ok: true; snapshot: UserProvidersSnapshot }
  | { ok: false; status: number; error: string } {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'Account not found.' };

  const def = AI_PROVIDER_CATALOG[providerId];
  const existing = user.vault.providers[providerId];

  let nextEncrypted = existing?.encryptedApiKey ?? null;
  let nextMasked = existing?.maskedKey ?? null;

  if (typeof input.apiKey === 'string') {
    const trimmedKey = input.apiKey.trim();
    if (trimmedKey.length > 0) {
      if (!def.apiKeyOptional || trimmedKey.length > 0) {
        const check = validateApiKeyFormat(providerId, trimmedKey);
        if (!check.valid) {
          return {
            ok: false,
            status: 400,
            error: check.reason || 'Invalid API key format.',
          };
        }
      }
      nextEncrypted = encryptApiSecret(trimmedKey);
      nextMasked = maskApiKey(trimmedKey) || '••••••••••••';
    }
  }

  let nextBaseUrl = existing?.baseUrl || def.defaultBaseUrl;
  if (def.allowBaseUrlEdit && typeof input.baseUrl === 'string' && input.baseUrl.trim()) {
    const cleanUrl = input.baseUrl.trim();
    if (providerId === 'local') {
      const check = validateLocalAiBaseUrl(cleanUrl);
      if (!check.valid || !check.normalized) {
        return { ok: false, status: 400, error: check.error || 'Invalid Local AI URL.' };
      }
      nextBaseUrl = check.normalized;
    } else {
      const check = validateCustomBaseUrl(cleanUrl);
      if (!check.valid || !check.normalized) {
        return { ok: false, status: 400, error: check.error || 'Invalid HTTPS Base URL.' };
      }
      nextBaseUrl = check.normalized;
    }
  }

  let nextModel = existing?.selectedModel || def.defaultModel;
  if (typeof input.selectedModel === 'string' && input.selectedModel.trim()) {
    const rawModel = input.selectedModel.trim();
    if (providerId === 'gemini') {
      nextModel = resolveAllowedModel('gemini', rawModel, false);
    } else {
      if (!isValidModelId(rawModel)) {
        return { ok: false, status: 400, error: 'Invalid model ID format.' };
      }
      nextModel = rawModel;
    }
  }

  const nextEnabled =
    typeof input.enabled === 'boolean'
      ? input.enabled
      : Boolean(nextEncrypted || (providerId === 'local' && nextBaseUrl));

  user.vault.providers[providerId] = {
    encryptedApiKey: nextEncrypted,
    maskedKey: nextMasked,
    selectedModel: nextModel,
    baseUrl: nextBaseUrl,
    enabled: nextEnabled,
    lastTestState:
      typeof input.apiKey === 'string' && input.apiKey.trim().length > 0
        ? existing?.lastTestState === 'connected'
          ? 'connected'
          : 'untested'
        : existing?.lastTestState || 'untested',
    lastTestedAt: existing?.lastTestedAt ?? null,
    lastTestMessage: existing?.lastTestMessage ?? null,
    updatedAt: new Date().toISOString(),
  };

  if (typeof input.autoFallback === 'boolean') {
    user.vault.autoFallback = input.autoFallback;
  }

  if (input.activate === true && nextEnabled && (nextEncrypted || providerId === 'local')) {
    user.vault.activeProvider = providerId;
  } else if (!nextEnabled && user.vault.activeProvider === providerId) {
    user.vault.activeProvider = null;
  }

  user.updatedAt = new Date().toISOString();
  persistDatabase(db);
  return { ok: true, snapshot: getUserProvidersSnapshot(userId) };
}

export function deleteUserProviderKey(
  userId: string,
  providerId: BuiltInProviderId
): { ok: true; snapshot: UserProvidersSnapshot } | { ok: false; status: number; error: string } {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'Account not found.' };

  delete user.vault.providers[providerId];
  if (user.vault.activeProvider === providerId) {
    const nextConfigured = PROVIDER_PRIORITY_ORDER.find((id) => isUserProviderConfigured(user, id));
    user.vault.activeProvider = nextConfigured ?? null;
  }
  user.updatedAt = new Date().toISOString();
  persistDatabase(db);
  return { ok: true, snapshot: getUserProvidersSnapshot(userId) };
}

export function activateUserProvider(
  userId: string,
  providerId: BuiltInProviderId,
  selectedModel?: unknown
): { ok: true; snapshot: UserProvidersSnapshot } | { ok: false; status: number; error: string } {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'Account not found.' };

  if (!isUserProviderConfigured(user, providerId)) {
    return {
      ok: false,
      status: 400,
      error: `Enter and save your ${AI_PROVIDER_CATALOG[providerId].name} API key first.`,
    };
  }

  if (typeof selectedModel === 'string' && selectedModel.trim()) {
    const entry = user.vault.providers[providerId]!;
    entry.selectedModel =
      providerId === 'gemini'
        ? resolveAllowedModel('gemini', selectedModel.trim(), false)
        : isValidModelId(selectedModel.trim())
          ? selectedModel.trim()
          : entry.selectedModel;
    entry.updatedAt = new Date().toISOString();
  }

  user.vault.activeProvider = providerId;
  user.updatedAt = new Date().toISOString();
  persistDatabase(db);
  return { ok: true, snapshot: getUserProvidersSnapshot(userId) };
}

export function updateUserRoutingPolicy(
  userId: string,
  input: { autoFallback?: unknown; activeProvider?: unknown }
): { ok: true; snapshot: UserProvidersSnapshot } | { ok: false; status: number; error: string } {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, status: 404, error: 'Account not found.' };

  if (typeof input.autoFallback === 'boolean') {
    user.vault.autoFallback = input.autoFallback;
  }
  if (input.activeProvider === null || input.activeProvider === '') {
    user.vault.activeProvider = null;
  } else if (isBuiltInProviderId(input.activeProvider)) {
    if (!isUserProviderConfigured(user, input.activeProvider)) {
      return {
        ok: false,
        status: 400,
        error: `${AI_PROVIDER_CATALOG[input.activeProvider].name} has no saved key yet.`,
      };
    }
    user.vault.activeProvider = input.activeProvider;
  }

  user.updatedAt = new Date().toISOString();
  persistDatabase(db);
  return { ok: true, snapshot: getUserProvidersSnapshot(userId) };
}

export function recordUserProviderTestResult(
  userId: string,
  providerId: BuiltInProviderId,
  state: ProviderTestState,
  message: string,
  modelUsed?: string
): void {
  const db = loadDatabase();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return;
  const entry = user.vault.providers[providerId];
  if (!entry) return;
  entry.lastTestState = state;
  entry.lastTestedAt = new Date().toISOString();
  entry.lastTestMessage = message.slice(0, 260);
  if (modelUsed && isValidModelId(modelUsed)) {
    entry.selectedModel = modelUsed;
  }
  persistDatabase(db);
}

/**
 * Runtime DNS-resolved SSRF check executed before fetching any custom HTTPS endpoint.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<string> {
  const syntax = validateCustomBaseUrl(rawUrl);
  if (!syntax.valid || !syntax.normalized) {
    throw new Error(syntax.error || 'Invalid custom API Base URL.');
  }
  const parsed = new URL(syntax.normalized);
  const host = parsed.hostname;
  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve hostname "${host}". Verify the API Base URL.`);
  }
  if (!records || records.length === 0) {
    throw new Error(`Hostname "${host}" resolved to no IP addresses.`);
  }
  for (const r of records) {
    if (isPrivateOrBlockedIp(r.address)) {
      throw new Error(
        `Blocked outbound request: "${host}" resolves to a private or restricted network address.`
      );
    }
  }
  return syntax.normalized;
}

export function isLocalLoopbackEnabled(): boolean {
  return process.env.ALLOW_LOCAL_AI_LOOPBACK?.trim().toLowerCase() === 'true';
}

export async function assertSafeOutboundLocalUrl(rawUrl: string): Promise<string> {
  const check = validateLocalAiBaseUrl(rawUrl);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || 'Invalid Local AI Model base URL.');
  }
  if (check.isLoopback && isApprovedLocalLoopbackUrl(check.normalized)) {
    if (!isLocalLoopbackEnabled()) {
      throw new Error(
        'Localhost daemon access requires ALLOW_LOCAL_AI_LOOPBACK=true when self-hosting locally, or use an HTTPS tunnel URL.'
      );
    }
    return check.normalized;
  }
  return assertSafeOutboundUrl(check.normalized);
}

export function isOriginAllowedForCookieWrite(req: Request): boolean {
  const origin = req.header('origin');
  if (!origin) return true; // non-browser curl / same-origin form
  const host = req.header('host')?.toLowerCase();
  const forwardedHost = req.header('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  if (!host && !forwardedHost) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost === host || (Boolean(forwardedHost) && originHost === forwardedHost);
  } catch {
    return false;
  }
}

export function _resetVaultCacheForTests(): void {
  dbCache = null;
}

import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { attachGlobalChatWebSocket, registerGlobalChatRoutes } from './server/globalChat.ts';
import { LruTtlCache } from './src/utils/lruCache.ts';
import {
  ALLOWED_VOICES,
  CHAT_MODEL,
  TTS_MODEL,
  TRANSCRIBE_MODEL,
  normalizeGeminiError,
  streamSpeechPcm,
  type GeminiVoiceName,
  type HistoryTurn,
} from './server/geminiService.ts';
import {
  fetchProviderModelsForUser,
  getUserGeminiTtsKey,
  routedChatReply,
  routedGrammarLesson,
  routedPronunciationCoaching,
  routedPronunciationPhrases,
  routedSpeakingTurn,
  routedSynthesizeSpeechWav,
  routedTranscribeAudio,
  routedVocabularyPack,
  testAiProviderForUser,
  type AiRoutingOptions,
} from './server/aiProviderRouter.ts';
import {
  isBuiltInProviderId,
  redactSecretTokens,
  type BuiltInProviderId,
} from './server/providerConfig.ts';
import {
  activateUserProvider,
  clearSessionCookie,
  deleteUserProviderKey,
  getUserFromRequest,
  getUserProvidersSnapshot,
  isOriginAllowedForCookieWrite,
  loginUser,
  logoutUserSession,
  recoverUserPassword,
  registerUser,
  saveUserProviderConfig,
  setSessionCookie,
  toPublicUser,
  updateUserProfile,
  updateUserRoutingPolicy,
  type StoredUserRecord,
} from './server/authAndVault.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface AuthenticatedRequest extends Request {
  user?: StoredUserRecord;
}

const rateBuckets = new Map<string, number[]>();
function createRateLimiter(maxRequests: number, windowMs: number, customError?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const list = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxRequests) {
      res.status(429).json({
        error:
          customError ||
          'Too many requests in a short window. Please pause a few seconds and try again.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

function requireCsrfSafeOrigin(req: Request, res: Response, next: NextFunction) {
  if (!isOriginAllowedForCookieWrite(req)) {
    res.status(403).json({
      error: 'Cross-origin state mutation blocked.',
      code: 'CSRF_ORIGIN_BLOCKED',
    });
    return;
  }
  next();
}

function requireUserSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = getUserFromRequest(req);
  if (!user) {
    res.status(401).json({
      error: 'Please sign in or create a free account to use AI features and save your own API keys.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  req.user = user;
  next();
}

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeHistory(value: unknown): HistoryTurn[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is { role: unknown; text: unknown } =>
        Boolean(item && typeof item === 'object')
    )
    .map((item) => ({
      role: (item.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
      text: sanitizeString(item.text, 1200),
    }))
    .filter((item) => item.text.length > 0)
    .slice(-18);
}

function extractRouting(req: AuthenticatedRequest): AiRoutingOptions {
  const userId = req.user?.id || '';
  const headerProvider = req.header('x-ai-provider');
  const headerModel = req.header('x-ai-model');

  const bodyProvider = typeof req.body?.provider === 'string' ? req.body.provider : undefined;
  const bodyModel = typeof req.body?.model === 'string' ? req.body.model : undefined;

  return {
    userId,
    provider: bodyProvider ?? (headerProvider && headerProvider !== 'auto' ? headerProvider : undefined),
    model: bodyModel ?? headerModel,
  };
}

function attachProviderHeaders(
  res: Response,
  routed: {
    providerUsed: string;
    providerName: string;
    modelUsed: string;
    fellBackFrom?: string;
    fellBackFromName?: string;
  }
) {
  res.setHeader('X-AI-Provider-Used', routed.providerUsed);
  res.setHeader('X-AI-Provider-Name', routed.providerName);
  res.setHeader('X-AI-Model-Used', routed.modelUsed);
  if (routed.fellBackFrom) {
    res.setHeader('X-AI-Fallback-From', routed.fellBackFromName || routed.fellBackFrom);
  }
}

const ttsWavCache = new LruTtlCache<Buffer>(40, 10 * 60 * 1000);
const TTS_CACHE_MAX_CHARS = 320;
const COMPRESSIBLE_CT_RE =
  /json|javascript|ecmascript|text\/html|text\/css|text\/plain|svg\+xml|xml/i;
const GZIP_MIN_BYTES = 512;
const GZIP_MAX_BUFFER_BYTES = 8 * 1024 * 1024;

function gzipResponseMiddleware(req: Request, res: Response, next: NextFunction) {
  if (
    req.method === 'HEAD' ||
    req.path === '/api/tts/stream' ||
    req.path === '/api/tts'
  ) {
    next();
    return;
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) {
    next();
    return;
  }

  const origWriteHead = res.writeHead.bind(res);
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  let decided = false;
  let shouldBuffer = false;
  let totalBytes = 0;
  const chunks: Buffer[] = [];

  const restoreNative = () => {
    res.writeHead = origWriteHead;
    res.write = origWrite;
    res.end = origEnd;
  };

  const canCompressResponse = (): boolean => {
    if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) return false;
    if (res.getHeader('content-encoding')) return false;
    const ct = String(res.getHeader('content-type') || '');
    return COMPRESSIBLE_CT_RE.test(ct);
  };

  const flushRawPassthrough = () => {
    restoreNative();
    if (chunks.length > 0) {
      for (const c of chunks) {
        origWrite(c);
      }
      chunks.length = 0;
      totalBytes = 0;
    }
  };

  res.writeHead = function (
    statusCode: number,
    statusMessageOrHeaders?: unknown,
    maybeHeaders?: unknown
  ) {
    res.statusCode = statusCode;
    let headersObj: Record<string, unknown> | undefined;
    if (typeof statusMessageOrHeaders === 'string') {
      res.statusMessage = statusMessageOrHeaders;
      if (maybeHeaders && typeof maybeHeaders === 'object') {
        headersObj = maybeHeaders as Record<string, unknown>;
      }
    } else if (statusMessageOrHeaders && typeof statusMessageOrHeaders === 'object') {
      headersObj = statusMessageOrHeaders as Record<string, unknown>;
    }
    if (headersObj) {
      for (const [k, v] of Object.entries(headersObj)) {
        if (v !== undefined) {
          res.setHeader(k, v as string | number | readonly string[]);
        }
      }
    }
    if (!decided) {
      decided = true;
      shouldBuffer = canCompressResponse();
    }
    if (!shouldBuffer) {
      restoreNative();
      return origWriteHead(res.statusCode, res.statusMessage);
    }
    res.removeHeader('content-length');
    return res;
  } as typeof res.writeHead;

  res.write = function (
    chunk: unknown,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ) {
    if (!decided) {
      decided = true;
      shouldBuffer = canCompressResponse();
      if (shouldBuffer) {
        res.removeHeader('content-length');
      }
    }
    if (!shouldBuffer) {
      flushRawPassthrough();
      return origWrite(chunk as Uint8Array, encodingOrCb as BufferEncoding, cb);
    }
    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const doneCb = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(String(chunk), encoding || 'utf8');
    if (totalBytes + buf.length > GZIP_MAX_BUFFER_BYTES) {
      shouldBuffer = false;
      flushRawPassthrough();
      return origWrite(buf, doneCb as unknown as BufferEncoding);
    }
    chunks.push(buf);
    totalBytes += buf.length;
    doneCb?.();
    return true;
  } as typeof res.write;

  res.end = function (
    chunk?: unknown,
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void
  ) {
    let payload: unknown = chunk;
    let encoding: BufferEncoding | undefined =
      typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const doneCb =
      typeof chunk === 'function'
        ? (chunk as () => void)
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : cb;
    if (typeof chunk === 'function') {
      payload = undefined;
      encoding = undefined;
    }

    if (!decided) {
      decided = true;
      shouldBuffer = canCompressResponse();
    }
    if (!shouldBuffer) {
      flushRawPassthrough();
      return origEnd(payload as Uint8Array, encoding as BufferEncoding, doneCb);
    }

    restoreNative();
    if (payload !== undefined && payload !== null) {
      const buf = Buffer.isBuffer(payload)
        ? payload
        : Buffer.from(String(payload), encoding || 'utf8');
      chunks.push(buf);
      totalBytes += buf.length;
    }

    const raw = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
    chunks.length = 0;

    if (raw.length < GZIP_MIN_BYTES) {
      res.setHeader('Content-Length', raw.length);
      return origEnd(raw, doneCb);
    }

    zlib.gzip(raw, { level: 6 }, (err, gz) => {
      if (err || res.destroyed || res.writableEnded) {
        if (!res.destroyed && !res.writableEnded) {
          res.setHeader('Content-Length', raw.length);
          origEnd(raw, doneCb);
        }
        return;
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', gz.length);
      origEnd(gz, doneCb);
    });
    return res;
  } as typeof res.end;

  next();
}

async function synthesizeCachedTtsWav(
  options: {
    text: string;
    voice: GeminiVoiceName;
    pace: 'slow' | 'normal' | 'brisk';
    targetLang?: string;
  },
  routing: AiRoutingOptions
): Promise<Buffer> {
  if (options.text.length > TTS_CACHE_MAX_CHARS) {
    return routedSynthesizeSpeechWav(options, routing);
  }
  const snap = getUserProvidersSnapshot(routing.userId);
  const key = [
    routing.userId,
    options.voice,
    options.pace,
    options.targetLang || '',
    snap.effectiveProviderId || '',
    snap.effectiveModel || '',
    options.text,
  ].join('|');

  const cached = ttsWavCache.get(key);
  if (cached) return cached;

  const wavBuffer = await routedSynthesizeSpeechWav(options, routing);
  ttsWavCache.set(key, wavBuffer);
  return wavBuffer;
}

async function startServer() {
  const app = express();
  app.use(gzipResponseMiddleware);
  app.use(express.json({ limit: '12mb' }));

  const aiLimiter = createRateLimiter(45, 60_000);
  const ttsLimiter = createRateLimiter(50, 60_000);
  const testLimiter = createRateLimiter(20, 60_000);
  const authLimiter = createRateLimiter(
    20,
    5 * 60_000,
    'Too many authentication attempts. Please wait a few minutes and try again.'
  );
  const writeLimiter = createRateLimiter(60, 60_000);

  // Public health endpoint (reports ONLY booleans/user capability for current request cookie, never raw keys)
  app.get('/api/health', (req: AuthenticatedRequest, res) => {
    const user = getUserFromRequest(req);
    const snap = user ? getUserProvidersSnapshot(user.id) : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      authenticated: Boolean(user),
      user: user ? toPublicUser(user) : null,
      anyProviderConfigured: snap ? snap.anyProviderConfigured : false,
      activeProvider: snap?.activeProvider ?? null,
      effectiveProviderId: snap?.effectiveProviderId ?? null,
      effectiveProviderName: snap?.effectiveProviderName ?? null,
      effectiveModel: snap?.effectiveModel ?? null,
      autoFallback: snap?.autoFallback ?? false,
      providers: snap ? snap.providers : getUserProvidersSnapshot('').providers,
      models: {
        chat: CHAT_MODEL,
        tts: TTS_MODEL,
        transcribe: TRANSCRIBE_MODEL,
      },
      voices: ALLOWED_VOICES,
    });
  });

  // --- User Account Auth Routes (per-user salted scrypt + HttpOnly cookie session) ---
  app.get('/api/auth/me', (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = getUserFromRequest(req);
    if (!user) {
      res.json({
        authenticated: false,
        user: null,
        snapshot: getUserProvidersSnapshot(''),
      });
      return;
    }
    res.json({
      authenticated: true,
      user: toPublicUser(user),
      snapshot: getUserProvidersSnapshot(user.id),
    });
  });

  app.post('/api/auth/register', authLimiter, requireCsrfSafeOrigin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = registerUser({
      name: req.body?.name,
      email: req.body?.email,
      password: req.body?.password,
      nativeLangCode: req.body?.nativeLangCode,
      targetLangCode: req.body?.targetLangCode,
      level: req.body?.level,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(res, req, result.token);
    res.status(201).json({
      ok: true,
      authenticated: true,
      user: result.user,
      recoveryCode: result.recoveryCode,
      snapshot: getUserProvidersSnapshot(result.user.id),
    });
  });

  app.post('/api/auth/login', authLimiter, requireCsrfSafeOrigin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = loginUser({
      email: req.body?.email,
      password: req.body?.password,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(res, req, result.token);
    res.json({
      ok: true,
      authenticated: true,
      user: result.user,
      snapshot: getUserProvidersSnapshot(result.user.id),
    });
  });

  app.post('/api/auth/recover', authLimiter, requireCsrfSafeOrigin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = recoverUserPassword({
      email: req.body?.email,
      recoveryCode: req.body?.recoveryCode,
      newPassword: req.body?.newPassword,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(res, req, result.token);
    res.json({
      ok: true,
      authenticated: true,
      user: result.user,
      newRecoveryCode: result.newRecoveryCode,
      snapshot: getUserProvidersSnapshot(result.user.id),
    });
  });

  app.post('/api/auth/logout', requireCsrfSafeOrigin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    logoutUserSession(req);
    clearSessionCookie(res, req);
    res.json({
      ok: true,
      authenticated: false,
      user: null,
      snapshot: getUserProvidersSnapshot(''),
    });
  });

  app.put(
    '/api/auth/profile',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const result = updateUserProfile(req.user!.id, {
        name: req.body?.name,
        nativeLangCode: req.body?.nativeLangCode,
        targetLangCode: req.body?.targetLangCode,
        level: req.body?.level,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, user: result.user });
    }
  );

  // --- Per-User Encrypted API Provider & Key Vault Routes ---
  app.get('/api/user/providers', requireUserSession, (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getUserProvidersSnapshot(req.user!.id));
  });

  app.put(
    '/api/user/providers/:id',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawId = req.params.id;
      if (!isBuiltInProviderId(rawId)) {
        res.status(400).json({ error: 'Invalid provider ID.' });
        return;
      }
      const saved = saveUserProviderConfig(req.user!.id, rawId as BuiltInProviderId, {
        apiKey: req.body?.apiKey,
        selectedModel: req.body?.selectedModel,
        baseUrl: req.body?.baseUrl,
        enabled: req.body?.enabled,
        activate: req.body?.activate,
        autoFallback: req.body?.autoFallback,
      });
      if (!saved.ok) {
        res.status(saved.status).json({ error: saved.error });
        return;
      }
      ttsWavCache.clear();
      res.json({ ok: true, snapshot: saved.snapshot });
    }
  );

  app.delete(
    '/api/user/providers/:id',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawId = req.params.id;
      if (!isBuiltInProviderId(rawId)) {
        res.status(400).json({ error: 'Invalid provider ID.' });
        return;
      }
      const removed = deleteUserProviderKey(req.user!.id, rawId as BuiltInProviderId);
      if (!removed.ok) {
        res.status(removed.status).json({ error: removed.error });
        return;
      }
      ttsWavCache.clear();
      res.json({ ok: true, snapshot: removed.snapshot });
    }
  );

  app.post(
    '/api/user/providers/:id/test',
    requireCsrfSafeOrigin,
    requireUserSession,
    testLimiter,
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawId = req.params.id;
      if (!isBuiltInProviderId(rawId)) {
        res.status(400).json({ error: 'Invalid provider ID.' });
        return;
      }
      try {
        const result = await testAiProviderForUser({
          userId: req.user!.id,
          providerId: rawId as BuiltInProviderId,
          apiKeyOverride: typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined,
          modelOverride: typeof req.body?.model === 'string' ? req.body.model : undefined,
          baseUrlOverride: typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined,
        });
        res.json({
          result,
          snapshot: getUserProvidersSnapshot(req.user!.id),
        });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res.status(normalized.status).json({
          error: redactSecretTokens(normalized.message),
        });
      }
    }
  );

  app.post(
    '/api/user/providers/:id/models',
    requireCsrfSafeOrigin,
    requireUserSession,
    testLimiter,
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawId = req.params.id;
      if (!isBuiltInProviderId(rawId)) {
        res.status(400).json({ error: 'Invalid provider ID.' });
        return;
      }
      const result = await fetchProviderModelsForUser({
        userId: req.user!.id,
        providerId: rawId as BuiltInProviderId,
        apiKeyOverride: typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined,
        baseUrlOverride: typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined,
      });
      res.json({
        ...result,
        snapshot: getUserProvidersSnapshot(req.user!.id),
      });
    }
  );

  app.post(
    '/api/user/providers/:id/activate',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawId = req.params.id;
      if (!isBuiltInProviderId(rawId)) {
        res.status(400).json({ error: 'Invalid provider ID.' });
        return;
      }
      const activated = activateUserProvider(
        req.user!.id,
        rawId as BuiltInProviderId,
        req.body?.model
      );
      if (!activated.ok) {
        res.status(activated.status).json({ error: activated.error });
        return;
      }
      ttsWavCache.clear();
      res.json({
        ok: true,
        snapshot: activated.snapshot,
      });
    }
  );

  app.put(
    '/api/user/routing',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const updated = updateUserRoutingPolicy(req.user!.id, {
        autoFallback: req.body?.autoFallback,
        activeProvider: req.body?.activeProvider,
      });
      if (!updated.ok) {
        res.status(updated.status).json({ error: updated.error });
        return;
      }
      ttsWavCache.clear();
      res.json({ ok: true, snapshot: updated.snapshot });
    }
  );

  // 1. Live Speaking Room turn endpoint
  app.post(
    '/api/speaking/turn',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const isOpening = Boolean(req.body?.isOpening);
        const transcript = sanitizeString(req.body?.transcript, 2000);
        if (!isOpening && !transcript) {
          res.status(400).json({ error: 'Please speak or enter a message first.' });
          return;
        }

        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'Spanish';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';
        const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 120) || undefined;
        const scenarioRole = sanitizeString(req.body?.scenarioRole, 200) || undefined;
        const scenarioGoal = sanitizeString(req.body?.scenarioGoal, 240) || undefined;
        const history = sanitizeHistory(req.body?.history);
        const recurringMistakes = Array.isArray(req.body?.recurringMistakes)
          ? req.body.recurringMistakes
              .filter((x: unknown): x is string => typeof x === 'string')
              .map((x: string) => x.trim().slice(0, 60))
              .slice(0, 5)
          : undefined;

        const routed = await routedSpeakingTurn(
          {
            transcript,
            history,
            nativeLang,
            targetLang,
            level,
            scenarioTitle,
            scenarioRole,
            scenarioGoal,
            recurringMistakes,
            isOpening,
          },
          { ...extractRouting(req), feature: 'live_speaking' }
        );

        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 2. Streaming TTS endpoint
  app.post(
    '/api/tts/stream',
    requireCsrfSafeOrigin,
    requireUserSession,
    ttsLimiter,
    async (req: AuthenticatedRequest, res) => {
      const text = sanitizeString(req.body?.text, 1600);
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const rawVoice = sanitizeString(req.body?.voice, 20) as GeminiVoiceName;
      const voice: GeminiVoiceName = ALLOWED_VOICES.includes(rawVoice) ? rawVoice : 'Kore';
      const pace = req.body?.pace === 'slow' || req.body?.pace === 'brisk' ? req.body.pace : 'normal';
      const targetLang = sanitizeString(req.body?.targetLang, 80) || undefined;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          closed = true;
        }
      });

      const isWritable = () => !closed && !res.writableEnded && !res.destroyed;
      const routing = extractRouting(req);
      const userId = req.user!.id;

      const sendWavAsPcmChunks = async () => {
        const wavBuf = await synthesizeCachedTtsWav({ text, voice, pace, targetLang }, routing);
        const pcmBody =
          wavBuf.length > 44 && wavBuf.subarray(0, 4).toString('ascii') === 'RIFF'
            ? wavBuf.subarray(44)
            : wavBuf;
        const CHUNK_SIZE = 24000;
        let idx = 0;
        for (let offset = 0; offset < pcmBody.length && isWritable(); offset += CHUNK_SIZE) {
          const slice = pcmBody.subarray(offset, Math.min(pcmBody.length, offset + CHUNK_SIZE));
          res.write(
            `event: chunk\ndata: ${JSON.stringify({ index: idx, data: slice.toString('base64') })}\n\n`
          );
          idx += 1;
        }
        if (isWritable()) {
          res.write(`event: done\ndata: ${JSON.stringify({ chunks: idx, fallback: true })}\n\n`);
          res.end();
        }
      };

      try {
        res.write(
          `event: meta\ndata: ${JSON.stringify({ sampleRate: 24000, channels: 1, bitDepth: 16, format: 'pcm_s16le', voice })}\n\n`
        );

        const geminiKey = getUserGeminiTtsKey(userId);
        if (!geminiKey) {
          await sendWavAsPcmChunks();
          return;
        }

        let firstChunkArrived = false;
        let fellBackToWav = false;
        let streamedChunks = 0;

        const streamPromise = streamSpeechPcm(
          { text, voice, pace, targetLang },
          (base64Pcm, index) => {
            if (!isWritable() || fellBackToWav) return;
            firstChunkArrived = true;
            streamedChunks += 1;
            res.write(`event: chunk\ndata: ${JSON.stringify({ index, data: base64Pcm })}\n\n`);
          },
          { apiKey: geminiKey }
        );

        streamPromise.catch(() => {});

        const firstChunkTimeout = new Promise<'timeout'>((resolve) => {
          const timer = setTimeout(() => {
            if (!firstChunkArrived) resolve('timeout');
          }, 2600);
          streamPromise.finally(() => clearTimeout(timer)).catch(() => {});
        });

        const race = await Promise.race([streamPromise, firstChunkTimeout]);

        if (
          (race === 'timeout' && !firstChunkArrived) ||
          (typeof race === 'number' && race === 0 && streamedChunks === 0)
        ) {
          if (isWritable()) {
            fellBackToWav = true;
            await sendWavAsPcmChunks();
          }
          return;
        }

        if (race === 'timeout' && firstChunkArrived) {
          await streamPromise;
        }

        const chunkCount = typeof race === 'number' ? race : streamedChunks;
        if (isWritable()) {
          if (chunkCount === 0) {
            res.write(
              `event: error\ndata: ${JSON.stringify({ error: 'TTS stream returned zero audio chunks.' })}\n\n`
            );
          } else {
            res.write(`event: done\ndata: ${JSON.stringify({ chunks: chunkCount })}\n\n`);
          }
          res.end();
        }
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        if (isWritable()) {
          res.write(
            `event: error\ndata: ${JSON.stringify({ error: redactSecretTokens(normalized.message), code: normalized.code })}\n\n`
          );
          res.end();
        }
      }
    }
  );

  // 3. Unary WAV TTS endpoint
  app.post(
    '/api/tts',
    requireCsrfSafeOrigin,
    requireUserSession,
    ttsLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const text = sanitizeString(req.body?.text, 1600);
        if (!text) {
          res.status(400).json({ error: 'Text is required for speech synthesis.' });
          return;
        }
        const rawVoice = sanitizeString(req.body?.voice, 20) as GeminiVoiceName;
        const voice: GeminiVoiceName = ALLOWED_VOICES.includes(rawVoice) ? rawVoice : 'Kore';
        const pace = req.body?.pace === 'slow' || req.body?.pace === 'brisk' ? req.body.pace : 'normal';
        const targetLang = sanitizeString(req.body?.targetLang, 80) || undefined;

        const wavBuffer = await synthesizeCachedTtsWav(
          { text, voice, pace, targetLang },
          extractRouting(req)
        );
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Length', String(wavBuffer.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(wavBuffer);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 4. Audio transcription endpoint
  app.post(
    '/api/transcribe',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
        const mimeType = sanitizeString(req.body?.mimeType, 60) || 'audio/webm';
        const targetLang = sanitizeString(req.body?.targetLang, 80) || undefined;

        if (!audioBase64 || audioBase64.length < 32) {
          res.status(400).json({ error: 'Valid audio recording is required for transcription.' });
          return;
        }

        const transcript = await routedTranscribeAudio(
          audioBase64,
          mimeType,
          targetLang,
          extractRouting(req)
        );
        res.json({ transcript });
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 5. Dedicated multi-mode AI Chat endpoint
  app.post(
    '/api/chat',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const message = sanitizeString(req.body?.message, 2500);
        if (!message) {
          res.status(400).json({ error: 'Message cannot be empty.' });
          return;
        }
        const allowedModes = ['natural', 'grammar', 'rewrite', 'translate', 'idiom', 'vocabulary'] as const;
        const mode = allowedModes.includes(req.body?.mode) ? req.body.mode : 'natural';
        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'Spanish';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';
        const history = sanitizeHistory(req.body?.history);

        const routed = await routedChatReply(
          {
            message,
            mode,
            history,
            nativeLang,
            targetLang,
            level,
          },
          extractRouting(req)
        );
        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 6. Pronunciation Coach: generate phrases
  app.post(
    '/api/pronunciation/phrase',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'Spanish';
        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';
        const topic = sanitizeString(req.body?.topic, 100) || undefined;

        const routed = await routedPronunciationPhrases(
          { targetLang, nativeLang, level, topic },
          extractRouting(req)
        );
        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 7. Pronunciation Coach: analysis
  app.post(
    '/api/pronunciation/analyze',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const expected = sanitizeString(req.body?.expected, 600);
        const spoken = sanitizeString(req.body?.spoken, 600);
        if (!expected || !spoken) {
          res.status(400).json({ error: 'Both expected and recognized phrases are required.' });
          return;
        }
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'English';
        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';
        const missingWords = Array.isArray(req.body?.missingWords)
          ? req.body.missingWords.filter((w: unknown): w is string => typeof w === 'string').slice(0, 30)
          : [];
        const substitutedPairs = Array.isArray(req.body?.substitutedPairs)
          ? req.body.substitutedPairs
              .filter(
                (p: unknown): p is { expected: string; spoken: string } =>
                  Boolean(
                    p &&
                      typeof p === 'object' &&
                      typeof (p as { expected?: unknown }).expected === 'string' &&
                      typeof (p as { spoken?: unknown }).spoken === 'string'
                  )
              )
              .slice(0, 30)
          : [];

        const routed = await routedPronunciationCoaching(
          {
            expected,
            spoken,
            targetLang,
            nativeLang,
            level,
            missingWords,
            substitutedPairs,
          },
          extractRouting(req)
        );
        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 8. Grammar Lesson generator
  app.post(
    '/api/grammar/lesson',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const topic = sanitizeString(req.body?.topic, 120);
        if (!topic) {
          res.status(400).json({ error: 'Grammar topic is required.' });
          return;
        }
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'Spanish';
        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';

        const routed = await routedGrammarLesson(
          { topic, targetLang, nativeLang, level },
          extractRouting(req)
        );
        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 9. Vocabulary pack generator
  app.post(
    '/api/vocabulary/generate',
    requireCsrfSafeOrigin,
    requireUserSession,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      try {
        const targetLang = sanitizeString(req.body?.targetLang, 80) || 'Spanish';
        const nativeLang = sanitizeString(req.body?.nativeLang, 80) || 'English';
        const level = sanitizeString(req.body?.level, 40) || 'Beginner';
        const topic = sanitizeString(req.body?.topic, 100) || 'Everyday Essentials';

        const routed = await routedVocabularyPack(
          { targetLang, nativeLang, level, topic },
          extractRouting(req)
        );
        attachProviderHeaders(res, routed);
        res.json(routed.data);
      } catch (err) {
        const normalized = normalizeGeminiError(err);
        res
          .status(normalized.status)
          .json({ error: redactSecretTokens(normalized.message), code: normalized.code });
      }
    }
  );

  // 10. Global Live Chat & real-time WebRTC signaling routes
  registerGlobalChatRoutes(app, {
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
  });

  // Mount Vite middleware in dev or static build in production
  const distPath = path.resolve(__dirname, 'dist');
  if (!isProduction && !fs.existsSync(path.join(distPath, 'index.html_force_prod'))) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachGlobalChatWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LingoWorld AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LingoWorld AI server:', err);
  process.exit(1);
});

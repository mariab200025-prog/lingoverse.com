import {
  GeminiServiceError,
  analyzePronunciationCoaching as geminiAnalyzePronunciation,
  generateChatReply as geminiGenerateChatReply,
  generateGrammarLesson as geminiGenerateGrammarLesson,
  generatePronunciationPhrases as geminiGeneratePronunciationPhrases,
  generateSpeakingTurn as geminiGenerateSpeakingTurn,
  generateVocabularyPack as geminiGenerateVocabularyPack,
  normalizeGeminiError,
  synthesizeSpeechWav as geminiSynthesizeSpeechWav,
  transcribeAudioBase64 as geminiTranscribeAudioBase64,
  type ChatModeInput,
  type GeminiVoiceName,
  type SpeakingTurnInput,
  type SpeakingTurnResult,
  type TutorAnimationState,
  type TutorExpression,
} from './geminiService.ts';
import {
  AI_PROVIDER_CATALOG,
  PROVIDER_TEST_STATE_LABELS,
  classifyProviderHttpFailure,
  extractJsonFromModelText,
  isBuiltInProviderId,
  isEnvKeyConfigured,
  isValidModelId,
  providerSupportsFeature,
  redactSecretTokens,
  shouldRetryOrFailover,
  validateApiKeyFormat,
  type AiFeatureKey,
  type AiProviderModelOption,
  type BuiltInProviderId,
  type ProviderTestState,
} from './providerConfig.ts';
import {
  assertSafeOutboundLocalUrl,
  assertSafeOutboundUrl,
  getUserDecryptedKey,
  getUserOrderedConfiguredProviders,
  getUserProviderBaseUrl,
  getUserProviderModel,
  getUserProvidersSnapshot,
  recordUserProviderTestResult,
} from './authAndVault.ts';

export interface AiRoutingOptions {
  userId: string;
  feature?: AiFeatureKey;
  provider?: unknown;
  model?: unknown;
}

export interface RoutedResult<T> {
  data: T;
  providerUsed: BuiltInProviderId;
  providerName: string;
  modelUsed: string;
  fellBackFrom?: BuiltInProviderId;
  fellBackFromName?: string;
}

class ClassifiedServiceError extends GeminiServiceError {
  state: ProviderTestState;
  retryable: boolean;

  constructor(
    message: string,
    status: number,
    code: string,
    state: ProviderTestState,
    retryable: boolean
  ) {
    super(redactSecretTokens(message), status, code);
    this.state = state;
    this.retryable = retryable;
  }
}

const OUTBOUND_TIMEOUT_MS = 25_000;
const TEST_TIMEOUT_MS = 18_000;

const VALID_EXPRESSIONS: ReadonlySet<TutorExpression> = new Set([
  'friendly',
  'explaining',
  'encouraging',
  'curious',
  'thoughtful',
]);

const VALID_STATES: ReadonlySet<TutorAnimationState> = new Set([
  'idle',
  'listening',
  'thinking',
  'speaking',
  'happy',
  'correct',
  'incorrect',
  'explaining',
  'greeting',
  'goodbye',
]);

function classifyGeminiSdkError(err: unknown): ClassifiedServiceError {
  if (err instanceof ClassifiedServiceError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_missing') || (err instanceof GeminiServiceError && err.code === 'API_KEY_MISSING')) {
    return new ClassifiedServiceError(
      'Please add your Google Gemini API key in AI Provider & Model Settings.',
      503,
      'API_KEY_MISSING',
      'not_configured',
      false
    );
  }
  if (lower.includes('billing') || lower.includes('insufficient') || lower.includes('credit')) {
    return new ClassifiedServiceError(
      'Google Gemini reported insufficient billing quota or credits.',
      402,
      'INSUFFICIENT_QUOTA',
      'insufficient_quota',
      false
    );
  }
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return new ClassifiedServiceError(
      'Google Gemini rejected your API key. Check your key in AI Provider & Model Settings.',
      401,
      'API_KEY_INVALID',
      'invalid_key',
      false
    );
  }
  if (lower.includes('permission_denied') || lower.includes('403') || lower.includes('401')) {
    return new ClassifiedServiceError(
      'Google Gemini authentication failed. Verify your API key permissions.',
      403,
      'AUTH_FAILED',
      'auth_failed',
      false
    );
  }
  if (lower.includes('not_found') || lower.includes('404') || lower.includes('not found')) {
    return new ClassifiedServiceError(
      'The selected Google Gemini model is not available.',
      404,
      'MODEL_NOT_AVAILABLE',
      'model_not_available',
      false
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('rate')) {
    return new ClassifiedServiceError(
      'Google Gemini rate limit reached (HTTP 429). Wait a moment or try another provider.',
      429,
      'RATE_LIMITED',
      'rate_limited',
      true
    );
  }
  if (
    lower.includes('timeout') ||
    lower.includes('abort') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return new ClassifiedServiceError(
      'Network error while reaching Google Gemini.',
      504,
      'NETWORK_ERROR',
      'network_error',
      true
    );
  }
  if (
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('500') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded')
  ) {
    return new ClassifiedServiceError(
      'Google Gemini is temporarily unavailable.',
      503,
      'PROVIDER_UNAVAILABLE',
      'provider_unavailable',
      true
    );
  }
  const normalized = normalizeGeminiError(err);
  return new ClassifiedServiceError(
    normalized.message,
    normalized.status,
    normalized.code,
    'provider_unavailable',
    normalized.status === 429 || normalized.status >= 500
  );
}

async function resolveSafeBaseUrlForProvider(
  providerId: BuiltInProviderId,
  rawBaseUrl: string
): Promise<string> {
  const def = AI_PROVIDER_CATALOG[providerId];
  const candidate = (rawBaseUrl || def.defaultBaseUrl).trim().replace(/\/+$/, '');
  if (!def.allowBaseUrlEdit) {
    return def.defaultBaseUrl.replace(/\/+$/, '');
  }
  try {
    if (providerId === 'local') {
      return await assertSafeOutboundLocalUrl(candidate);
    }
    return await assertSafeOutboundUrl(candidate);
  } catch (err) {
    throw new ClassifiedServiceError(
      err instanceof Error ? err.message : 'Invalid API Base URL.',
      400,
      'INVALID_BASE_URL',
      'network_error',
      false
    );
  }
}

async function callExternalJsonProvider(params: {
  providerId: BuiltInProviderId;
  apiKey: string | null;
  baseUrl: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<Record<string, unknown>> {
  const def = AI_PROVIDER_CATALOG[params.providerId];
  const safeBaseUrl = await resolveSafeBaseUrlForProvider(params.providerId, params.baseUrl);
  const maxTokens = params.maxTokens ?? 1400;
  const timeoutMs = params.timeoutMs ?? OUTBOUND_TIMEOUT_MS;

  try {
    if (def.protocol === 'anthropic') {
      const res = await fetch(`${safeBaseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': params.apiKey ?? '',
          'anthropic-version': def.defaultApiVersion || '2023-06-01',
        },
        body: JSON.stringify({
          model: params.model,
          max_tokens: maxTokens,
          temperature: 0.4,
          system: `${params.systemInstruction}\n\nIMPORTANT: Respond with ONLY a single valid JSON object. Do not wrap in markdown code fences.`,
          messages: [{ role: 'user', content: params.userPrompt }],
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const c = classifyProviderHttpFailure(def.name, def.envVar, res.status, errText);
        throw new ClassifiedServiceError(c.message, c.httpStatus, c.code, c.state, c.retryable);
      }

      const payload = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (payload.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n');
      return extractJsonFromModelText(text);
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (params.apiKey) {
      headers['Authorization'] = `Bearer ${params.apiKey}`;
    }
    if (params.providerId === 'openrouter') {
      const ref = (process.env.APP_URL || '').trim();
      if (ref && /^https:\/\//i.test(ref)) {
        headers['HTTP-Referer'] = ref;
      }
      headers['X-Title'] = 'LingoWorld AI';
    }

    const bodyObj: Record<string, unknown> = {
      model: params.model,
      temperature: 0.4,
      max_tokens: maxTokens,
      messages: [
        {
          role: 'system',
          content: `${params.systemInstruction}\n\nIMPORTANT: Return ONLY a single valid JSON object matching the requested keys, with no markdown fences.`,
        },
        { role: 'user', content: params.userPrompt },
      ],
    };

    if (params.providerId === 'openai' || params.providerId === 'groq' || params.providerId === 'mistral') {
      bodyObj.response_format = { type: 'json_object' };
    }

    const chatUrl = safeBaseUrl.endsWith('/chat/completions')
      ? safeBaseUrl
      : `${safeBaseUrl}/chat/completions`;

    const res = await fetch(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const c = classifyProviderHttpFailure(def.name, def.envVar, res.status, errText);
      throw new ClassifiedServiceError(c.message, c.httpStatus, c.code, c.state, c.retryable);
    }

    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const text = payload.choices?.[0]?.message?.content ?? '';
    return extractJsonFromModelText(text);
  } catch (err) {
    if (err instanceof ClassifiedServiceError) throw err;
    if (err instanceof GeminiServiceError) {
      throw new ClassifiedServiceError(
        err.message,
        err.status,
        err.code,
        'provider_unavailable',
        err.status === 429 || err.status >= 500
      );
    }
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    if (isTimeout) {
      throw new ClassifiedServiceError(
        `${def.name} timed out before responding.`,
        504,
        'NETWORK_TIMEOUT',
        'network_error',
        true
      );
    }
    const msg = redactSecretTokens(err instanceof Error ? err.message : String(err));
    const looksNetwork = /fetch failed|enotfound|econnrefused|etimedout|socket|redirect|tls|cert/i.test(msg);
    throw new ClassifiedServiceError(
      looksNetwork
        ? `Network error contacting ${def.name}: ${msg}`
        : `${def.name} returned an invalid response: ${msg}`,
      looksNetwork ? 504 : 502,
      looksNetwork ? 'NETWORK_ERROR' : 'UPSTREAM_ERROR',
      looksNetwork ? 'network_error' : 'provider_unavailable',
      looksNetwork
    );
  }
}

async function runForUserWithRouting<T>(
  feature: AiFeatureKey,
  routing: AiRoutingOptions,
  executor: (ctx: {
    providerId: BuiltInProviderId;
    apiKey: string;
    model: string;
    baseUrl: string;
  }) => Promise<T>
): Promise<RoutedResult<T>> {
  const snapshot = getUserProvidersSnapshot(routing.userId);
  const preferred =
    typeof routing.provider === 'string' && isBuiltInProviderId(routing.provider)
      ? routing.provider
      : 'auto';

  const ordered = getUserOrderedConfiguredProviders(routing.userId, preferred).filter((id) =>
    providerSupportsFeature(AI_PROVIDER_CATALOG[id].capabilities, feature)
  );

  if (ordered.length === 0) {
    throw new GeminiServiceError(
      'No AI provider API key is configured for your account. Open AI Provider & Model Settings to enter and activate your own API key.',
      503,
      'API_KEY_MISSING'
    );
  }

  const primaryId = ordered[0];
  let lastErr: ClassifiedServiceError | null = null;

  for (let i = 0; i < ordered.length; i += 1) {
    const providerId = ordered[i];
    const def = AI_PROVIDER_CATALOG[providerId];
    const apiKey = getUserDecryptedKey(routing.userId, providerId) || '';
    if (!def.apiKeyOptional && !apiKey) {
      continue;
    }
    const model =
      i === 0 && typeof routing.model === 'string' && isValidModelId(routing.model)
        ? routing.model.trim()
        : getUserProviderModel(routing.userId, providerId);
    const baseUrl = getUserProviderBaseUrl(routing.userId, providerId);

    try {
      const data = await executor({ providerId, apiKey, model, baseUrl });
      recordUserProviderTestResult(routing.userId, providerId, 'connected', `Active (${model})`, model);
      return {
        data,
        providerUsed: providerId,
        providerName: def.name,
        modelUsed: model,
        fellBackFrom: i > 0 ? primaryId : undefined,
        fellBackFromName: i > 0 ? AI_PROVIDER_CATALOG[primaryId].name : undefined,
      };
    } catch (rawErr) {
      const classified =
        rawErr instanceof ClassifiedServiceError
          ? rawErr
          : providerId === 'gemini'
            ? classifyGeminiSdkError(rawErr)
            : new ClassifiedServiceError(
                rawErr instanceof Error ? rawErr.message : String(rawErr),
                502,
                'UPSTREAM_ERROR',
                'provider_unavailable',
                false
              );
      lastErr = classified;
      recordUserProviderTestResult(
        routing.userId,
        providerId,
        classified.state,
        classified.message,
        model
      );
      if (!snapshot.autoFallback || i === ordered.length - 1 || !shouldRetryOrFailover(classified.state)) {
        throw classified;
      }
    }
  }

  throw (
    lastErr ??
    new GeminiServiceError(
      'Configured AI provider could not complete the request.',
      502,
      'UPSTREAM_ERROR'
    )
  );
}

function dedupeVocab(
  raw: unknown
): Array<{ word: string; meaning: string; pronunciation: string }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Array<{ word: string; meaning: string; pronunciation: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const word = String(obj.word ?? '').trim();
    const meaning = String(obj.meaning ?? '').trim();
    const pronunciation = String(obj.pronunciation ?? '').trim();
    if (!word || !meaning) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ word, meaning, pronunciation });
  }
  return out;
}

export async function routedSpeakingTurn(
  input: SpeakingTurnInput,
  routing: AiRoutingOptions
): Promise<RoutedResult<SpeakingTurnResult>> {
  return runForUserWithRouting('live_speaking', routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiGenerateSpeakingTurn(input, { apiKey, model });
    }

    const recentHistory = input.history.slice(-14);
    const scenarioContext = input.scenarioTitle
      ? `Active real-life roleplay scenario: "${input.scenarioTitle}". Your role: ${input.scenarioRole || 'friendly native speaker'}. Learner goal: ${input.scenarioGoal || 'complete the interaction naturally'}.`
      : `General free-flowing speaking practice. Act as LingoBot, an expressive, patient, warm human-like AI tutor.`;

    const mistakesNote =
      input.recurringMistakes && input.recurringMistakes.length > 0
        ? `Patterns recently practiced: ${input.recurringMistakes.slice(0, 4).join(', ')}.`
        : '';

    const systemInstruction = `You are LingoBot, an expressive, empathetic, human-like AI language tutor inside LingoWorld AI.
Target language: ${input.targetLang}
Learner native language (for explanations & translations): ${input.nativeLang}
Proficiency level: ${input.level}
${scenarioContext}
${mistakesNote}

Rules:
- Keep "spokenReply" natural, warm, encouraging, and concise (1 to 3 short spoken sentences, plain text only).
- Write "spokenReply" primarily in ${input.targetLang} matched to ${input.level}.
- Choose "tutorState": "greeting" when welcoming or replying to a greeting, "goodbye" when saying bye, "incorrect" when the learner made a meaningful mistake (and gently correct without embarrassment), "correct" or "happy" when the learner spoke accurately, "explaining" when explaining a point.
- If there is a meaningful grammar, tense, article, word-order, or word-choice error, set "hasCorrection": true, populate "correction" completely (explanation in ${input.nativeLang}, additionalExample and naturalAlternatives in ${input.targetLang}), and set "tutorExpression": "explaining".
- Otherwise set "hasCorrection": false, "correction": null.
- End "spokenReply" with one brief, relevant follow-up question unless saying goodbye.

Required JSON schema:
{
  "spokenReply": "string",
  "transliteration": "string",
  "nativeTranslation": "string",
  "tutorExpression": "friendly | explaining | encouraging | curious | thoughtful",
  "tutorState": "greeting | goodbye | correct | incorrect | explaining | happy | speaking",
  "isCorrectAnswer": true | false | null,
  "hasCorrection": boolean,
  "correction": null | {
    "original": "string",
    "corrected": "string",
    "explanation": "string",
    "additionalExample": "string",
    "naturalAlternatives": ["string"],
    "mistakeCategory": "string"
  },
  "followUpPrompt": "string",
  "suggestedVocab": [{ "word": "string", "meaning": "string", "pronunciation": "string" }]
}`;

    const convo = recentHistory
      .map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.text}`)
      .join('\n');

    const userPrompt = input.isOpening
      ? `Start the speaking session with a warm greeting in ${input.targetLang} at ${input.level} level${input.scenarioTitle ? ` for "${input.scenarioTitle}"` : ''} and ask one easy opening question. Set tutorState to "greeting" and hasCorrection to false.`
      : `${convo ? `Conversation so far:\n${convo}\n\n` : ''}Learner said: "${input.transcript}"\n\nReturn the tutor JSON object.`;

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction,
      userPrompt,
      maxTokens: 900,
    });

    const rawCorr =
      parsed.correction && typeof parsed.correction === 'object'
        ? (parsed.correction as Record<string, unknown>)
        : null;
    const correctedStr = rawCorr ? String(rawCorr.corrected ?? '').trim() : '';
    const hasCorrection = Boolean(parsed.hasCorrection && correctedStr);

    const rawExpr = String(parsed.tutorExpression ?? 'friendly').trim() as TutorExpression;
    const tutorExpression: TutorExpression = hasCorrection
      ? 'explaining'
      : VALID_EXPRESSIONS.has(rawExpr)
        ? rawExpr
        : 'friendly';

    const rawState = String(parsed.tutorState ?? '').trim() as TutorAnimationState;
    let tutorState: TutorAnimationState = VALID_STATES.has(rawState)
      ? rawState
      : hasCorrection
        ? 'incorrect'
        : input.isOpening
          ? 'greeting'
          : 'correct';
    if (hasCorrection && tutorState !== 'explaining') {
      tutorState = 'incorrect';
    }
    if (!input.isOpening && /\b(bye|goodbye|see you|farewell)\b/i.test(input.transcript)) {
      tutorState = 'goodbye';
    }

    return {
      spokenReply:
        String(parsed.spokenReply ?? '').trim() ||
        'Great effort! Could you tell me a little more?',
      transliteration: String(parsed.transliteration ?? '').trim(),
      nativeTranslation: String(parsed.nativeTranslation ?? '').trim(),
      tutorExpression,
      tutorState,
      isCorrectAnswer:
        typeof parsed.isCorrectAnswer === 'boolean'
          ? parsed.isCorrectAnswer
          : hasCorrection
            ? false
            : input.isOpening
              ? null
              : true,
      hasCorrection,
      correction:
        hasCorrection && rawCorr
          ? {
              original: String(rawCorr.original ?? input.transcript).trim(),
              corrected: correctedStr,
              explanation: String(rawCorr.explanation ?? '').trim(),
              additionalExample: String(rawCorr.additionalExample ?? '').trim(),
              naturalAlternatives: Array.isArray(rawCorr.naturalAlternatives)
                ? rawCorr.naturalAlternatives
                    .map((x) => String(x ?? '').trim())
                    .filter(Boolean)
                    .slice(0, 3)
                : [],
              mistakeCategory: String(rawCorr.mistakeCategory ?? 'Grammar').trim(),
            }
          : null,
      followUpPrompt: String(parsed.followUpPrompt ?? '').trim(),
      suggestedVocab: dedupeVocab(parsed.suggestedVocab).slice(0, 2),
    };
  });
}

export async function routedChatReply(input: ChatModeInput, routing: AiRoutingOptions) {
  const feature: AiFeatureKey =
    input.mode === 'grammar'
      ? 'grammar'
      : input.mode === 'translate'
        ? 'translation'
        : input.mode === 'vocabulary'
          ? 'vocabulary'
          : 'chat';

  return runForUserWithRouting(feature, routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiGenerateChatReply(input, { apiKey, model });
    }

    const modeInstructions: Record<ChatModeInput['mode'], string> = {
      natural: `Hold a natural conversation in ${input.targetLang} at ${input.level} level. Add a gentle correction only if there is a meaningful error.`,
      grammar: `Check the message for grammar, tense, agreement, and sentence structure. Give the corrected sentence in ${input.targetLang} and explain clearly in ${input.nativeLang}.`,
      rewrite: `Rewrite in 3 natural registers in ${input.targetLang}: Casual, Polite, and Formal, with concise notes in ${input.nativeLang}.`,
      translate: `Translate smoothly between ${input.nativeLang} and ${input.targetLang} with nuance.`,
      idiom: `Explain idioms or cultural expressions related to the message in ${input.nativeLang} with examples in ${input.targetLang}.`,
      vocabulary: `Break down key vocabulary words with pronunciation, meaning in ${input.nativeLang}, and example sentences in ${input.targetLang}.`,
    };

    const systemInstruction = `You are LingoBot, a skilled multilingual language tutor inside LingoWorld AI.
Target language: ${input.targetLang}. Native language: ${input.nativeLang}. Level: ${input.level}. Mode: ${input.mode.toUpperCase()}.
${modeInstructions[input.mode]}

Required JSON schema:
{
  "reply": "string",
  "correctedSentence": "string (empty if no correction)",
  "explanation": "string (in ${input.nativeLang}, empty if none)",
  "additionalExample": "string (one extra example in ${input.targetLang}, empty if none)",
  "alternatives": ["string"],
  "keyWords": [{ "word": "string", "meaning": "string", "pronunciation": "string" }]
}`;

    const historyText = input.history
      .slice(-16)
      .map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.text}`)
      .join('\n');

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction,
      userPrompt: `${historyText ? `Previous chat:\n${historyText}\n\n` : ''}Learner message: "${input.message}"`,
      maxTokens: 1100,
    });

    return {
      reply: String(parsed.reply ?? '').trim(),
      correctedSentence: String(parsed.correctedSentence ?? '').trim(),
      explanation: String(parsed.explanation ?? '').trim(),
      additionalExample: String(parsed.additionalExample ?? '').trim(),
      alternatives: Array.isArray(parsed.alternatives)
        ? parsed.alternatives.map((a) => String(a ?? '').trim()).filter(Boolean)
        : [],
      keyWords: dedupeVocab(parsed.keyWords).slice(0, 5),
    };
  });
}

export async function routedPronunciationPhrases(
  params: { targetLang: string; nativeLang: string; level: string; topic?: string },
  routing: AiRoutingOptions
) {
  return runForUserWithRouting('tutor', routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiGeneratePronunciationPhrases(params, { apiKey, model });
    }

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction: `Return JSON with key "phrases": an array of 5 objects { "text": string, "phonetic": string, "translation": string, "focusSound": string }.`,
      userPrompt: `Generate 5 practical spoken sentences for pronunciation practice in ${params.targetLang} for a ${params.level} learner whose native language is ${params.nativeLang}.${params.topic ? ` Topic: ${params.topic}.` : ''}`,
      maxTokens: 900,
    });

    const phrases = Array.isArray(parsed.phrases)
      ? parsed.phrases
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
          .map((p) => ({
            text: String(p.text ?? '').trim(),
            phonetic: String(p.phonetic ?? '').trim(),
            translation: String(p.translation ?? '').trim(),
            focusSound: String(p.focusSound ?? '').trim(),
          }))
          .filter((p) => p.text.length > 0)
      : [];
    return { phrases };
  });
}

export async function routedPronunciationCoaching(
  params: {
    expected: string;
    spoken: string;
    targetLang: string;
    nativeLang: string;
    level: string;
    missingWords: string[];
    substitutedPairs: Array<{ expected: string; spoken: string }>;
  },
  routing: AiRoutingOptions
) {
  return runForUserWithRouting('tutor', routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiAnalyzePronunciation(params, { apiKey, model });
    }

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction: `Provide patient pronunciation coaching in ${params.nativeLang}. NEVER invent a numerical pronunciation score or percentage. Return JSON:
{ "summary": string, "suggestedModel": string, "clarityNote": string, "tips": [{ "segment": string, "guidance": string, "mouthHint": string }], "grammarNote": string }`,
      userPrompt: `Level: ${params.level}. Target: ${params.targetLang}.
Expected: "${params.expected}"
Recognized: "${params.spoken}"
Missing words: ${params.missingWords.length ? params.missingWords.join(', ') : 'none'}
Substituted words: ${params.substitutedPairs.length ? params.substitutedPairs.map((p) => `"${p.expected}" -> "${p.spoken}"`).join('; ') : 'none'}`,
      maxTokens: 900,
    });

    return {
      summary: String(parsed.summary ?? '').trim(),
      suggestedModel: String(parsed.suggestedModel ?? params.expected).trim(),
      clarityNote: String(parsed.clarityNote ?? '').trim(),
      tips: Array.isArray(parsed.tips)
        ? parsed.tips
            .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
            .map((t) => ({
              segment: String(t.segment ?? '').trim(),
              guidance: String(t.guidance ?? '').trim(),
              mouthHint: String(t.mouthHint ?? '').trim(),
            }))
        : [],
      grammarNote: String(parsed.grammarNote ?? '').trim(),
    };
  });
}

export async function routedGrammarLesson(
  params: { topic: string; targetLang: string; nativeLang: string; level: string },
  routing: AiRoutingOptions
) {
  return runForUserWithRouting('grammar', routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiGenerateGrammarLesson(params, { apiKey, model });
    }

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction: `Create a structured grammar lesson. Return JSON matching:
{
  "title": string,
  "overview": string,
  "coreFormula": string,
  "rules": [{ "heading": string, "explanation": string, "exampleTarget": string, "examplePronunciation": string, "exampleNative": string }],
  "commonMistakes": [{ "incorrect": string, "correct": string, "why": string }],
  "exercises": [{ "prompt": string, "options": [string, string, string, string], "correctIndex": number, "explanation": string }]
}`,
      userPrompt: `Grammar topic: "${params.topic}" for learning ${params.targetLang} at ${params.level} level. Write explanations in ${params.nativeLang}, examples in ${params.targetLang}. Include 4 multiple-choice exercises.`,
      maxTokens: 1700,
    });

    return {
      title: String(parsed.title ?? params.topic).trim(),
      overview: String(parsed.overview ?? '').trim(),
      coreFormula: String(parsed.coreFormula ?? '').trim(),
      rules: Array.isArray(parsed.rules) ? parsed.rules : [],
      commonMistakes: Array.isArray(parsed.commonMistakes) ? parsed.commonMistakes : [],
      exercises: Array.isArray(parsed.exercises) ? parsed.exercises : [],
    };
  });
}

export async function routedVocabularyPack(
  params: { targetLang: string; nativeLang: string; level: string; topic: string },
  routing: AiRoutingOptions
) {
  return runForUserWithRouting('vocabulary', routing, async ({ providerId, apiKey, model, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiGenerateVocabularyPack(params, { apiKey, model });
    }

    const parsed = await callExternalJsonProvider({
      providerId,
      apiKey,
      baseUrl,
      model,
      systemInstruction: `Return JSON with key "words": array of 6 objects { "word": string, "pronunciation": string, "partOfSpeech": string, "meaning": string, "example": string, "exampleTranslation": string, "synonyms": string[], "antonyms": string[] }.`,
      userPrompt: `Generate 6 high-utility vocabulary words in ${params.targetLang} for topic "${params.topic}" at ${params.level} level. Write meanings and translations in ${params.nativeLang}.`,
      maxTokens: 1400,
    });

    return { words: Array.isArray(parsed.words) ? parsed.words : [] };
  });
}

const OPENAI_VOICE_MAP: Record<GeminiVoiceName, string> = {
  Kore: 'nova',
  Zephyr: 'shimmer',
  Puck: 'alloy',
  Charon: 'onyx',
  Fenrir: 'echo',
};

async function synthesizeOpenAiCompatWav(
  apiKey: string,
  baseUrl: string,
  options: {
    text: string;
    voice: GeminiVoiceName;
    pace: 'slow' | 'normal' | 'brisk';
  }
): Promise<Buffer> {
  const def = AI_PROVIDER_CATALOG.openai;
  const safeBaseUrl = await resolveSafeBaseUrlForProvider('openai', baseUrl);
  const speed = options.pace === 'slow' ? 0.85 : options.pace === 'brisk' ? 1.12 : 1.0;

  const res = await fetch(`${safeBaseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: OPENAI_VOICE_MAP[options.voice] || 'nova',
      input: options.text,
      response_format: 'wav',
      speed,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const c = classifyProviderHttpFailure(def.name, def.envVar, res.status, errText);
    throw new ClassifiedServiceError(c.message, c.httpStatus, c.code, c.state, c.retryable);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

export async function routedSynthesizeSpeechWav(
  options: {
    text: string;
    voice: GeminiVoiceName;
    pace: 'slow' | 'normal' | 'brisk';
    targetLang?: string;
  },
  routing: AiRoutingOptions
): Promise<Buffer> {
  const routed = await runForUserWithRouting('tts', routing, async ({ providerId, apiKey, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiSynthesizeSpeechWav(options, { apiKey });
    }
    return synthesizeOpenAiCompatWav(apiKey, baseUrl, options);
  });
  return routed.data;
}

export function getUserGeminiTtsKey(userId: string): string | null {
  const ordered = getUserOrderedConfiguredProviders(userId, 'auto');
  if (!ordered.includes('gemini')) return null;
  const snap = getUserProvidersSnapshot(userId);
  if (snap.effectiveProviderId !== 'gemini' && snap.activeProvider !== 'gemini') {
    return null;
  }
  return getUserDecryptedKey(userId, 'gemini');
}

export async function routedTranscribeAudio(
  audioBase64: string,
  mimeType: string,
  targetLang: string | undefined,
  routing: AiRoutingOptions
): Promise<string> {
  const routed = await runForUserWithRouting('stt', routing, async ({ providerId, apiKey, baseUrl }) => {
    if (providerId === 'gemini') {
      return geminiTranscribeAudioBase64(audioBase64, mimeType, targetLang, { apiKey });
    }
    const def = AI_PROVIDER_CATALOG[providerId];
    const safeBaseUrl = await resolveSafeBaseUrlForProvider(providerId, baseUrl);
    const buf = Buffer.from(audioBase64, 'base64');
    const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
    const ext = cleanMime.includes('wav')
      ? 'wav'
      : cleanMime.includes('mp4') || cleanMime.includes('m4a')
        ? 'm4a'
        : cleanMime.includes('ogg')
          ? 'ogg'
          : 'webm';
    const form = new FormData();
    form.append('file', new Blob([buf], { type: cleanMime }), `speech.${ext}`);
    form.append('model', providerId === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1');
    if (targetLang) {
      form.append('prompt', `Spoken language: ${targetLang}`);
    }
    const res = await fetch(`${safeBaseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const c = classifyProviderHttpFailure(def.name, def.envVar, res.status, errText);
      throw new ClassifiedServiceError(c.message, c.httpStatus, c.code, c.state, c.retryable);
    }
    const json = (await res.json()) as { text?: string };
    return String(json.text ?? '').trim();
  });
  return routed.data;
}

export interface LoadModelsResult {
  ok: boolean;
  provider: BuiltInProviderId;
  source: 'live' | 'catalog';
  models: AiProviderModelOption[];
  message: string;
}

export async function fetchProviderModelsForUser(params: {
  userId: string;
  providerId: BuiltInProviderId;
  apiKeyOverride?: string;
  baseUrlOverride?: string;
}): Promise<LoadModelsResult> {
  const def = AI_PROVIDER_CATALOG[params.providerId];
  if (params.providerId === 'gemini') {
    return {
      ok: true,
      provider: params.providerId,
      source: 'catalog',
      models: def.models,
      message: `Showing ${def.models.length} verified Gemini model.`,
    };
  }

  const typedKey = typeof params.apiKeyOverride === 'string' ? params.apiKeyOverride.trim() : '';
  const apiKey = typedKey || getUserDecryptedKey(params.userId, params.providerId) || '';

  if (!def.apiKeyOptional && !apiKey) {
    return {
      ok: false,
      provider: params.providerId,
      source: 'catalog',
      models: def.models,
      message: `Enter your ${def.name} API key first to load models.`,
    };
  }

  try {
    const rawBaseUrl =
      params.baseUrlOverride?.trim() || getUserProviderBaseUrl(params.userId, params.providerId);
    const baseUrl = await resolveSafeBaseUrlForProvider(params.providerId, rawBaseUrl);
    const headers: Record<string, string> = {};
    if (def.protocol === 'anthropic') {
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = def.defaultApiVersion || '2023-06-01';
    } else if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const c = classifyProviderHttpFailure(def.name, def.envVar, res.status, errText);
      return {
        ok: false,
        provider: params.providerId,
        source: 'catalog',
        models: def.models,
        message: `${c.label}: ${c.message}`,
      };
    }

    const json = (await res.json()) as {
      data?: Array<{ id?: string; display_name?: string; name?: string }>;
    };
    const rawList = Array.isArray(json.data) ? json.data : [];
    const seen = new Set<string>();
    const liveModels: AiProviderModelOption[] = [];

    for (const item of rawList) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || !isValidModelId(id) || seen.has(id)) continue;
      if (
        params.providerId === 'openai' &&
        /^(text-embedding|omni-moderation|tts-|whisper-|dall-e|babbage|davinci)/.test(id)
      ) {
        continue;
      }
      seen.add(id);
      const display =
        typeof item.display_name === 'string' && item.display_name.trim()
          ? `${item.display_name.trim()} (${id})`
          : typeof item.name === 'string' && item.name.trim() && item.name.trim() !== id
            ? `${item.name.trim()} (${id})`
            : id;
      liveModels.push({ id, label: display.slice(0, 110) });
      if (liveModels.length >= 100) break;
    }

    liveModels.sort((a, b) => a.id.localeCompare(b.id));
    return {
      ok: true,
      provider: params.providerId,
      source: liveModels.length > 0 ? 'live' : 'catalog',
      models: liveModels.length > 0 ? liveModels : def.models,
      message:
        liveModels.length > 0
          ? `Loaded ${liveModels.length} available models from ${def.name}.`
          : `${def.name} returned an empty list; showing default models.`,
    };
  } catch (err) {
    const msg = redactSecretTokens(err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      provider: params.providerId,
      source: 'catalog',
      models: def.models,
      message: `Could not load models from ${def.name}: ${msg}`,
    };
  }
}

export interface ProviderTestResult {
  ok: boolean;
  configured: boolean;
  state: ProviderTestState;
  stateLabel: string;
  provider: BuiltInProviderId;
  providerName: string;
  model?: string;
  latencyMs?: number;
  status?: number;
  code?: string;
  testedAt: string;
  message: string;
}

export async function testAiProviderForUser(params: {
  userId: string;
  providerId: BuiltInProviderId;
  apiKeyOverride?: string;
  modelOverride?: string;
  baseUrlOverride?: string;
}): Promise<ProviderTestResult> {
  const testedAt = new Date().toISOString();
  const def = AI_PROVIDER_CATALOG[params.providerId];
  const typedKey = typeof params.apiKeyOverride === 'string' ? params.apiKeyOverride.trim() : '';
  const savedKey = getUserDecryptedKey(params.userId, params.providerId) || '';
  const apiKey = typedKey || savedKey;

  if (!def.apiKeyOptional && !isEnvKeyConfigured(apiKey)) {
    return {
      ok: false,
      configured: false,
      state: 'not_configured',
      stateLabel: PROVIDER_TEST_STATE_LABELS.not_configured,
      provider: params.providerId,
      providerName: def.name,
      testedAt,
      message: `Enter your ${def.name} API key first before testing.`,
    };
  }

  if (!def.apiKeyOptional || isEnvKeyConfigured(apiKey)) {
    const fmt = validateApiKeyFormat(params.providerId, apiKey);
    if (!fmt.valid) {
      const msg = fmt.reason || 'API key format is invalid.';
      if (!typedKey) {
        recordUserProviderTestResult(params.userId, params.providerId, 'invalid_key', msg);
      }
      return {
        ok: false,
        configured: Boolean(savedKey),
        state: 'invalid_key',
        stateLabel: PROVIDER_TEST_STATE_LABELS.invalid_key,
        provider: params.providerId,
        providerName: def.name,
        code: 'API_KEY_FORMAT',
        testedAt,
        message: msg,
      };
    }
  }

  const candidateBaseUrl =
    def.allowBaseUrlEdit && params.baseUrlOverride?.trim()
      ? params.baseUrlOverride.trim()
      : getUserProviderBaseUrl(params.userId, params.providerId);

  if (def.allowBaseUrlEdit) {
    try {
      await resolveSafeBaseUrlForProvider(params.providerId, candidateBaseUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid API Base URL.';
      return {
        ok: false,
        configured: Boolean(savedKey),
        state: params.providerId === 'local' ? 'provider_unavailable' : 'network_error',
        stateLabel:
          PROVIDER_TEST_STATE_LABELS[
            params.providerId === 'local' ? 'provider_unavailable' : 'network_error'
          ],
        provider: params.providerId,
        providerName: def.name,
        testedAt,
        message: msg,
      };
    }
  }

  const candidateModel =
    typeof params.modelOverride === 'string' && isValidModelId(params.modelOverride)
      ? params.modelOverride.trim()
      : getUserProviderModel(params.userId, params.providerId);

  const started = Date.now();
  try {
    if (params.providerId === 'gemini') {
      await geminiGenerateChatReply(
        {
          message: 'hi',
          mode: 'natural',
          history: [],
          nativeLang: 'English',
          targetLang: 'English',
          level: 'Beginner',
        },
        { apiKey, model: candidateModel }
      );
    } else {
      await callExternalJsonProvider({
        providerId: params.providerId,
        apiKey: apiKey || null,
        baseUrl: candidateBaseUrl,
        model: candidateModel,
        systemInstruction: 'Return JSON {"ok": true}.',
        userPrompt: 'Connection check.',
        maxTokens: 24,
        timeoutMs: TEST_TIMEOUT_MS,
      });
    }

    const latencyMs = Date.now() - started;
    const msg = `Connected to ${def.name} (${candidateModel}) in ${latencyMs} ms.`;
    if (!typedKey || typedKey === savedKey) {
      recordUserProviderTestResult(params.userId, params.providerId, 'connected', msg, candidateModel);
    }

    return {
      ok: true,
      configured: true,
      state: 'connected',
      stateLabel: PROVIDER_TEST_STATE_LABELS.connected,
      provider: params.providerId,
      providerName: def.name,
      model: candidateModel,
      latencyMs,
      testedAt,
      message: msg,
    };
  } catch (rawErr) {
    const classified =
      rawErr instanceof ClassifiedServiceError
        ? rawErr
        : params.providerId === 'gemini'
          ? classifyGeminiSdkError(rawErr)
          : new ClassifiedServiceError(
              rawErr instanceof Error ? rawErr.message : String(rawErr),
              502,
              'UPSTREAM_ERROR',
              'provider_unavailable',
              false
            );
    const latencyMs = Date.now() - started;
    const msg = redactSecretTokens(classified.message);

    if (!typedKey || typedKey === savedKey) {
      recordUserProviderTestResult(
        params.userId,
        params.providerId,
        classified.state,
        msg,
        candidateModel
      );
    }

    return {
      ok: false,
      configured: Boolean(savedKey),
      state: classified.state,
      stateLabel: PROVIDER_TEST_STATE_LABELS[classified.state],
      provider: params.providerId,
      providerName: def.name,
      model: candidateModel,
      latencyMs,
      status: classified.status,
      code: classified.code,
      testedAt,
      message: msg,
    };
  }
}

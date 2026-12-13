import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { LruTtlCache } from '../src/utils/lruCache.ts';

export const CHAT_MODEL = 'gemini-4-hydrogen';
export const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

export const ALLOWED_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;
export type GeminiVoiceName = (typeof ALLOWED_VOICES)[number];

export interface GeminiClientAuth {
  apiKey: string;
  model?: string;
}

const clientCache = new LruTtlCache<GoogleGenAI>(32, 30 * 60 * 1000);

function getClientCacheKey(apiKey: string, apiVersion: string): string {
  const digest = crypto.createHash('sha256').update(apiKey).digest('hex');
  return `${digest}:${apiVersion}`;
}

function createGeminiClient(apiKey: string, apiVersion = 'default'): GoogleGenAI {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    throw new GeminiServiceError(
      'Please add your Google Gemini API key in AI Provider & Model Settings.',
      503,
      'API_KEY_MISSING'
    );
  }
  const cacheKey = getClientCacheKey(cleanKey, apiVersion);
  const existing = clientCache.get(cacheKey);
  if (existing) return existing;

  const client = new GoogleGenAI({
    apiKey: cleanKey,
    ...(apiVersion !== 'default' ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  clientCache.set(cacheKey, client);
  return client;
}

export class GeminiServiceError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'GEMINI_ERROR') {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403') ||
    lower.includes('401')
  ) {
    return new GeminiServiceError(
      'API key was rejected by the AI provider. Please verify your key in AI Provider & Model Settings.',
      403,
      'API_KEY_INVALID'
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new GeminiServiceError(
      'API rate or quota limit reached. Wait a moment and try again, or switch providers in AI Provider & Model Settings.',
      429,
      'RESOURCE_EXHAUSTED'
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new GeminiServiceError(
      `Upstream model endpoint returned not found: ${raw}`,
      404,
      'MODEL_NOT_FOUND'
    );
  }
  return new GeminiServiceError(
    raw || 'Unexpected error communicating with the AI service.',
    502,
    'UPSTREAM_ERROR'
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isTransient =
        msg.includes('503') ||
        msg.includes('timeout') ||
        msg.includes('unavailable') ||
        msg.includes('econnreset');
      if (!isTransient || attempt === maxRetries) {
        throw normalizeGeminiError(err);
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      attempt += 1;
    }
  }
  throw normalizeGeminiError(lastError);
}

export interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface SpeakingTurnInput {
  transcript: string;
  history: HistoryTurn[];
  nativeLang: string;
  targetLang: string;
  level: string;
  scenarioTitle?: string;
  scenarioRole?: string;
  scenarioGoal?: string;
  recurringMistakes?: string[];
  isOpening?: boolean;
}

export type TutorExpression =
  | 'friendly'
  | 'explaining'
  | 'encouraging'
  | 'curious'
  | 'thoughtful';

export type TutorAnimationState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'happy'
  | 'correct'
  | 'incorrect'
  | 'explaining'
  | 'greeting'
  | 'goodbye';

export interface SpeakingTurnResult {
  spokenReply: string;
  transliteration: string;
  nativeTranslation: string;
  tutorExpression: TutorExpression;
  tutorState: TutorAnimationState;
  isCorrectAnswer: boolean | null;
  hasCorrection: boolean;
  correction: {
    original: string;
    corrected: string;
    explanation: string;
    additionalExample: string;
    naturalAlternatives: string[];
    mistakeCategory: string;
  } | null;
  followUpPrompt: string;
  suggestedVocab: Array<{
    word: string;
    meaning: string;
    pronunciation: string;
  }>;
}

export async function generateSpeakingTurn(
  input: SpeakingTurnInput,
  auth: GeminiClientAuth
): Promise<SpeakingTurnResult> {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const recentHistory = input.history.slice(-14);

  const scenarioContext = input.scenarioTitle
    ? `Active real-life roleplay scenario: "${input.scenarioTitle}". Your role: ${input.scenarioRole || 'friendly native speaker'}. Learner goal: ${input.scenarioGoal || 'complete the interaction naturally'}. Stay warmly in character while giving helpful, supportive corrections inside the correction object when a meaningful error occurs.`
    : `General free-flowing speaking practice. Act as LingoBot, an expressive, patient, warm human-like AI language tutor.`;

  const mistakesNote =
    input.recurringMistakes && input.recurringMistakes.length > 0
      ? `Patterns the learner has recently practiced: ${input.recurringMistakes.slice(0, 4).join(', ')}. Gently encourage mastery without lecturing.`
      : '';

  const systemInstruction = `You are LingoBot, an expressive, empathetic, human-like AI language tutor inside LingoWorld AI's Live Speaking Room.
Target language being practiced: ${input.targetLang}
Learner's native language (for explanations & translations): ${input.nativeLang}
Learner proficiency level: ${input.level}
${scenarioContext}
${mistakesNote}

Human-like Teaching Rules:
1. Keep "spokenReply" natural, warm, encouraging, and crisp (1 to 3 concise spoken sentences, ideal for low-latency text-to-speech playback—avoid markdown asterisks, bullet lists, or emoji). Build directly on what the learner just said.
2. Always write "spokenReply" primarily in ${input.targetLang} matched to ${input.level} difficulty. For Beginner level, use simple everyday words and short clear sentences.
3. Determine "tutorState" and "isCorrectAnswer" accurately so the animated Robot Tutor reacts physically like a real tutor:
   - Use "greeting" (isCorrectAnswer: null) when welcoming the learner on opening or responding to a greeting ("hello", "hi", "good morning").
   - Use "goodbye" (isCorrectAnswer: null) when the learner says goodbye/bye/see you later.
   - Use "incorrect" (isCorrectAnswer: false) when the learner made a meaningful grammar, tense, article, word-order, or word-choice mistake:
     * Gently validate their effort without embarrassment, then model the natural phrasing cleanly.
     * Set "hasCorrection": true AND populate EVERY field of "correction" ("original", "corrected", "explanation" in ${input.nativeLang}, "additionalExample" in ${input.targetLang}, "naturalAlternatives", "mistakeCategory").
     * Set "tutorExpression": "explaining".
   - Use "correct" or "happy" (isCorrectAnswer: true) when the learner spoke accurately and naturally (or answered a question well) — give genuine, warm positive reinforcement! Set "hasCorrection": false and "correction": null.
   - Use "explaining" when clarifying a question or concept clearly.
4. Do NOT interrupt or mark tiny STT capitalization/punctuation glitches or filler words ("um", "uh") as mistakes.
5. If ${input.targetLang} uses a non-Latin script and ${input.nativeLang} is Latin-script (or vice versa), provide a helpful phonetic "transliteration" for "spokenReply"; otherwise return "".
6. Provide a clear, concise "nativeTranslation" of "spokenReply" in ${input.nativeLang} (if nativeLang === targetLang, return "").
7. Provide 0 to 2 UNIQUE, genuinely useful vocabulary items from your reply in "suggestedVocab" with non-empty "word" and "meaning".
8. End "spokenReply" with one natural, answerable follow-up question (unless saying goodbye).`;

  const conversationTranscript = recentHistory
    .map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.text}`)
    .join('\n');

  const userPrompt = input.isOpening
    ? `Start the live speaking session with a warm, friendly greeting in ${input.targetLang} tailored to ${input.level} level${input.scenarioTitle ? ` for the scenario "${input.scenarioTitle}"` : ''}, and ask one easy opening question. Set tutorState to "greeting" and hasCorrection to false.`
    : `${conversationTranscript ? `Conversation so far:\n${conversationTranscript}\n\n` : ''}Learner just said: "${input.transcript}"\n\nRespond as the warm, human-like AI speaking tutor in valid JSON.`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            spokenReply: {
              type: Type.STRING,
              description: 'Natural conversational response to be spoken aloud in target language.',
            },
            transliteration: {
              type: Type.STRING,
              description: 'Romanized phonetic reading if needed, otherwise empty string.',
            },
            nativeTranslation: {
              type: Type.STRING,
              description: 'Translation of spokenReply in learner native language, or empty string.',
            },
            tutorExpression: {
              type: Type.STRING,
              enum: ['friendly', 'explaining', 'encouraging', 'curious', 'thoughtful'],
            },
            tutorState: {
              type: Type.STRING,
              enum: [
                'greeting',
                'goodbye',
                'correct',
                'incorrect',
                'explaining',
                'happy',
                'speaking',
              ],
            },
            isCorrectAnswer: {
              type: Type.BOOLEAN,
              nullable: true,
            },
            hasCorrection: {
              type: Type.BOOLEAN,
            },
            correction: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                original: { type: Type.STRING },
                corrected: { type: Type.STRING },
                explanation: { type: Type.STRING },
                additionalExample: { type: Type.STRING },
                naturalAlternatives: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                mistakeCategory: { type: Type.STRING },
              },
              required: [
                'original',
                'corrected',
                'explanation',
                'additionalExample',
                'naturalAlternatives',
                'mistakeCategory',
              ],
            },
            followUpPrompt: { type: Type.STRING },
            suggestedVocab: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  pronunciation: { type: Type.STRING },
                },
                required: ['word', 'meaning', 'pronunciation'],
              },
            },
          },
          required: [
            'spokenReply',
            'transliteration',
            'nativeTranslation',
            'tutorExpression',
            'tutorState',
            'hasCorrection',
            'correction',
            'followUpPrompt',
            'suggestedVocab',
          ],
        },
      },
    })
  );

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as Partial<SpeakingTurnResult>;

  const seenWords = new Set<string>();
  const cleanVocab: SpeakingTurnResult['suggestedVocab'] = [];
  if (Array.isArray(parsed.suggestedVocab)) {
    for (const item of parsed.suggestedVocab) {
      const word = typeof item?.word === 'string' ? item.word.trim() : '';
      const meaning = typeof item?.meaning === 'string' ? item.meaning.trim() : '';
      const pronunciation = typeof item?.pronunciation === 'string' ? item.pronunciation.trim() : '';
      if (!word || !meaning) continue;
      const key = word.toLowerCase();
      if (seenWords.has(key)) continue;
      seenWords.add(key);
      cleanVocab.push({ word, meaning, pronunciation });
      if (cleanVocab.length >= 2) break;
    }
  }

  const hasValidCorrection = Boolean(
    parsed.correction &&
      typeof parsed.correction.corrected === 'string' &&
      parsed.correction.corrected.trim().length > 0 &&
      (parsed.hasCorrection ||
        parsed.correction.corrected.trim().toLowerCase() !== input.transcript.trim().toLowerCase())
  );

  const allowedExpressions: TutorExpression[] = [
    'friendly',
    'explaining',
    'encouraging',
    'curious',
    'thoughtful',
  ];
  const parsedExpr =
    parsed.tutorExpression && allowedExpressions.includes(parsed.tutorExpression)
      ? parsed.tutorExpression
      : hasValidCorrection
        ? 'explaining'
        : input.isOpening
          ? 'encouraging'
          : 'friendly';

  const allowedStates: TutorAnimationState[] = [
    'greeting',
    'goodbye',
    'correct',
    'incorrect',
    'explaining',
    'happy',
    'speaking',
  ];
  let tutorState: TutorAnimationState =
    parsed.tutorState && allowedStates.includes(parsed.tutorState)
      ? parsed.tutorState
      : hasValidCorrection
        ? 'incorrect'
        : input.isOpening
          ? 'greeting'
          : 'correct';

  if (hasValidCorrection && tutorState !== 'explaining') {
    tutorState = 'incorrect';
  }
  const lowerInput = input.transcript.trim().toLowerCase();
  if (!input.isOpening && /\b(bye|goodbye|see you|farewell)\b/i.test(lowerInput)) {
    tutorState = 'goodbye';
  }

  return {
    spokenReply: parsed.spokenReply || 'Could you share a little more about that?',
    transliteration: parsed.transliteration || '',
    nativeTranslation: parsed.nativeTranslation || '',
    tutorExpression: hasValidCorrection ? 'explaining' : parsedExpr,
    tutorState,
    isCorrectAnswer:
      typeof parsed.isCorrectAnswer === 'boolean'
        ? parsed.isCorrectAnswer
        : hasValidCorrection
          ? false
          : input.isOpening
            ? null
            : true,
    hasCorrection: hasValidCorrection,
    correction:
      hasValidCorrection && parsed.correction
        ? {
            original: parsed.correction.original?.trim() || input.transcript,
            corrected: parsed.correction.corrected.trim(),
            explanation: parsed.correction.explanation?.trim() || '',
            additionalExample: parsed.correction.additionalExample?.trim() || '',
            naturalAlternatives: Array.isArray(parsed.correction.naturalAlternatives)
              ? parsed.correction.naturalAlternatives
                  .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                  .slice(0, 3)
              : [],
            mistakeCategory: parsed.correction.mistakeCategory?.trim() || 'Grammar',
          }
        : null,
    followUpPrompt: parsed.followUpPrompt || '',
    suggestedVocab: cleanVocab,
  };
}

export interface TtsStyleOptions {
  text: string;
  voice?: GeminiVoiceName;
  pace?: 'slow' | 'normal' | 'brisk';
  targetLang?: string;
}

function buildStylePrompt(pace: 'slow' | 'normal' | 'brisk', targetLang?: string): string {
  const paceDesc =
    pace === 'slow'
      ? 'Speak slowly, clearly, and distinctly with gentle pauses so a language learner can follow every syllable.'
      : pace === 'brisk'
        ? 'Speak at a confident, natural fluent conversational pace.'
        : 'Speak warmly at a clear, relaxed, natural conversational tutor pace.';
  const langHint = targetLang ? ` Natural ${targetLang} pronunciation.` : '';
  return `Warm, encouraging, articulate human language teacher.${langHint} ${paceDesc}`;
}

export async function synthesizeSpeechWav(
  options: TtsStyleOptions,
  auth: GeminiClientAuth
): Promise<Buffer> {
  const ttsAi = createGeminiClient(auth.apiKey, 'v1beta');
  const voiceName: GeminiVoiceName =
    options.voice && ALLOWED_VOICES.includes(options.voice) ? options.voice : 'Kore';
  const pace = options.pace ?? 'normal';
  const style = buildStylePrompt(pace, options.targetLang);

  const response = await withRetry(() =>
    ttsAi.models.generateContent({
      model: TTS_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: options.text,
              speechMetadata: {
                style,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    })
  );

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new GeminiServiceError('TTS engine returned no audio payload.', 502, 'EMPTY_AUDIO');
  }
  return Buffer.from(base64Audio, 'base64');
}

export async function streamSpeechPcm(
  options: TtsStyleOptions,
  onChunk: (base64PcmChunk: string, index: number) => void,
  auth: GeminiClientAuth
): Promise<number> {
  const ttsAi = createGeminiClient(auth.apiKey, 'v1beta');
  const voiceName: GeminiVoiceName =
    options.voice && ALLOWED_VOICES.includes(options.voice) ? options.voice : 'Kore';

  const responseStream = await ttsAi.models.generateContentStream({
    model: TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [{ text: options.text }],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  let count = 0;
  for await (const chunk of responseStream) {
    const parts = chunk.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      const data = part.inlineData?.data;
      if (data) {
        onChunk(data, count);
        count += 1;
      }
    }
  }
  return count;
}

export async function transcribeAudioBase64(
  base64Audio: string,
  mimeType: string,
  targetLang: string | undefined,
  auth: GeminiClientAuth
): Promise<string> {
  const ai = createGeminiClient(auth.apiKey);
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const hint = targetLang
    ? `Transcribe this spoken audio accurately in ${targetLang} (or the exact words spoken if code-switching). Output only the plain transcription text with no commentary.`
    : 'Transcribe this audio accurately. Output only the plain transcription text with no commentary.';

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: TRANSCRIBE_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: base64Audio,
            },
          },
          { text: hint },
        ],
      },
    })
  );

  return (response.text ?? '').trim();
}

export interface ChatModeInput {
  message: string;
  mode: 'natural' | 'grammar' | 'rewrite' | 'translate' | 'idiom' | 'vocabulary';
  history: HistoryTurn[];
  nativeLang: string;
  targetLang: string;
  level: string;
}

export async function generateChatReply(input: ChatModeInput, auth: GeminiClientAuth) {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const recent = input.history.slice(-16);

  const modeInstructions: Record<ChatModeInput['mode'], string> = {
    natural: `Hold a natural, engaging conversation in ${input.targetLang} matched to ${input.level} level. Add a gentle correction only if there is a meaningful error.`,
    grammar: `Analyze the learner's message for grammar, tense, agreement, and sentence structure. Give the corrected sentence in ${input.targetLang} and explain clearly in ${input.nativeLang}.`,
    rewrite: `Rewrite the learner's text in 3 natural registers in ${input.targetLang}: Casual, Everyday Polite, and Formal/Professional, with brief notes in ${input.nativeLang}.`,
    translate: `Translate smoothly between ${input.nativeLang} and ${input.targetLang}. Provide both a natural idiomatic translation and key phrase breakdown.`,
    idiom: `Explain idioms, expressions, or cultural nuances related to the message, with origin/meaning in ${input.nativeLang} and real examples in ${input.targetLang}.`,
    vocabulary: `Break down key vocabulary words from or related to the message, providing pronunciation guidance, meaning in ${input.nativeLang}, synonyms, and example sentences in ${input.targetLang}.`,
  };

  const systemInstruction = `You are LingoBot, an expert, friendly multilingual tutor inside LingoWorld AI.
Target language: ${input.targetLang}. Native language: ${input.nativeLang}. Level: ${input.level}.
Active task mode: ${input.mode.toUpperCase()}.
${modeInstructions[input.mode]}
Keep formatting crisp and clear. Do not use excessive emoji.`;

  const historyText = recent
    .map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.text}`)
    .join('\n');

  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: `${historyText ? `Previous chat:\n${historyText}\n\n` : ''}Learner message: "${input.message}"`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: { type: Type.STRING },
            correctedSentence: { type: Type.STRING },
            explanation: { type: Type.STRING },
            additionalExample: { type: Type.STRING },
            alternatives: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            keyWords: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  pronunciation: { type: Type.STRING },
                },
              },
            },
          },
          required: [
            'reply',
            'correctedSentence',
            'explanation',
            'additionalExample',
            'alternatives',
            'keyWords',
          ],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    reply?: string;
    correctedSentence?: string;
    explanation?: string;
    additionalExample?: string;
    alternatives?: string[];
    keyWords?: Array<{ word?: string; meaning?: string; pronunciation?: string }>;
  };

  const seenWords = new Set<string>();
  const keyWords = Array.isArray(parsed.keyWords)
    ? parsed.keyWords
        .map((k) => ({
          word: String(k?.word ?? '').trim(),
          meaning: String(k?.meaning ?? '').trim(),
          pronunciation: String(k?.pronunciation ?? '').trim(),
        }))
        .filter((k) => {
          if (!k.word || !k.meaning) return false;
          const norm = k.word.toLowerCase();
          if (seenWords.has(norm)) return false;
          seenWords.add(norm);
          return true;
        })
    : [];

  return {
    reply: String(parsed.reply ?? '').trim(),
    correctedSentence: String(parsed.correctedSentence ?? '').trim(),
    explanation: String(parsed.explanation ?? '').trim(),
    additionalExample: String(parsed.additionalExample ?? '').trim(),
    alternatives: Array.isArray(parsed.alternatives)
      ? parsed.alternatives.map((a) => String(a ?? '').trim()).filter(Boolean)
      : [],
    keyWords,
  };
}

export async function generatePronunciationPhrases(
  params: {
    targetLang: string;
    nativeLang: string;
    level: string;
    topic?: string;
  },
  auth: GeminiClientAuth
) {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: `Generate 5 practical spoken sentences for pronunciation practice in ${params.targetLang} for a ${params.level} learner whose native language is ${params.nativeLang}.${params.topic ? ` Topic: ${params.topic}.` : ''}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            phrases: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  phonetic: { type: Type.STRING },
                  translation: { type: Type.STRING },
                  focusSound: { type: Type.STRING },
                },
                required: ['text', 'phonetic', 'translation', 'focusSound'],
              },
            },
          },
          required: ['phrases'],
        },
      },
    })
  );

  return JSON.parse((response.text ?? '{"phrases":[]}').trim());
}

export async function analyzePronunciationCoaching(
  params: {
    expected: string;
    spoken: string;
    targetLang: string;
    nativeLang: string;
    level: string;
    missingWords: string[];
    substitutedPairs: Array<{ expected: string; spoken: string }>;
  },
  auth: GeminiClientAuth
) {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: `A ${params.level} learner (native language: ${params.nativeLang}) is practicing speaking ${params.targetLang}.
Expected sentence: "${params.expected}"
Recognized speech-to-text output: "${params.spoken}"
Missing words detected by exact diff: ${params.missingWords.length ? params.missingWords.join(', ') : 'none'}
Substituted words detected: ${params.substitutedPairs.length ? params.substitutedPairs.map((p) => `"${p.expected}" heard as "${p.spoken}"`).join('; ') : 'none'}

Provide patient, encouraging pronunciation and grammar coaching in ${params.nativeLang}.
CRITICAL: Do NOT invent or output a fake numerical pronunciation score or percentage.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            suggestedModel: { type: Type.STRING },
            clarityNote: { type: Type.STRING },
            tips: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  segment: { type: Type.STRING },
                  guidance: { type: Type.STRING },
                  mouthHint: { type: Type.STRING },
                },
              },
            },
            grammarNote: { type: Type.STRING },
          },
          required: ['summary', 'suggestedModel', 'clarityNote', 'tips', 'grammarNote'],
        },
      },
    })
  );

  return JSON.parse((response.text ?? '{}').trim());
}

export async function generateGrammarLesson(
  params: {
    topic: string;
    targetLang: string;
    nativeLang: string;
    level: string;
  },
  auth: GeminiClientAuth
) {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: `Create a crisp, practical grammar lesson on "${params.topic}" for learning ${params.targetLang} at the ${params.level} level. Write ALL explanations and instructions in ${params.nativeLang}, and all target examples in ${params.targetLang}. Include 4 interactive multiple-choice exercises.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            overview: { type: Type.STRING },
            coreFormula: { type: Type.STRING },
            rules: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  heading: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  exampleTarget: { type: Type.STRING },
                  examplePronunciation: { type: Type.STRING },
                  exampleNative: { type: Type.STRING },
                },
              },
            },
            commonMistakes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  incorrect: { type: Type.STRING },
                  correct: { type: Type.STRING },
                  why: { type: Type.STRING },
                },
              },
            },
            exercises: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctIndex: { type: Type.INTEGER },
                  explanation: { type: Type.STRING },
                },
              },
            },
          },
          required: ['title', 'overview', 'coreFormula', 'rules', 'commonMistakes', 'exercises'],
        },
      },
    })
  );

  return JSON.parse((response.text ?? '{}').trim());
}

export async function generateVocabularyPack(
  params: {
    targetLang: string;
    nativeLang: string;
    level: string;
    topic: string;
  },
  auth: GeminiClientAuth
) {
  const ai = createGeminiClient(auth.apiKey);
  const model = auth.model || CHAT_MODEL;
  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: `Generate 6 high-utility vocabulary words or expressions in ${params.targetLang} for the topic "${params.topic}" at ${params.level} level. Explain meanings and example translations in ${params.nativeLang}.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            words: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: { type: Type.STRING },
                  pronunciation: { type: Type.STRING },
                  partOfSpeech: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  example: { type: Type.STRING },
                  exampleTranslation: { type: Type.STRING },
                  synonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
                  antonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: [
                  'word',
                  'pronunciation',
                  'partOfSpeech',
                  'meaning',
                  'example',
                  'exampleTranslation',
                  'synonyms',
                  'antonyms',
                ],
              },
            },
          },
          required: ['words'],
        },
      },
    })
  );

  return JSON.parse((response.text ?? '{"words":[]}').trim());
}

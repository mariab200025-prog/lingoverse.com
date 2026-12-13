import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Copy,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { ApiClientError, sendChatMessage } from '../services/apiClient';
import { useAudioPlaybackTts } from '../hooks/useAudioPlaybackTts';
import { GrammarCorrectionCard } from './GrammarCorrectionCard';
import type {
  ChatMessage,
  ChatMode,
  LanguageConfig,
  NavView,
  ProficiencyLevel,
  VocabSuggestion,
  VoiceSettings,
} from '../types';

const MODES: Array<{ id: ChatMode; label: string; placeholder: string }> = [
  { id: 'natural', label: 'Natural Chat', placeholder: 'Chat naturally in your target language...' },
  { id: 'grammar', label: 'Grammar Check', placeholder: 'Paste or write a sentence to check grammar...' },
  { id: 'rewrite', label: 'Rewrite', placeholder: 'Enter a sentence to see casual, polite & formal rewrites...' },
  { id: 'translate', label: 'Translate', placeholder: 'Enter text in either language to translate with nuance...' },
  { id: 'idiom', label: 'Idioms', placeholder: 'Ask about an idiom, slang, or natural expression...' },
  { id: 'vocabulary', label: 'Vocabulary', placeholder: 'Enter a topic or word to break down meanings & examples...' },
];

interface ChatViewProps {
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  settings: VoiceSettings;
  messages: ChatMessage[];
  savedWordsSet: Set<string>;
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onRecordChatMessage: () => void;
  onSaveVocab: (item: VocabSuggestion) => void;
  onPracticePronunciation?: (sentence: string) => void;
  onNavigate?: (view: NavView) => void;
}

interface FailedTurn {
  text: string;
  mode: ChatMode;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  replaceAssistantId?: string;
}

interface ChatMessageItemProps {
  msg: ChatMessage;
  idx: number;
  targetDir: 'ltr' | 'rtl';
  nativeDir: 'ltr' | 'rtl';
  isThisSpeaking: boolean;
  isThisCopied: boolean;
  isThisRetrying: boolean;
  loading: boolean;
  savedWordsSet: Set<string>;
  savedLocal: Set<string>;
  onToggleListen: (id: string, textToSpeak: string) => void;
  onCopy: (msg: ChatMessage) => void;
  onRetry: (assistantIdx: number) => void;
  onSaveVocab: (item: VocabSuggestion) => void;
  onPracticePronunciation?: (sentence: string) => void;
}

const ChatMessageItem = memo(function ChatMessageItem({
  msg,
  idx,
  targetDir,
  nativeDir,
  isThisSpeaking,
  isThisCopied,
  isThisRetrying,
  loading,
  savedWordsSet,
  savedLocal,
  onToggleListen,
  onCopy,
  onRetry,
  onSaveVocab,
  onPracticePronunciation,
}: ChatMessageItemProps) {
  const isUser = msg.role === 'user';
  const timeStr = new Date(msg.timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const handleListenFix = useCallback(
    (sentence: string) => {
      onToggleListen(`${msg.id}-fix`, sentence);
    },
    [msg.id, onToggleListen]
  );

  return (
    <article
      data-role={msg.role}
      className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`flex items-baseline gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400 ${
          isUser ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          {isUser ? 'You' : 'LingoBot'}
        </span>
        <span className="capitalize">{msg.mode}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={msg.timestamp} className="font-mono tabular-nums">
          {timeStr}
        </time>
        {!isUser && msg.providerName && (
          <>
            <span aria-hidden="true">·</span>
            <span
              data-testid="chat-provider-attribution"
              className="text-slate-400 dark:text-slate-500"
            >
              {msg.providerName}
              {msg.modelUsed ? ` (${msg.modelUsed})` : ''}
              {msg.fellBackFrom ? ` · fallback from ${msg.fellBackFrom}` : ''}
            </span>
          </>
        )}
      </div>

      {isUser ? (
        <div className="max-w-[84%] rounded-2xl rounded-tr-sm bg-blue-700 px-4 py-3 text-sm leading-relaxed text-white shadow-xs sm:max-w-[76%] dark:bg-blue-600">
          <p dir="auto" className="break-words whitespace-pre-wrap">
            {msg.text}
          </p>
        </div>
      ) : (
        <div className="w-full max-w-[94%] space-y-2.5 sm:max-w-[88%]">
          <div
            className={`rounded-2xl rounded-tl-sm border border-slate-200 bg-slate-50/60 px-4 py-3.5 text-sm leading-relaxed text-slate-900 transition-opacity dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-100 ${
              isThisRetrying ? 'opacity-55' : 'opacity-100'
            }`}
          >
            <p
              dir={msg.mode === 'translate' ? 'auto' : targetDir}
              className="break-words whitespace-pre-wrap"
            >
              {msg.text}
            </p>

            {/* Shared word-level diff GrammarCorrectionCard when a correction is returned */}
            {msg.correctedSentence ? (
              <div className="mt-3">
                <GrammarCorrectionCard
                  original={msg.originalSentence}
                  corrected={msg.correctedSentence}
                  explanation={msg.explanation}
                  additionalExample={msg.additionalExample}
                  naturalAlternatives={msg.alternatives}
                  targetDir={targetDir}
                  nativeDir={nativeDir}
                  onListen={handleListenFix}
                  onPractice={onPracticePronunciation}
                />
              </div>
            ) : (
              <>
                {msg.explanation && (
                  <p
                    dir={nativeDir}
                    className="mt-2.5 border-t border-slate-200/80 pt-2.5 text-xs leading-relaxed text-slate-600 break-words dark:border-slate-800 dark:text-slate-300"
                  >
                    {msg.explanation}
                  </p>
                )}

                {msg.additionalExample && (
                  <p
                    dir={targetDir}
                    className="mt-2 border-t border-slate-200/70 pt-2 text-xs text-slate-700 break-words dark:border-slate-800 dark:text-slate-200"
                  >
                    <span className="font-medium text-slate-500 dark:text-slate-400">
                      Example:{' '}
                    </span>
                    {msg.additionalExample}
                  </p>
                )}

                {msg.alternatives && msg.alternatives.length > 0 && (
                  <div className="mt-2.5 space-y-1 border-t border-slate-200/80 pt-2.5 text-xs dark:border-slate-800">
                    <p className="font-medium text-slate-500 dark:text-slate-400">
                      Natural alternatives:
                    </p>
                    <ul className="space-y-1 text-slate-800 dark:text-slate-200">
                      {msg.alternatives.map((alt, i) => (
                        <li key={i} dir={targetDir} className="break-words">
                          {i + 1}. {alt}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {/* Assistant response action bar: Listen/Stop, Copy, Retry */}
            <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-200/70 pt-2.5 text-[11px] font-medium text-slate-500 dark:border-slate-800/90 dark:text-slate-400">
              <button
                type="button"
                onClick={() => onToggleListen(msg.id, msg.text)}
                aria-label={isThisSpeaking ? 'Stop audio playback' : 'Listen to response'}
                className={`inline-flex items-center gap-1.5 transition-colors ${
                  isThisSpeaking
                    ? 'text-blue-700 dark:text-blue-400'
                    : 'hover:text-blue-700 dark:hover:text-blue-400'
                }`}
              >
                {isThisSpeaking ? (
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{isThisSpeaking ? 'Stop' : 'Listen'}</span>
              </button>

              <button
                type="button"
                onClick={() => onCopy(msg)}
                aria-label="Copy tutor response"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-slate-900 dark:hover:text-slate-100"
              >
                {isThisCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className={isThisCopied ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                  {isThisCopied ? 'Copied' : 'Copy'}
                </span>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => onRetry(idx)}
                aria-label="Retry response"
                className="inline-flex items-center gap-1.5 transition-colors hover:text-slate-900 disabled:opacity-45 dark:hover:text-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isThisRetrying ? 'Retrying...' : 'Retry'}</span>
              </button>
            </div>
          </div>

          {msg.keyWords && msg.keyWords.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[11px] text-slate-600 dark:text-slate-300">
              {msg.keyWords.map((kw, kwIdx) => {
                const saved =
                  savedWordsSet.has(kw.word.toLowerCase()) ||
                  savedLocal.has(kw.word.toLowerCase());
                return (
                  <button
                    key={`${kw.word}-${kwIdx}`}
                    type="button"
                    disabled={saved}
                    onClick={() => onSaveVocab(kw)}
                    className="inline-flex items-center gap-1 transition-colors hover:text-blue-700 disabled:text-emerald-700 dark:hover:text-blue-400 dark:disabled:text-emerald-400"
                  >
                    {saved ? (
                      <Check className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span dir={targetDir} className="font-semibold">
                      {kw.word}
                    </span>
                    <span>— {kw.meaning}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
});

export function ChatView({
  nativeLang,
  targetLang,
  level,
  settings,
  messages,
  savedWordsSet,
  onMessagesChange,
  onRecordChatMessage,
  onSaveVocab,
  onPracticePronunciation,
  onNavigate,
}: ChatViewProps) {
  const [mode, setMode] = useState<ChatMode>('natural');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [failedTurn, setFailedTurn] = useState<FailedTurn | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [savedLocal, setSavedLocal] = useState<Set<string>>(new Set());

  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inFlightRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const tts = useAudioPlaybackTts();

  const currentMode = MODES.find((m) => m.id === mode) ?? MODES[0];

  useEffect(() => {
    if (messages.length === 0 && !loading) return;
    const feed = endRef.current?.parentElement;
    if (feed && feed.scrollHeight > feed.clientHeight) {
      feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    }
  }, [messages.length, loading]);

  // Auto-resize multiline composer up to 144px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(144, Math.max(42, el.scrollHeight))}px`;
  }, [input]);

  // Clear speaking badge once TTS playback finishes
  useEffect(() => {
    if (!tts.isSpeaking && !tts.isBuffering && speakingId !== null) {
      setSpeakingId(null);
    }
  }, [tts.isSpeaking, tts.isBuffering, speakingId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      tts.stop();
    };
  }, [tts.stop]);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const speakingIdRef = useRef(speakingId);
  speakingIdRef.current = speakingId;

  const requestTutorReply = useCallback(
    async (turn: FailedTurn) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setError(null);
      setErrorCode(null);
      setFailedTurn(null);
      setLoading(true);
      if (turn.replaceAssistantId) {
        setRetryingId(turn.replaceAssistantId);
      }

      try {
        const res = await sendChatMessage({
          message: turn.text,
          mode: turn.mode,
          history: turn.history,
          nativeLang: nativeLang.name,
          targetLang: targetLang.name,
          level,
        });

        const aiMsg: ChatMessage = {
          id: turn.replaceAssistantId ?? `cm-a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          mode: turn.mode,
          timestamp: new Date().toISOString(),
          originalSentence: res.correctedSentence ? turn.text : undefined,
          correctedSentence: res.correctedSentence || undefined,
          explanation: res.explanation || undefined,
          additionalExample: res.additionalExample || undefined,
          alternatives: Array.isArray(res.alternatives) ? res.alternatives : [],
          keyWords: Array.isArray(res.keyWords) ? res.keyWords : [],
          providerUsed: res.providerUsed,
          providerName: res.providerName,
          modelUsed: res.modelUsed,
          fellBackFrom: res.fellBackFrom,
        };

        if (turn.replaceAssistantId) {
          onMessagesChange((prev) =>
            prev.map((m) => (m.id === turn.replaceAssistantId ? aiMsg : m))
          );
        } else {
          onMessagesChange((prev) => [...prev, aiMsg]);
          onRecordChatMessage();
        }
      } catch (err) {
        setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
        setError(err instanceof Error ? err.message : 'Unable to reach tutor right now.');
        setFailedTurn(turn);
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRetryingId(null);
      }
    },
    [level, nativeLang.name, onMessagesChange, onRecordChatMessage, targetLang.name]
  );

  const submitCurrentInput = async () => {
    const trimmed = input.trim();
    if (!trimmed || inFlightRef.current) return;

    setInput('');
    const history = messages.map((m) => ({ role: m.role, text: m.text }));
    const userMsg: ChatMessage = {
      id: `cm-u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      mode,
      timestamp: new Date().toISOString(),
    };
    onMessagesChange((prev) => [...prev, userMsg]);

    await requestTutorReply({ text: trimmed, mode, history });
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCurrentInput();
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitCurrentInput();
    }
  };

  const handleRetryAssistantMessage = useCallback(
    (assistantIdx: number) => {
      if (inFlightRef.current) return;
      const curMessages = messagesRef.current;
      const assistantMsg = curMessages[assistantIdx];
      if (!assistantMsg || assistantMsg.role !== 'assistant') return;

      // Locate the preceding user message
      let userIdx = assistantIdx - 1;
      while (userIdx >= 0 && curMessages[userIdx].role !== 'user') {
        userIdx -= 1;
      }
      if (userIdx < 0) return;

      const precedingUser = curMessages[userIdx];
      const history = curMessages
        .slice(0, userIdx)
        .map((m) => ({ role: m.role, text: m.text }));

      void requestTutorReply({
        text: precedingUser.text,
        mode: precedingUser.mode,
        history,
        replaceAssistantId: assistantMsg.id,
      });
    },
    [requestTutorReply]
  );

  const handleCopy = useCallback(async (msg: ChatMessage) => {
    const parts = [msg.text];
    if (msg.correctedSentence) parts.push(`Corrected: ${msg.correctedSentence}`);
    if (msg.explanation) parts.push(`Why: ${msg.explanation}`);
    if (msg.additionalExample) parts.push(`Example: ${msg.additionalExample}`);
    const payload = parts.join('\n');

    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      const helper = document.createElement('textarea');
      helper.value = payload;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      document.execCommand('copy');
      document.body.removeChild(helper);
    }

    setCopiedId(msg.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId((cur) => (cur === msg.id ? null : cur));
    }, 1800);
  }, []);

  const handleToggleListen = useCallback(
    async (id: string, textToSpeak: string) => {
      if (speakingIdRef.current === id && (tts.isSpeaking || tts.isBuffering)) {
        tts.stop();
        setSpeakingId(null);
        return;
      }
      tts.stop();
      tts.unlock();
      setSpeakingId(id);
      await tts.speak({
        text: textToSpeak,
        bcp47: targetLang.bcp47,
        targetLangName: targetLang.name,
        engine: settings.ttsEngine,
        voice: settings.voiceName,
        pace: settings.pace,
        allowBrowserFallback: true,
      });
    },
    [settings.pace, settings.ttsEngine, settings.voiceName, targetLang.bcp47, targetLang.name, tts]
  );

  const handleSaveWordFromRow = useCallback(
    (kw: VocabSuggestion) => {
      onSaveVocab(kw);
      setSavedLocal((s) => new Set(s).add(kw.word.toLowerCase()));
    },
    [onSaveVocab]
  );

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-4">
      {/* Header + Mode Segmented Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            AI Language Chat
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            LingoBot · {targetLang.name} ({targetLang.nativeName}) · explained in {nativeLang.name} ·{' '}
            {level}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              tts.stop();
              setSpeakingId(null);
              setError(null);
              setFailedTurn(null);
              onMessagesChange(() => []);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear chat</span>
          </button>
        )}

        <div
          className="flex w-full flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900"
          role="tablist"
          aria-label="AI chat mode"
        >
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === m.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onNavigate && (errorCode === 'AUTH_REQUIRED' || errorCode === '401') && (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
              >
                Sign in
              </button>
            )}
            {onNavigate && errorCode === 'API_KEY_MISSING' && (
              <button
                type="button"
                onClick={() => onNavigate('ai-providers')}
                className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                Add API Key
              </button>
            )}
            {failedTurn && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void requestTutorReply(failedTurn)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Transcript Container */}
      <div className="flex min-h-[430px] flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white lg:max-h-[calc(100vh-268px)] dark:border-slate-800 dark:bg-[#111827]">
        <div className="thin-scroll flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
          {messages.length === 0 ? (
            <div className="mx-auto max-w-lg py-12 text-center">
              <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Contextual {targetLang.name} text tutoring
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Practice natural conversation, check grammar with inline word diffs, compare
                registers, translate nuances, or save vocabulary straight to your flashcards.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {[
                  'Yesterday I go to the market and buy fruits.',
                  `How do you politely introduce yourself in ${targetLang.name}?`,
                  `Teach me a common everyday idiom in ${targetLang.name}.`,
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      setInput(sample);
                      textareaRef.current?.focus();
                    }}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-left text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-700"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <ChatMessageItem
                key={msg.id}
                msg={msg}
                idx={idx}
                targetDir={targetLang.dir}
                nativeDir={nativeLang.dir}
                isThisSpeaking={speakingId === msg.id && (tts.isSpeaking || tts.isBuffering)}
                isThisCopied={copiedId === msg.id}
                isThisRetrying={retryingId === msg.id}
                loading={loading}
                savedWordsSet={savedWordsSet}
                savedLocal={savedLocal}
                onToggleListen={handleToggleListen}
                onCopy={handleCopy}
                onRetry={handleRetryAssistantMessage}
                onSaveVocab={handleSaveWordFromRow}
                onPracticePronunciation={onPracticePronunciation}
              />
            ))
          )}

          {loading && !retryingId && (
            <div
              role="status"
              aria-live="polite"
              data-testid="chat-typing-indicator"
              className="flex flex-col items-start gap-1.5"
            >
              <span className="px-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                LingoBot is thinking
              </span>
              <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-[#0D1320]">
                <span className="lw-typing-dot h-2 w-2 rounded-full bg-slate-400 dark:bg-slate-500" />
                <span className="lw-typing-dot lw-typing-dot-2 h-2 w-2 rounded-full bg-slate-400 dark:bg-slate-500" />
                <span className="lw-typing-dot lw-typing-dot-3 h-2 w-2 rounded-full bg-slate-400 dark:bg-slate-500" />
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Multi-line Auto-Resizing Composer (Enter sends, Shift+Enter adds newline) */}
        <form
          onSubmit={handleSend}
          className="flex items-end gap-2.5 border-t border-slate-200 bg-slate-50/75 px-4 py-3 dark:border-slate-800 dark:bg-[#0D1320]"
        >
          <label htmlFor="ai-chat-input" className="sr-only">
            Message to AI language tutor
          </label>
          <textarea
            ref={textareaRef}
            id="ai-chat-input"
            rows={1}
            dir="auto"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={currentMode.placeholder}
            className="max-h-36 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={!input.trim() || loading}
            className="inline-flex h-[42px] items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-blue-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Send</span>
          </button>
        </form>
        <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-1.5 text-[11px] text-slate-400 dark:border-slate-800/70 dark:bg-[#0D1320] dark:text-slate-500">
          Press Enter to send · Shift+Enter for a new line
        </div>
      </div>
    </div>
  );
}

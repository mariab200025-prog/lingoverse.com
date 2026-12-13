import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Hand,
  Loader2,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  User,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiClientError, sendSpeakingTurn } from '../services/apiClient';
import { useMicrophonePermission } from '../hooks/useMicrophonePermission';
import { useWebSpeechStt } from '../hooks/useWebSpeechStt';
import { useAudioPlaybackTts } from '../hooks/useAudioPlaybackTts';
import { useVoiceActivityMonitor } from '../hooks/useVoiceActivityMonitor';
import { useGeminiAudioRecorder } from '../hooks/useGeminiAudioRecorder';
import { VoiceActivityStage, type SpeakingRoomPhase } from './VoiceActivityStage';
import { RobotTutorStage } from './RobotTutorStage';
import { SessionClock } from './SessionClock';
import { VoiceTelemetryMeter } from './VoiceTelemetryMeter';
import { GrammarCorrectionCard } from './GrammarCorrectionCard';
import { getSupportTierLabel } from '../utils/languageUtils';
import {
  normalizeRobotTutorState,
  type RobotTutorState,
} from '../utils/robotRigMath';
import type {
  GeminiVoiceName,
  LanguageConfig,
  NavView,
  ProficiencyLevel,
  ScenarioConfig,
  ServerHealth,
  SpeakingMessage,
  SpeakingPace,
  SttEngineMode,
  TtsEngineMode,
  TutorExpression,
  VocabSuggestion,
  VoiceSettings,
} from '../types';

const LEVELS: ProficiencyLevel[] = [
  'Beginner',
  'Elementary',
  'Intermediate',
  'Upper Intermediate',
  'Advanced',
];

const VOICES: Array<{ id: GeminiVoiceName; tone: string }> = [
  { id: 'Kore', tone: 'Warm' },
  { id: 'Zephyr', tone: 'Calm' },
  { id: 'Puck', tone: 'Bright' },
  { id: 'Charon', tone: 'Deep' },
  { id: 'Fenrir', tone: 'Crisp' },
];

interface LiveSpeakingRoomProps {
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  activeScenario: ScenarioConfig;
  settings: VoiceSettings;
  messages: SpeakingMessage[];
  isDark: boolean;
  isSignedIn?: boolean;
  serverHealth: ServerHealth | null;
  recurringMistakeCategories: string[];
  savedWordsSet: Set<string>;
  onChangeLevel: (level: ProficiencyLevel) => void;
  onOpenNativePicker: () => void;
  onOpenTargetPicker: () => void;
  onSwapLanguages: () => void;
  onClearScenario: () => void;
  onUpdateSettings: (patch: Partial<VoiceSettings>) => void;
  onMessagesChange: (updater: (prev: SpeakingMessage[]) => SpeakingMessage[]) => void;
  onRecordSpeakingTurn: (secondsDelta: number, correction?: { category: string; original: string; corrected: string }) => void;
  onEndSession: (durationSeconds: number) => void;
  onSaveVocab: (item: VocabSuggestion) => void;
  onPracticePronunciation: (sentence: string) => void;
  onNavigate?: (view: NavView) => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

interface SpeakingMessageItemProps {
  msg: SpeakingMessage;
  targetDir: 'ltr' | 'rtl';
  nativeDir: 'ltr' | 'rtl';
  showTransliterations: boolean;
  showTranslations: boolean;
  isReplaying: boolean;
  savedWordsSet: Set<string>;
  recentlySaved: Set<string>;
  onReplay: (msg: SpeakingMessage, paceOverride?: SpeakingPace) => void;
  onListenCorrection: (text: string) => void;
  onPracticePronunciation: (corrected: string) => void;
  onSaveVocab: (vocab: VocabSuggestion) => void;
}

const SpeakingMessageItem = memo(function SpeakingMessageItem({
  msg,
  targetDir,
  nativeDir,
  showTransliterations,
  showTranslations,
  isReplaying,
  savedWordsSet,
  recentlySaved,
  onReplay,
  onListenCorrection,
  onPracticePronunciation,
  onSaveVocab,
}: SpeakingMessageItemProps) {
  return (
    <article className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          {msg.role === 'user' ? 'You' : 'LingoBot'}
        </span>
        <div className="flex items-center gap-1.5 font-mono tabular-nums">
          {msg.role === 'user' && msg.sttConfidence !== null && msg.sttConfidence !== undefined && (
            <span>STT {Math.round(msg.sttConfidence * 100)}%</span>
          )}
          {msg.role === 'assistant' && msg.audioLatencyMs != null && (
            <span>
              {msg.ttsEngineUsed === 'gemini-stream'
                ? 'PCM'
                : msg.ttsEngineUsed === 'gemini-wav'
                  ? 'WAV'
                  : 'Browser'}{' '}
              · {msg.audioLatencyMs}ms
            </span>
          )}
          <span>{formatTime(msg.timestamp)}</span>
        </div>
      </div>

      {/* Message body */}
      <div
        className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
          msg.role === 'user'
            ? 'bg-slate-100 text-slate-900 dark:bg-slate-800/80 dark:text-slate-100'
            : 'border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-100'
        }`}
      >
        <p dir={targetDir}>{msg.text}</p>

        {msg.role === 'assistant' && showTransliterations && msg.transliteration && (
          <p className="mt-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
            {msg.transliteration}
          </p>
        )}

        {msg.role === 'assistant' && showTranslations && msg.nativeTranslation && (
          <p
            dir={nativeDir}
            className="mt-1.5 border-t border-slate-100 pt-1.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300"
          >
            {msg.nativeTranslation}
          </p>
        )}

        {msg.role === 'assistant' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => onReplay(msg)}
              className="inline-flex items-center gap-1 hover:text-blue-700 dark:hover:text-blue-400"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>{isReplaying ? 'Stop' : 'Listen'}</span>
            </button>
            <button
              type="button"
              onClick={() => onReplay(msg, 'slow')}
              className="hover:text-blue-700 dark:hover:text-blue-400"
            >
              Listen slowly
            </button>
          </div>
        )}
      </div>

      {/* Upgraded inline word-diff Grammar Correction Card */}
      {msg.role === 'assistant' && msg.hasCorrection && msg.correction && (
        <GrammarCorrectionCard
          category={msg.correction.mistakeCategory}
          original={msg.correction.original}
          corrected={msg.correction.corrected}
          explanation={msg.correction.explanation}
          additionalExample={msg.correction.additionalExample}
          naturalAlternatives={msg.correction.naturalAlternatives}
          targetDir={targetDir}
          nativeDir={nativeDir}
          onListen={onListenCorrection}
          onPractice={onPracticePronunciation}
        />
      )}

      {/* Saveable Vocabulary Suggestions */}
      {msg.role === 'assistant' && msg.suggestedVocab && msg.suggestedVocab.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] text-slate-600 dark:text-slate-300">
          {msg.suggestedVocab.map((v, vIdx) => {
            const isSaved =
              savedWordsSet.has(v.word.toLowerCase()) ||
              recentlySaved.has(v.word.toLowerCase());
            return (
              <button
                key={`${v.word}-${vIdx}`}
                type="button"
                disabled={isSaved}
                onClick={() => onSaveVocab(v)}
                className="inline-flex items-center gap-1 text-left transition-colors hover:text-blue-700 disabled:text-emerald-700 dark:hover:text-blue-400 dark:disabled:text-emerald-400"
              >
                {isSaved ? (
                  <Check className="h-3 w-3 shrink-0" />
                ) : (
                  <BookmarkPlus className="h-3 w-3 shrink-0" />
                )}
                <span dir={targetDir} className="font-semibold">
                  {v.word}
                </span>
                {v.meaning && (
                  <>
                    <span className="text-slate-400">—</span>
                    <span>{v.meaning}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
});

export function LiveSpeakingRoom({
  nativeLang,
  targetLang,
  level,
  activeScenario,
  settings,
  messages,
  isDark,
  isSignedIn = false,
  serverHealth,
  recurringMistakeCategories,
  savedWordsSet,
  onChangeLevel,
  onOpenNativePicker,
  onOpenTargetPicker,
  onSwapLanguages,
  onClearScenario,
  onUpdateSettings,
  onMessagesChange,
  onRecordSpeakingTurn,
  onEndSession,
  onSaveVocab,
  onPracticePronunciation,
  onNavigate,
}: LiveSpeakingRoomProps) {
  const [sessionActive, setSessionActive] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [sttSpeechFlag, setSttSpeechFlag] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [typedInput, setTypedInput] = useState('');
  const [showPipelinePanel, setShowPipelinePanel] = useState(false);
  const [clockResetSignal, setClockResetSignal] = useState(0);
  const sessionSecondsRef = useRef(0);
  const [replayingMsgId, setReplayingMsgId] = useState<string | null>(null);
  const [recentlySaved, setRecentlySaved] = useState<Set<string>>(new Set());
  const [overrideTutorState, setOverrideTutorState] = useState<RobotTutorState | null>(null);
  const [lastReplyExplaining, setLastReplyExplaining] = useState(false);
  const overrideTimerRef = useRef<number | null>(null);
  const [activeSpokenText, setActiveSpokenText] = useState<string>('');
  const [lastFailedTurn, setLastFailedTurn] = useState<{
    text: string;
    sttEngine: 'webspeech' | 'gemini-transcribe' | 'text';
  } | null>(null);
  const inFlightTextRef = useRef<string | null>(null);

  const triggerTemporaryTutorState = useCallback((next: RobotTutorState, durationMs = 2300) => {
    if (overrideTimerRef.current !== null) {
      window.clearTimeout(overrideTimerRef.current);
    }
    setOverrideTutorState(next);
    overrideTimerRef.current = window.setTimeout(() => {
      setOverrideTutorState(null);
      overrideTimerRef.current = null;
    }, durationMs);
  }, []);

  const turnAbortRef = useRef<AbortController | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sessionActiveRef = useRef(sessionActive);
  sessionActiveRef.current = sessionActive;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const lastTurnTimestampRef = useRef<number>(Date.now());

  const mic = useMicrophonePermission();
  const tts = useAudioPlaybackTts();
  const clipRecorder = useGeminiAudioRecorder();

  // Decide which STT engine is active given user setting, browser support, and language tier
  const webSpeechAvailable = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  const resolvedSttMode: 'webspeech' | 'gemini-record' = useMemo(() => {
    if (settings.sttEngine === 'gemini-record') return 'gemini-record';
    if (settings.sttEngine === 'webspeech') {
      return webSpeechAvailable ? 'webspeech' : 'gemini-record';
    }
    // Auto mode: prefer real-time Web Speech API for full-support languages when browser exposes it
    if (webSpeechAvailable && targetLang.supportTier === 'full') {
      return 'webspeech';
    }
    return 'gemini-record';
  }, [settings.sttEngine, webSpeechAvailable, targetLang.supportTier]);

  // Ref for re-entering listening state smoothly after TTS ends
  const resumeListeningRef = useRef<() => void>(() => {});

  const handleUserUtterance = useCallback(
    async (
      rawText: string,
      meta: { sttEngine: 'webspeech' | 'gemini-transcribe' | 'text'; confidence?: number | null }
    ) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;
      // Guard against accidental duplicate rapid submission of identical text
      if (inFlightTextRef.current === cleaned) return;
      inFlightTextRef.current = cleaned;

      setApiError(null);
      setTtsNotice(null);
      setLastFailedTurn(null);

      // Pause live mic STT while the AI thinks and speaks so it does not echo its own TTS
      if (resolvedSttMode === 'webspeech') {
        sttStopRef.current();
      }
      tts.stop();

      if (turnAbortRef.current) {
        turnAbortRef.current.abort();
      }
      const controller = new AbortController();
      turnAbortRef.current = controller;

      const userMsg: SpeakingMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: cleaned,
        timestamp: new Date().toISOString(),
        sttEngine: meta.sttEngine,
        sttConfidence: meta.confidence ?? null,
      };

      const historySnapshot = messagesRef.current.map((m) => ({
        role: m.role,
        text: m.text,
      }));

      onMessagesChange((prev) => [...prev, userMsg]);
      setIsThinking(true);
      if (!sessionActiveRef.current) {
        setSessionActive(true);
      }

      const nowMs = Date.now();
      const deltaSec = Math.min(180, Math.max(8, Math.round((nowMs - lastTurnTimestampRef.current) / 1000)));
      lastTurnTimestampRef.current = nowMs;

      try {
        const reply = await sendSpeakingTurn(
          {
            transcript: cleaned,
            history: historySnapshot,
            nativeLang: nativeLang.name,
            targetLang: targetLang.name,
            level,
            scenarioTitle: activeScenario.id === 'free-talk' ? undefined : activeScenario.title,
            scenarioRole: activeScenario.id === 'free-talk' ? undefined : activeScenario.aiRole,
            scenarioGoal: activeScenario.id === 'free-talk' ? undefined : activeScenario.learnerGoal,
            recurringMistakes: recurringMistakeCategories,
          },
          controller.signal
        );

        setIsThinking(false);
        inFlightTextRef.current = null;

        const nextExpr: TutorExpression =
          reply.hasCorrection && reply.correction
            ? 'explaining'
            : reply.tutorExpression || 'friendly';
        const normalizedState = reply.tutorState
          ? normalizeRobotTutorState(reply.tutorState)
          : null;
        setLastReplyExplaining(Boolean(reply.hasCorrection && reply.correction));

        if (reply.hasCorrection || normalizedState === 'INCORRECT') {
          triggerTemporaryTutorState('INCORRECT', 2300);
        } else if (reply.isCorrectAnswer === true || normalizedState === 'CORRECT') {
          triggerTemporaryTutorState('CORRECT', 2500);
        } else if (normalizedState === 'HAPPY') {
          triggerTemporaryTutorState('HAPPY', 2200);
        } else if (normalizedState === 'GREETING') {
          triggerTemporaryTutorState('GREETING', 2400);
        }

        const aiMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const aiMsg: SpeakingMessage = {
          id: aiMsgId,
          role: 'assistant',
          text: reply.spokenReply,
          timestamp: new Date().toISOString(),
          transliteration: reply.transliteration,
          nativeTranslation: reply.nativeTranslation,
          hasCorrection: reply.hasCorrection,
          correction: reply.correction,
          tutorExpression: nextExpr,
          tutorState: reply.tutorState,
          isCorrectAnswer: reply.isCorrectAnswer,
          followUpPrompt: reply.followUpPrompt,
          suggestedVocab: reply.suggestedVocab,
        };

        onMessagesChange((prev) => [...prev, aiMsg]);
        onRecordSpeakingTurn(
          deltaSec,
          reply.hasCorrection && reply.correction
            ? {
                category: reply.correction.mistakeCategory,
                original: reply.correction.original,
                corrected: reply.correction.corrected,
              }
            : undefined
        );

        if (settings.autoPlayAudio && reply.spokenReply) {
          setActiveSpokenText(reply.spokenReply);
          const speakOutcome = await tts.speak({
            text: reply.spokenReply,
            bcp47: targetLang.bcp47,
            targetLangName: targetLang.name,
            engine: settings.ttsEngine,
            voice: settings.voiceName,
            pace: settings.pace,
            allowBrowserFallback: true,
            onEnd: () => {
              if (
                settings.handsFreeAutoResume &&
                sessionActiveRef.current &&
                !isPausedRef.current &&
                meta.sttEngine === 'webspeech'
              ) {
                window.setTimeout(() => {
                  resumeListeningRef.current();
                }, 260);
              }
            },
          });

          if (speakOutcome.warning) {
            setTtsNotice(speakOutcome.warning);
          }

          if (speakOutcome.engineUsed) {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === aiMsgId
                  ? {
                      ...m,
                      ttsEngineUsed: speakOutcome.engineUsed,
                      audioLatencyMs: speakOutcome.firstAudioMs,
                    }
                  : m
              )
            );
          }
        } else if (
          settings.handsFreeAutoResume &&
          sessionActiveRef.current &&
          !isPausedRef.current &&
          meta.sttEngine === 'webspeech'
        ) {
          resumeListeningRef.current();
        }
      } catch (err) {
        inFlightTextRef.current = null;
        if (controller.signal.aborted) return;
        setIsThinking(false);
        setLastFailedTurn({ text: cleaned, sttEngine: meta.sttEngine });
        const msg = err instanceof Error ? err.message : 'Unable to reach AI speaking tutor.';
        setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
        setApiError(msg);
      }
    },
    [
      activeScenario,
      level,
      nativeLang.name,
      onMessagesChange,
      onRecordSpeakingTurn,
      recurringMistakeCategories,
      resolvedSttMode,
      settings.autoPlayAudio,
      settings.handsFreeAutoResume,
      settings.pace,
      settings.ttsEngine,
      settings.voiceName,
      targetLang.bcp47,
      targetLang.name,
      tts,
    ]
  );

  const stt = useWebSpeechStt({
    lang: targetLang.bcp47,
    silenceAutoSendMs: settings.silenceAutoSendMs,
    autoCommitOnSilence: true,
    onFinalUtterance: (text, confidence) => {
      void handleUserUtterance(text, { sttEngine: 'webspeech', confidence });
    },
    onSpeechDetectedChange: setSttSpeechFlag,
  });

  const sttStopRef = useRef(stt.stop);
  sttStopRef.current = stt.stop;

  resumeListeningRef.current = () => {
    if (resolvedSttMode === 'webspeech' && !isPausedRef.current && sessionActiveRef.current) {
      stt.start();
    }
  };

  // Real-time Web Audio Voice Activity Monitor (reads either live mic stream or Gemini TTS playback stream)
  const micMonitorActive =
    (stt.isListening || clipRecorder.isRecording) && !isPaused && !tts.isSpeaking;

  const vad = useVoiceActivityMonitor({
    micStream: mic.activeStream,
    micActive: micMonitorActive,
    playbackAnalyser: tts.playbackAnalyser,
    playbackActive: tts.isSpeaking,
    spokenTextFallback: activeSpokenText,
    vadThreshold: settings.vadThreshold,
    silenceHoldMs: settings.silenceAutoSendMs,
    barCount: 48,
  });

  // Cleanly stop active voice playback/recognition when the learner changes target language
  const prevTargetCodeRef = useRef(targetLang.code);
  useEffect(() => {
    if (prevTargetCodeRef.current === targetLang.code) return;
    prevTargetCodeRef.current = targetLang.code;
    tts.stop();
    sttStopRef.current();
    setReplayingMsgId(null);
    setIsPaused(false);
    setOverrideTutorState(null);
    setLastReplyExplaining(false);
    if (messagesRef.current.length === 0) {
      setSessionActive(false);
    }
  }, [targetLang.code, tts]);

  // Auto-scroll internal conversation feed on new turn without hijacking window scroll on mount
  useEffect(() => {
    if (messages.length === 0 && !isThinking) return;
    const feed = transcriptEndRef.current?.parentElement;
    if (feed && feed.scrollHeight > feed.clientHeight) {
      feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    }
  }, [messages.length, isThinking]);

  // Cleanup active fetches & animation timers on unmount
  useEffect(() => {
    return () => {
      turnAbortRef.current?.abort();
      if (overrideTimerRef.current !== null) {
        window.clearTimeout(overrideTimerRef.current);
      }
    };
  }, []);

  // Derive the single unified Voice Activity Stage phase
  const phase: SpeakingRoomPhase = useMemo(() => {
    if (mic.isRequesting) return 'requesting_mic';
    if (clipRecorder.isTranscribing) return 'transcribing';
    if (isThinking) return 'thinking';
    if (tts.isBuffering) return 'buffering_tts';
    if (tts.isSpeaking) return 'speaking';
    if (clipRecorder.isRecording) return 'recording_clip';
    if (isPaused && sessionActive) return 'paused';
    if (stt.isListening) {
      if (vad.isVoiceActive || sttSpeechFlag || stt.interimTranscript.length > 0) {
        return 'voice_detected';
      }
      return 'listening';
    }
    if (mic.error || stt.error || clipRecorder.error || apiError) return 'error';
    return 'idle';
  }, [
    apiError,
    clipRecorder.error,
    clipRecorder.isRecording,
    clipRecorder.isTranscribing,
    isPaused,
    isThinking,
    mic.error,
    mic.isRequesting,
    sessionActive,
    stt.error,
    stt.interimTranscript.length,
    stt.isListening,
    sttSpeechFlag,
    tts.isBuffering,
    tts.isSpeaking,
    vad.isVoiceActive,
  ]);

  const activeRobotState: RobotTutorState = useMemo(() => {
    if (overrideTutorState) return overrideTutorState;
    if (phase === 'listening' || phase === 'voice_detected' || phase === 'recording_clip') {
      return 'LISTENING';
    }
    if (phase === 'thinking' || phase === 'transcribing' || phase === 'buffering_tts') {
      return 'THINKING';
    }
    if (phase === 'speaking') {
      return lastReplyExplaining ? 'EXPLAINING' : 'SPEAKING';
    }
    return 'IDLE';
  }, [lastReplyExplaining, overrideTutorState, phase]);

  const handleStartOrToggleSpeaking = useCallback(async () => {
    tts.unlock();
    setApiError(null);
    setErrorCode(null);
    mic.clearError();
    stt.clearError();
    clipRecorder.clearError();

    // Interrupt AI TTS if currently speaking (barge-in)
    if (tts.isSpeaking || tts.isBuffering) {
      tts.stop();
      if (resolvedSttMode === 'webspeech' && mic.activeStream) {
        setIsPaused(false);
        stt.start();
      }
      return;
    }

    // Stop active clip recording and transcribe via active AI provider
    if (clipRecorder.isRecording) {
      const text = await clipRecorder.stopAndTranscribe(targetLang.name);
      if (text) {
        await handleUserUtterance(text, { sttEngine: 'gemini-transcribe' });
      }
      return;
    }

    // Stop active Web Speech listening (and flush pending words if any)
    if (stt.isListening) {
      const flushed = stt.commitCurrent();
      stt.stop();
      if (!flushed) {
        setIsPaused(true);
      }
      return;
    }

    // Otherwise open microphone with permission handler and start active STT mode
    const stream = await mic.requestMicrophone(settings.selectedMicDeviceId || undefined);
    if (!stream) return;

    setSessionActive(true);
    setIsPaused(false);
    lastTurnTimestampRef.current = Date.now();

    if (resolvedSttMode === 'webspeech') {
      const started = stt.start();
      if (!started) {
        // Fallback immediately to clip recording if Web Speech start fails
        clipRecorder.startRecording(stream);
      }
    } else {
      clipRecorder.startRecording(stream);
    }
  }, [
    clipRecorder,
    handleUserUtterance,
    mic,
    resolvedSttMode,
    settings.selectedMicDeviceId,
    stt,
    targetLang.name,
    tts,
  ]);

  const handlePauseResume = useCallback(async () => {
    if (!sessionActive) return;
    if (!isPaused) {
      setIsPaused(true);
      stt.stop();
      if (clipRecorder.isRecording) clipRecorder.cancelRecording();
      tts.stop();
    } else {
      setIsPaused(false);
      if (resolvedSttMode === 'webspeech') {
        const stream = mic.activeStream || (await mic.requestMicrophone(settings.selectedMicDeviceId || undefined));
        if (stream) stt.start();
      }
    }
  }, [clipRecorder, isPaused, mic, resolvedSttMode, sessionActive, settings.selectedMicDeviceId, stt, tts]);

  const handleEndConversation = useCallback(() => {
    turnAbortRef.current?.abort();
    stt.abort();
    clipRecorder.cancelRecording();
    tts.stop();
    mic.releaseMicrophone();
    setIsThinking(false);
    setIsPaused(false);
    setSessionActive(false);
    triggerTemporaryTutorState('GOODBYE', 2200);
    if (messagesRef.current.length > 0) {
      onEndSession(sessionSecondsRef.current);
    }
    sessionSecondsRef.current = 0;
    setClockResetSignal((c) => c + 1);
  }, [clipRecorder, mic, onEndSession, stt, triggerTemporaryTutorState, tts]);

  const handleRequestOpeningGreeting = useCallback(async () => {
    setApiError(null);
    setTtsNotice(null);
    setIsThinking(true);
    setSessionActive(true);
    setIsPaused(false);
    lastTurnTimestampRef.current = Date.now();

    try {
      const reply = await sendSpeakingTurn({
        transcript: '',
        history: [],
        nativeLang: nativeLang.name,
        targetLang: targetLang.name,
        level,
        scenarioTitle: activeScenario.id === 'free-talk' ? undefined : activeScenario.title,
        scenarioRole: activeScenario.id === 'free-talk' ? undefined : activeScenario.aiRole,
        scenarioGoal: activeScenario.id === 'free-talk' ? undefined : activeScenario.learnerGoal,
        isOpening: true,
      });
      setIsThinking(false);
      const openExpr: TutorExpression = reply.tutorExpression || 'encouraging';
      setLastReplyExplaining(false);
      triggerTemporaryTutorState('GREETING', 2600);
      const aiMsgId = `a-open-${Date.now()}`;
      onMessagesChange((prev) => [
        ...prev,
        {
          id: aiMsgId,
          role: 'assistant',
          text: reply.spokenReply,
          timestamp: new Date().toISOString(),
          transliteration: reply.transliteration,
          nativeTranslation: reply.nativeTranslation,
          tutorExpression: openExpr,
          tutorState: 'greeting',
          hasCorrection: false,
          followUpPrompt: reply.followUpPrompt,
          suggestedVocab: reply.suggestedVocab,
        },
      ]);

      if (settings.autoPlayAudio && reply.spokenReply) {
        setActiveSpokenText(reply.spokenReply);
        const res = await tts.speak({
          text: reply.spokenReply,
          bcp47: targetLang.bcp47,
          targetLangName: targetLang.name,
          engine: settings.ttsEngine,
          voice: settings.voiceName,
          pace: settings.pace,
          allowBrowserFallback: true,
        });
        if (res.warning) setTtsNotice(res.warning);
        if (res.engineUsed) {
          onMessagesChange((prev) =>
            prev.map((m) =>
              m.id === aiMsgId
                ? { ...m, ttsEngineUsed: res.engineUsed, audioLatencyMs: res.firstAudioMs }
                : m
            )
          );
        }
      }
    } catch (err) {
      setIsThinking(false);
      setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
      setApiError(err instanceof Error ? err.message : 'Failed to start AI greeting.');
    }
  }, [
    activeScenario,
    level,
    nativeLang.name,
    onMessagesChange,
    settings.autoPlayAudio,
    settings.pace,
    settings.ttsEngine,
    settings.voiceName,
    targetLang.bcp47,
    targetLang.name,
    triggerTemporaryTutorState,
    tts,
  ]);

  const handleReplayMessage = useCallback(
    async (msg: SpeakingMessage, paceOverride?: SpeakingPace) => {
      if (replayingMsgId === msg.id && tts.isSpeaking) {
        tts.stop();
        setReplayingMsgId(null);
        return;
      }
      setReplayingMsgId(msg.id);
      setTtsNotice(null);
      setActiveSpokenText(msg.text);
      setLastReplyExplaining(Boolean(msg.hasCorrection));
      tts.unlock();
      const res = await tts.speak({
        text: msg.text,
        bcp47: targetLang.bcp47,
        targetLangName: targetLang.name,
        engine: settings.ttsEngine,
        voice: settings.voiceName,
        pace: paceOverride ?? settings.pace,
        allowBrowserFallback: true,
        onEnd: () => setReplayingMsgId(null),
      });
      if (res.warning) setTtsNotice(res.warning);
    },
    [replayingMsgId, settings.pace, settings.ttsEngine, settings.voiceName, targetLang.bcp47, targetLang.name, tts]
  );

  const handlePrimaryAction = useCallback(() => {
    void handleStartOrToggleSpeaking();
  }, [handleStartOrToggleSpeaking]);

  const handleCommitUtterance = useCallback(() => {
    stt.commitCurrent();
  }, [stt]);

  const handleListenCorrection = useCallback(
    (text: string) => {
      tts.unlock();
      setActiveSpokenText(text);
      setLastReplyExplaining(true);
      void tts.speak({
        text,
        bcp47: targetLang.bcp47,
        targetLangName: targetLang.name,
        engine: settings.ttsEngine,
        voice: settings.voiceName,
        pace: 'slow',
        allowBrowserFallback: true,
      });
    },
    [settings.ttsEngine, settings.voiceName, targetLang.bcp47, targetLang.name, tts]
  );

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = typedInput.trim();
    if (!val || isThinking) return;
    tts.unlock();
    setTypedInput('');
    void handleUserUtterance(val, { sttEngine: 'text' });
  };

  const handleSaveWordClick = useCallback(
    (vocab: VocabSuggestion) => {
      onSaveVocab(vocab);
      setRecentlySaved((prev) => {
        const next = new Set(prev);
        next.add(vocab.word.toLowerCase());
        return next;
      });
    },
    [onSaveVocab]
  );

  const activeEngineLabel = `${
    resolvedSttMode === 'webspeech' ? 'Web Speech STT' : 'Cloud STT'
  } / ${
    settings.ttsEngine === 'gemini-stream'
      ? 'PCM Stream'
      : settings.ttsEngine === 'gemini-wav'
        ? 'Studio WAV'
        : 'Browser TTS'
  }`;

  const combinedError = mic.error || stt.error || clipRecorder.error || apiError;

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* Studio Context Bar: Language pair + Level + Active Scenario */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenNativePicker}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0 transition-colors hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-600"
          >
            <span className="text-slate-500 dark:text-slate-400">Native:</span>
            <span className="font-semibold">{nativeLang.name}</span>
          </button>

          <button
            type="button"
            onClick={onSwapLanguages}
            aria-label="Swap native and target languages"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenTargetPicker}
            className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-950 whitespace-nowrap shrink-0 transition-colors hover:border-blue-300 hover:bg-blue-100/70 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-100 dark:hover:border-blue-700"
          >
            <span className="text-blue-700 dark:text-blue-300">Learning:</span>
            <span className="font-semibold">{targetLang.name}</span>
            <span dir={targetLang.dir} className="hidden text-blue-700/80 sm:inline dark:text-blue-300/80">
              {targetLang.nativeName}
            </span>
          </button>

          <select
            aria-label="Proficiency level"
            value={level}
            onChange={(e) => onChangeLevel(e.target.value as ProficiencyLevel)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
          {activeScenario.id !== 'free-talk' ? (
            <div className="flex items-center gap-1.5">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Roleplay: {activeScenario.title}
              </span>
              <button
                type="button"
                onClick={onClearScenario}
                aria-label="Exit scenario roleplay"
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <span className="hidden xl:inline whitespace-nowrap">
              {getSupportTierLabel(targetLang.supportTier)}
              {targetLang.dir === 'rtl' ? ' · RTL' : ''}
            </span>
          )}

          {/* Connection status */}
          {(() => {
            const isAiReady = Boolean(
              serverHealth &&
                serverHealth.ok &&
                serverHealth.anyProviderConfigured
            );
            return (
              <span
                className={`hidden items-center gap-1 text-[11px] font-medium whitespace-nowrap md:inline-flex ${
                  serverHealth === null
                    ? 'text-slate-400 dark:text-slate-500'
                    : isAiReady
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {serverHealth && !isAiReady ? (
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Wifi className="h-3 w-3" aria-hidden="true" />
                )}
                <span>
                  {serverHealth === null ? 'Checking' : isAiReady ? 'Ready' : 'Setup needed'}
                </span>
              </span>
            );
          })()}

          {/* Stage View Mode Switcher: LingoBot vs Voice Orb */}
          <div
            role="group"
            aria-label="Tutor visual mode"
            className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-900"
          >
            <button
              type="button"
              onClick={() => onUpdateSettings({ stageMode: 'robot' })}
              aria-pressed={(settings.stageMode ?? 'robot') !== 'orb'}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                (settings.stageMode ?? 'robot') !== 'orb'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              LingoBot
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ stageMode: 'orb' })}
              aria-pressed={settings.stageMode === 'orb'}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                settings.stageMode === 'orb'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Voice Orb
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPipelinePanel((v) => !v)}
            aria-expanded={showPipelinePanel}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              showPipelinePanel
                ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Audio setup</span>
            {showPipelinePanel ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Audio & Voice Pipeline Configuration Drawer */}
      {showPipelinePanel && (
        <section
          aria-label="Audio and voice pipeline configuration"
          className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800 dark:bg-[#111827]"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="vad-threshold-slider"
              className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <span>VAD sensitivity gate</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {settings.vadThreshold.toFixed(3)} RMS
              </span>
            </label>
            <input
              id="vad-threshold-slider"
              type="range"
              min={0.01}
              max={0.12}
              step={0.002}
              value={settings.vadThreshold}
              onChange={(e) => onUpdateSettings({ vadThreshold: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Lower detects quiet voices; raise in noisy rooms.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="silence-delay-slider"
              className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <span>Silence auto-send</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {(settings.silenceAutoSendMs / 1000).toFixed(1)}s
              </span>
            </label>
            <input
              id="silence-delay-slider"
              type="range"
              min={900}
              max={3500}
              step={100}
              value={settings.silenceAutoSendMs}
              onChange={(e) => onUpdateSettings({ silenceAutoSendMs: parseInt(e.target.value, 10) })}
              className="studio-slider w-full"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pause duration before sending your spoken turn.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="stt-engine-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Speech-to-Text engine
            </label>
            <select
              id="stt-engine-select"
              value={settings.sttEngine}
              onChange={(e) => onUpdateSettings({ sttEngine: e.target.value as SttEngineMode })}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="auto">Auto (Web Speech / Cloud STT)</option>
              <option value="webspeech" disabled={!webSpeechAvailable}>
                Web Speech API (real-time){!webSpeechAvailable ? ' — unavailable' : ''}
              </option>
              <option value="gemini-record">Cloud Record &amp; Transcribe</option>
            </select>
            <label
              htmlFor="mic-device-select"
              className="mt-2 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Microphone input
            </label>
            <select
              id="mic-device-select"
              value={settings.selectedMicDeviceId}
              onChange={(e) => onUpdateSettings({ selectedMicDeviceId: e.target.value })}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="default">System default microphone</option>
              {mic.devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="tts-engine-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Text-to-Speech engine
            </label>
            <select
              id="tts-engine-select"
              value={settings.ttsEngine}
              onChange={(e) => onUpdateSettings({ ttsEngine: e.target.value as TtsEngineMode })}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="gemini-stream">Neural TTS (Streaming PCM)</option>
              <option value="gemini-wav">Neural TTS (Full WAV)</option>
              <option value="browser">Browser SpeechSynthesis (Local)</option>
            </select>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="tutor-voice-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  Tutor voice
                </label>
                <select
                  id="tutor-voice-select"
                  value={settings.voiceName}
                  onChange={(e) =>
                    onUpdateSettings({ voiceName: e.target.value as GeminiVoiceName })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.id} ({v.tone})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="tutor-pace-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  Pace
                </label>
                <select
                  id="tutor-pace-select"
                  value={settings.pace}
                  onChange={(e) => onUpdateSettings({ pace: e.target.value as SpeakingPace })}
                  className="mt-0.5 w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="slow">Slow</option>
                  <option value="normal">Normal</option>
                  <option value="brisk">Brisk</option>
                </select>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Actionable Auth / API Key Setup Alert if signed out or no personal provider key is configured */}
      {(!isSignedIn || (serverHealth && !serverHealth.anyProviderConfigured)) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <p>
              {!isSignedIn ? (
                <>
                  <strong className="font-semibold">Sign in to start live AI tutoring.</strong>{' '}
                  Create or log in to your account and add your own API key so LingoBot can reply
                  with voice and personalized feedback.
                </>
              ) : (
                <>
                  <strong className="font-semibold">Add your own API key to enable AI replies.</strong>{' '}
                  Open AI Provider &amp; Model Settings to connect Gemini, OpenAI, Anthropic, or
                  another provider with your personal key.
                </>
              )}
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate(!isSignedIn ? 'profile' : 'ai-providers')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
            >
              {!isSignedIn ? (
                <>
                  <User className="h-3.5 w-3.5" />
                  <span>Sign in</span>
                </>
              ) : (
                <>
                  <Cpu className="h-3.5 w-3.5" />
                  <span>Add API Key</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Microphone Permission Handler Banner (only shown on actionable state or error) */}
      {(mic.status === 'denied' ||
        mic.status === 'unavailable' ||
        mic.status === 'insecure_context') && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <div>
              <p className="font-semibold">
                {mic.status === 'denied'
                  ? 'Microphone permission blocked'
                  : mic.status === 'insecure_context'
                    ? 'Secure HTTPS connection required for microphone'
                    : 'No microphone hardware detected'}
              </p>
              <p className="mt-0.5 text-amber-900/80 dark:text-amber-200/80">
                {mic.status === 'denied'
                  ? 'Allow Microphone access in your browser site settings, then click Retry. You can also type below and still listen to live tutor voice replies.'
                  : 'Connect a microphone to speak, or type in the composer below to hear live tutor voice responses.'}
              </p>
            </div>
          </div>
          {mic.status === 'denied' && (
            <button
              type="button"
              onClick={() => void mic.requestMicrophone(settings.selectedMicDeviceId || undefined)}
              className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            >
              Retry permission
            </button>
          )}
        </div>
      )}

      {/* Transient Pipeline Error / TTS Fallback Notice */}
      {combinedError && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <span>{combinedError}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onNavigate && (errorCode === 'AUTH_REQUIRED' || errorCode === '401') && (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
              >
                Sign in
              </button>
            )}
            {onNavigate && errorCode === 'API_KEY_MISSING' && (
              <button
                type="button"
                onClick={() => onNavigate('ai-providers')}
                className="rounded-lg bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
              >
                Add API Key
              </button>
            )}
            {lastFailedTurn && !isThinking && (
              <button
                type="button"
                onClick={() => {
                  const retry = lastFailedTurn;
                  setLastFailedTurn(null);
                  setApiError(null);
                  setErrorCode(null);
                  tts.unlock();
                  void handleUserUtterance(retry.text, { sttEngine: retry.sttEngine });
                }}
                className="rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setApiError(null);
                setErrorCode(null);
                setLastFailedTurn(null);
                mic.clearError();
                stt.clearError();
                clipRecorder.clearError();
              }}
              aria-label="Dismiss error message"
              className="rounded p-0.5 text-red-700 hover:bg-red-100 dark:text-red-300 dark:hover:bg-red-900/50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {ttsNotice && !combinedError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <span>{ttsNotice}</span>
          <button
            type="button"
            onClick={() => setTtsNotice(null)}
            aria-label="Dismiss audio notice"
            className="rounded p-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Two-Zone Acoustic Studio Split */}
      <div className="grid flex-1 min-h-0 gap-5 lg:grid-cols-12 items-stretch">
        {/* LEFT ZONE: Robot Tutor / Voice Activity Stage + Primary Control Dock (7/12) */}
        <section
          aria-label="Voice activity monitor and speaking controls"
          className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]"
        >
          {(settings.stageMode ?? 'robot') !== 'orb' ? (
            <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
              {/* Quiet Acoustic Metadata Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {targetLang.name}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span dir={targetLang.dir}>{targetLang.nativeName}</span>
                </div>
                <div className="flex items-center gap-2 font-mono tabular-nums">
                  <span>{activeEngineLabel}</span>
                  <span aria-hidden="true">·</span>
                  <SessionClock
                    sessionActive={sessionActive}
                    isPaused={isPaused}
                    resetSignal={clockResetSignal}
                    sessionSecondsRef={sessionSecondsRef}
                  />
                </div>
              </div>

              <RobotTutorStage
                tutorState={activeRobotState}
                visemesRef={vad.visemesRef}
                isAudioSpeaking={tts.isSpeaking}
                micEnergyRef={vad.rmsRef}
                targetLangName={targetLang.name}
                sessionActive={sessionActive}
                onStartSpeaking={handlePrimaryAction}
              />

              <VoiceTelemetryMeter
                variant="robot"
                phase={phase}
                vadThreshold={settings.vadThreshold}
                subscribeTelemetry={vad.subscribeTelemetry}
                getTelemetry={vad.getTelemetry}
              />

              {/* Live Interim / Final Speech Ribbon */}
              <div
                className={`w-full rounded-xl border px-4 py-2.5 text-sm transition-colors ${
                  stt.finalTranscript || stt.interimTranscript
                    ? 'border-emerald-300 bg-emerald-50/70 text-slate-900 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-slate-100'
                    : 'border-slate-200 bg-slate-50/70 text-slate-400 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-500'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div
                    dir={stt.finalTranscript || stt.interimTranscript ? targetLang.dir : 'ltr'}
                    className="min-h-[1.35rem] flex-1 leading-relaxed"
                  >
                    {stt.finalTranscript || stt.interimTranscript ? (
                      <>
                        {stt.finalTranscript && (
                          <span className="font-medium text-slate-900 dark:text-white">
                            {stt.finalTranscript}
                          </span>
                        )}
                        {stt.finalTranscript && stt.interimTranscript && ' '}
                        {stt.interimTranscript && (
                          <span className="italic text-slate-500 dark:text-slate-400">
                            {stt.interimTranscript}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs">
                        {phase === 'listening'
                          ? 'Live speech transcript will appear here as you speak...'
                          : phase === 'recording_clip'
                            ? `Recording clip (${clipRecorder.durationSec}s)...`
                            : 'Your live recognized words appear here during a speaking turn.'}
                      </span>
                    )}
                  </div>
                  {(stt.finalTranscript || stt.interimTranscript) && (
                    <button
                      type="button"
                      onClick={handleCommitUtterance}
                      className="shrink-0 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                    >
                      Send now
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <VoiceActivityStage
              phase={phase}
              isMuted={tts.isMuted}
              isDark={isDark}
              barsRef={vad.barsRef}
              rmsRef={vad.rmsRef}
              subscribeTelemetry={vad.subscribeTelemetry}
              getTelemetry={vad.getTelemetry}
              vadThreshold={settings.vadThreshold}
              sessionActive={sessionActive}
              isPaused={isPaused}
              clockResetSignal={clockResetSignal}
              sessionSecondsRef={sessionSecondsRef}
              targetLangName={targetLang.name}
              targetLangNative={targetLang.nativeName}
              targetDir={targetLang.dir}
              activeEngineLabel={activeEngineLabel}
              interimTranscript={stt.interimTranscript}
              finalTranscript={stt.finalTranscript}
              recordingSeconds={clipRecorder.durationSec}
              onPrimaryAction={handlePrimaryAction}
              onCommitUtterance={handleCommitUtterance}
            />
          )}

          {/* Control Dock */}
          <div className="space-y-4 border-t border-slate-200 bg-slate-50/75 px-5 py-4 sm:px-6 dark:border-slate-800 dark:bg-[#0D1320]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Primary Mic CTA */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleStartOrToggleSpeaking()}
                  disabled={isThinking || clipRecorder.isTranscribing}
                  className={`inline-flex items-center gap-2.5 rounded-xl px-5 py-3 text-sm font-semibold whitespace-nowrap shrink-0 transition-all disabled:opacity-50 ${
                    clipRecorder.isRecording
                      ? 'bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                      : stt.isListening
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                        : tts.isSpeaking || tts.isBuffering
                          ? 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white'
                          : 'bg-blue-700 text-white shadow-xs hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
                  }`}
                >
                  {clipRecorder.isRecording ? (
                    <>
                      <Square className="h-4 w-4 fill-current" />
                      <span>Stop &amp; Transcribe</span>
                    </>
                  ) : stt.isListening ? (
                    <>
                      <Square className="h-4 w-4 fill-current" />
                      <span>Stop Listening</span>
                    </>
                  ) : tts.isSpeaking || tts.isBuffering ? (
                    <>
                      <Hand className="h-4 w-4" />
                      <span>Interrupt AI</span>
                    </>
                  ) : resolvedSttMode === 'gemini-record' ? (
                    <>
                      <Mic className="h-4 w-4" />
                      <span>Record Voice Turn</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" />
                      <span>Start Speaking</span>
                    </>
                  )}
                </button>

                {sessionActive && (
                  <button
                    type="button"
                    onClick={() => void handlePauseResume()}
                    aria-label={isPaused ? 'Resume session' : 'Pause session'}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    <span>{isPaused ? 'Resume' : 'Pause'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={tts.toggleMute}
                  aria-label={tts.isMuted ? 'Unmute tutor audio' : 'Mute tutor audio'}
                  aria-pressed={tts.isMuted}
                  className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    tts.isMuted
                      ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {tts.isMuted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  <span>{tts.isMuted ? 'Muted' : 'Audio on'}</span>
                </button>
              </div>

              {/* Right secondary dock actions */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ handsFreeAutoResume: !settings.handsFreeAutoResume })
                  }
                  aria-pressed={settings.handsFreeAutoResume}
                  className={`inline-flex h-9 items-center rounded-lg border px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    settings.handsFreeAutoResume
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  Hands-free: {settings.handsFreeAutoResume ? 'On' : 'Off'}
                </button>

                {sessionActive && (
                  <button
                    type="button"
                    onClick={handleEndConversation}
                    aria-label="End speaking session"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-700 whitespace-nowrap shrink-0 transition-colors hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>End</span>
                  </button>
                )}
              </div>
            </div>

            {/* Direct Text-to-Tutor Fallback Composer (seamless when no mic or testing) */}
            <form onSubmit={handleTypedSubmit} className="flex items-center gap-2">
              <label htmlFor="speaking-fallback-input" className="sr-only">
                Type a message to send to LingoBot in {targetLang.name}
              </label>
              <input
                id="speaking-fallback-input"
                type="text"
                dir={typedInput ? targetLang.dir : 'ltr'}
                data-target-dir={targetLang.dir}
                value={typedInput}
                onChange={(e) => setTypedInput(e.target.value)}
                placeholder={
                  targetLang.code === nativeLang.code
                    ? `Or type in ${targetLang.name} and hear LingoBot reply...`
                    : `Or type in ${targetLang.name} or ${nativeLang.name} and hear LingoBot reply...`
                }
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={!typedInput.trim() || isThinking}
                aria-label="Send typed message to speaking tutor"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </form>

            {/* Mic permission status metadata line */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                Mic status:{' '}
                <strong className="font-medium text-slate-700 dark:text-slate-300">
                  {mic.status === 'granted'
                    ? 'Ready'
                    : mic.status === 'prompt'
                      ? 'Will prompt on start'
                      : mic.status === 'denied'
                        ? 'Blocked in browser'
                        : mic.status === 'checking'
                          ? 'Checking...'
                          : 'Unavailable'}
                </strong>
                {' · '}
                STT:{' '}
                <strong className="font-medium text-slate-700 dark:text-slate-300">
                  {resolvedSttMode === 'webspeech' ? 'Web Speech API (live)' : 'Cloud Transcribe'}
                </strong>
              </span>
              {mic.status === 'prompt' && (
                <button
                  type="button"
                  onClick={() => void mic.requestMicrophone(settings.selectedMicDeviceId || undefined)}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  Allow microphone now
                </button>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT ZONE: Live Conversation & Gentle Coaching Feed (5/12) */}
        <section
          aria-label="Live conversation transcript and tutor corrections"
          className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-5 lg:max-h-[calc(100vh-164px)] dark:border-slate-800 dark:bg-[#111827]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Conversation &amp; Coaching
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {messages.length === 0
                  ? `${activeScenario.title}`
                  : `${messages.length} ${messages.length === 1 ? 'turn' : 'turns'} · ${level}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateSettings({ showTranslations: !settings.showTranslations })}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {settings.showTranslations ? 'Hide' : 'Show'} translations
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleEndConversation}
                  aria-label="Clear and save current session"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>New</span>
                </button>
              )}
            </div>
          </div>

          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col justify-between gap-6 py-4">
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {activeScenario.id === 'free-talk'
                      ? `Speak with LingoBot in ${targetLang.name}`
                      : activeScenario.title}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {activeScenario.id === 'free-talk'
                      ? `LingoBot listens for natural meaning first, replies aloud with streaming neural voice audio, celebrates great answers, and gently guides you in ${nativeLang.name} when helpful.`
                      : `${activeScenario.summary} Goal: ${activeScenario.learnerGoal}`}
                  </p>
                  {targetLang.sampleGreeting && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Sample {targetLang.name} greeting
                      </p>
                      <p
                        dir={targetLang.dir}
                        className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-100"
                      >
                        {targetLang.sampleGreeting}
                      </p>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRequestOpeningGreeting()}
                    disabled={isThinking}
                    className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200 dark:hover:bg-blue-900/50"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Have LingoBot greet me first</span>
                  </button>
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Or try a quick starter prompt
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeScenario.starterHints.map((hint) => (
                      <button
                        key={hint}
                        type="button"
                        onClick={() => {
                          tts.unlock();
                          void handleUserUtterance(hint, { sttEngine: 'text' });
                        }}
                        disabled={isThinking}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/40"
                      >
                        {hint}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <SpeakingMessageItem
                  key={msg.id}
                  msg={msg}
                  targetDir={targetLang.dir}
                  nativeDir={nativeLang.dir}
                  showTransliterations={settings.showTransliterations}
                  showTranslations={settings.showTranslations}
                  isReplaying={replayingMsgId === msg.id && tts.isSpeaking}
                  savedWordsSet={savedWordsSet}
                  recentlySaved={recentlySaved}
                  onReplay={handleReplayMessage}
                  onListenCorrection={handleListenCorrection}
                  onPracticePronunciation={onPracticePronunciation}
                  onSaveVocab={handleSaveWordClick}
                />
              ))
            )}

            {isThinking && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                LingoBot is preparing a reply in {targetLang.name}...
              </div>
            )}
            <div ref={transcriptEndRef} />
          </div>
        </section>
      </div>
    </div>
  );
}

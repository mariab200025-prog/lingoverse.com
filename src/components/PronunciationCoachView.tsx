import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Mic,
  RefreshCw,
  Square,
  Volume2,
} from 'lucide-react';
import {
  ApiClientError,
  analyzePronunciation,
  fetchPronunciationPhrases,
  type GeneratedPhrase,
  type PronunciationCoachingResult,
} from '../services/apiClient';
import { alignPronunciationWords } from '../utils/pronunciationDiff';
import { useMicrophonePermission } from '../hooks/useMicrophonePermission';
import { useWebSpeechStt } from '../hooks/useWebSpeechStt';
import { useGeminiAudioRecorder } from '../hooks/useGeminiAudioRecorder';
import { useAudioPlaybackTts } from '../hooks/useAudioPlaybackTts';
import type { LanguageConfig, NavView, ProficiencyLevel, VoiceSettings } from '../types';

interface PronunciationCoachViewProps {
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  settings: VoiceSettings;
  initialCustomSentence?: string | null;
  onClearInitialSentence: () => void;
  onRecordAttempt: () => void;
  onNavigate?: (view: NavView) => void;
}

export function PronunciationCoachView({
  nativeLang,
  targetLang,
  level,
  settings,
  initialCustomSentence,
  onClearInitialSentence,
  onRecordAttempt,
  onNavigate,
}: PronunciationCoachViewProps) {
  const [phrases, setPhrases] = useState<GeneratedPhrase[]>([]);
  const [expectedText, setExpectedText] = useState(
    targetLang.sampleGreeting || 'I want to learn to speak clearly and confidently.'
  );
  const [phoneticHint, setPhoneticHint] = useState('');
  const [translationHint, setTranslationHint] = useState('');
  const [spokenText, setSpokenText] = useState('');
  const [sttConfidence, setSttConfidence] = useState<number | null>(null);
  const [loadingPhrases, setLoadingPhrases] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [coaching, setCoaching] = useState<PronunciationCoachingResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [topicInput, setTopicInput] = useState('');

  const mic = useMicrophonePermission();
  const tts = useAudioPlaybackTts();
  const recorder = useGeminiAudioRecorder();

  const stt = useWebSpeechStt({
    lang: targetLang.bcp47,
    silenceAutoSendMs: 1800,
    autoCommitOnSilence: true,
    onFinalUtterance: (text, conf) => {
      setSpokenText(text);
      setSttConfidence(conf);
      stt.stop();
      void runCoaching(expectedText, text);
    },
  });

  useEffect(() => {
    if (initialCustomSentence) {
      setExpectedText(initialCustomSentence);
      setPhoneticHint('');
      setTranslationHint('');
      setSpokenText('');
      setCoaching(null);
      setSttConfidence(null);
      onClearInitialSentence();
    }
  }, [initialCustomSentence, onClearInitialSentence]);

  const diff = useMemo(() => {
    if (!expectedText.trim() || !spokenText.trim()) return null;
    return alignPronunciationWords(expectedText, spokenText);
  }, [expectedText, spokenText]);

  const handleGeneratePhrases = async () => {
    setLoadingPhrases(true);
    setError(null);
    setErrorCode(null);
    try {
      const res = await fetchPronunciationPhrases({
        targetLang: targetLang.name,
        nativeLang: nativeLang.name,
        level,
        topic: topicInput.trim() || undefined,
      });
      const list = Array.isArray(res.phrases) ? res.phrases : [];
      setPhrases(list);
      if (list.length > 0) {
        setExpectedText(list[0].text);
        setPhoneticHint(list[0].phonetic);
        setTranslationHint(list[0].translation);
        setSpokenText('');
        setCoaching(null);
        setSttConfidence(null);
      }
    } catch (err) {
      setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
      setError(err instanceof Error ? err.message : 'Could not generate practice phrases.');
    } finally {
      setLoadingPhrases(false);
    }
  };

  const runCoaching = async (exp: string, spk: string) => {
    if (!exp.trim() || !spk.trim()) return;
    const computed = alignPronunciationWords(exp, spk);
    setAnalyzing(true);
    setError(null);
    setErrorCode(null);
    onRecordAttempt();
    try {
      const res = await analyzePronunciation({
        expected: exp,
        spoken: spk,
        targetLang: targetLang.name,
        nativeLang: nativeLang.name,
        level,
        missingWords: computed.missingWords,
        substitutedPairs: computed.substitutedPairs,
      });
      setCoaching(res);
    } catch (err) {
      setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
      setError(err instanceof Error ? err.message : 'Pronunciation coaching analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleToggleMic = async () => {
    setError(null);
    if (stt.isListening) {
      const text = stt.commitCurrent();
      stt.stop();
      if (text) {
        setSpokenText(text);
        void runCoaching(expectedText, text);
      }
      return;
    }
    if (recorder.isRecording) {
      const text = await recorder.stopAndTranscribe(targetLang.name);
      if (text) {
        setSpokenText(text);
        setSttConfidence(null);
        void runCoaching(expectedText, text);
      }
      return;
    }

    const stream = await mic.requestMicrophone(settings.selectedMicDeviceId || undefined);
    if (!stream) return;

    setSpokenText('');
    setCoaching(null);
    setSttConfidence(null);

    const preferWebSpeech =
      stt.isSupported &&
      settings.sttEngine !== 'gemini-record' &&
      targetLang.supportTier === 'full';

    if (preferWebSpeech) {
      const ok = stt.start();
      if (!ok) recorder.startRecording(stream);
    } else {
      recorder.startRecording(stream);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-5 dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Pronunciation Coach
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Exact word-level recognition alignment for {targetLang.name} ({level}). We never invent
            fake percentage accuracy scores.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            placeholder="Optional topic (e.g. café, travel)..."
            aria-label="Optional pronunciation topic"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => void handleGeneratePhrases()}
            disabled={loadingPhrases}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {loadingPhrases ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Generate {targetLang.name} phrases</span>
          </button>
        </div>
      </div>

      {(error || mic.error || stt.error || recorder.error) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error || mic.error || stt.error || recorder.error}</span>
          </div>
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
        </div>
      )}

      {/* Optional AI-generated phrase picker */}
      {phrases.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {phrases.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setExpectedText(p.text);
                setPhoneticHint(p.phonetic);
                setTranslationHint(p.translation);
                setSpokenText('');
                setCoaching(null);
                setSttConfidence(null);
              }}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                expectedText === p.text
                  ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-[#111827]'
              }`}
            >
              <p dir={targetLang.dir} className="text-sm font-medium text-slate-900 dark:text-white">
                {p.text}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Focus: {p.focusSound}
              </p>
            </button>
          ))}
        </div>
      )}

      {/* Target Sentence & Capture Stage */}
      <div className="grid gap-5 lg:grid-cols-12">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between">
            <label
              htmlFor="expected-phrase-input"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Expected sentence ({targetLang.name})
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void tts.speak({
                    text: expectedText,
                    bcp47: targetLang.bcp47,
                    targetLangName: targetLang.name,
                    engine: settings.ttsEngine,
                    voice: settings.voiceName,
                    pace: 'normal',
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Normal</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void tts.speak({
                    text: expectedText,
                    bcp47: targetLang.bcp47,
                    targetLangName: targetLang.name,
                    engine: settings.ttsEngine,
                    voice: settings.voiceName,
                    pace: 'slow',
                  })
                }
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Slow 0.75×
              </button>
            </div>
          </div>

          <textarea
            id="expected-phrase-input"
            dir={targetLang.dir}
            rows={3}
            value={expectedText}
            onChange={(e) => {
              setExpectedText(e.target.value);
              setCoaching(null);
            }}
            className="w-full rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-3 text-base font-medium text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />

          {phoneticHint && (
            <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
              Guide: {phoneticHint}
            </p>
          )}
          {translationHint && (
            <p dir={nativeLang.dir} className="text-xs text-slate-600 dark:text-slate-300">
              Meaning: {translationHint}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void handleToggleMic()}
              disabled={recorder.isTranscribing}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                stt.isListening || recorder.isRecording
                  ? 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600'
                  : 'bg-blue-700 hover:bg-blue-800 dark:bg-blue-600'
              }`}
            >
              {stt.isListening || recorder.isRecording ? (
                <>
                  <Square className="h-4 w-4 fill-current" />
                  <span>Stop &amp; Compare</span>
                </>
              ) : recorder.isTranscribing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Transcribing...</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  <span>Speak Sentence</span>
                </>
              )}
            </button>

            <span className="text-xs text-slate-500 dark:text-slate-400">
              {stt.isListening
                ? 'Listening live...'
                : recorder.isRecording
                  ? `Recording (${recorder.durationSec}s)...`
                  : 'Or enter recognized text below to test word diff'}
            </span>
          </div>

          <div className="space-y-1.5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <label
              htmlFor="recognized-phrase-input"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Recognized sentence (auto-filled by mic, or editable)
            </label>
            <div className="flex gap-2">
              <input
                id="recognized-phrase-input"
                type="text"
                dir={targetLang.dir}
                value={stt.isListening ? `${stt.finalTranscript} ${stt.interimTranscript}`.trim() : spokenText}
                onChange={(e) => {
                  setSpokenText(e.target.value);
                  setSttConfidence(null);
                }}
                placeholder="e.g. I want learn English"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={!expectedText.trim() || !spokenText.trim() || analyzing}
                onClick={() => void runCoaching(expectedText, spokenText)}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                Analyze
              </button>
            </div>
          </div>
        </section>

        {/* Word-Level Alignment + AI Coaching */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Word-level recognition comparison
          </h2>

          {!diff ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Speak the target sentence (or enter a test attempt) to see exact matched, missing,
              substituted, and extra words plus AI articulation guidance.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Token comparison stream (explicit color + underline/strikethrough/text cue — never hue-only!) */}
              <div
                dir={targetLang.dir}
                className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-base dark:border-slate-800 dark:bg-slate-900"
              >
                {diff.tokens.map((tok, i) => {
                  if (tok.status === 'match') {
                    return (
                      <span
                        key={i}
                        className="font-medium text-emerald-800 dark:text-emerald-300"
                      >
                        {tok.expected}
                      </span>
                    );
                  }
                  if (tok.status === 'missing') {
                    return (
                      <span
                        key={i}
                        title="Missing word"
                        className="rounded border border-dashed border-red-400 bg-red-50 px-1.5 py-0.5 text-red-800 dark:border-red-700 dark:bg-red-950/40 dark:text-red-300"
                      >
                        [{tok.expected} · missing]
                      </span>
                    );
                  }
                  if (tok.status === 'substituted') {
                    return (
                      <span
                        key={i}
                        title={`Expected "${tok.expected}", heard "${tok.spoken}"`}
                        className="rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                      >
                        <span className="line-through opacity-75">{tok.spoken}</span> →{' '}
                        <strong className="font-semibold">{tok.expected}</strong>
                      </span>
                    );
                  }
                  return (
                    <span
                      key={i}
                      title="Extra word detected"
                      className="rounded border border-slate-300 bg-slate-200/70 px-1.5 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      +{tok.spoken}
                    </span>
                  );
                })}
              </div>

              {/* Factual Token Tally (No fake pronunciation percentage!) */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                <span>
                  Matched: <strong>{diff.matchedCount}/{diff.expectedCount}</strong> words
                </span>
                <span aria-hidden="true">·</span>
                <span>Missing: <strong>{diff.missingWords.length}</strong></span>
                <span aria-hidden="true">·</span>
                <span>Substituted: <strong>{diff.substitutedPairs.length}</strong></span>
                <span aria-hidden="true">·</span>
                <span>Extra: <strong>{diff.extraWords.length}</strong></span>
                {sttConfidence !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Browser STT confidence: <strong>{Math.round(sttConfidence * 100)}%</strong>
                    </span>
                  </>
                )}
              </div>

              {analyzing && (
                <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Preparing phonetic &amp; grammar coaching in {nativeLang.name}...</span>
                </div>
              )}

              {coaching && (
                <div className="space-y-3 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
                  <p dir={nativeLang.dir} className="text-sm font-medium text-slate-900 dark:text-white">
                    {coaching.summary}
                  </p>
                  <p dir={nativeLang.dir} className="text-slate-600 dark:text-slate-300">
                    <strong className="text-slate-800 dark:text-slate-100">Clarity note:</strong>{' '}
                    {coaching.clarityNote}
                  </p>
                  {coaching.grammarNote && (
                    <p dir={nativeLang.dir} className="text-amber-800 dark:text-amber-300">
                      <strong>Structure note:</strong> {coaching.grammarNote}
                    </p>
                  )}
                  {coaching.tips.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Articulation tips
                      </p>
                      <ul className="space-y-2">
                        {coaching.tips.map((tip, idx) => (
                          <li
                            key={idx}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {tip.segment}
                            </span>
                            <p dir={nativeLang.dir} className="mt-0.5 text-slate-600 dark:text-slate-300">
                              {tip.guidance}
                            </p>
                            {tip.mouthHint && (
                              <p dir={nativeLang.dir} className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                Placement: {tip.mouthHint}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

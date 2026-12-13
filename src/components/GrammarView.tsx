import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Volume2,
  XCircle,
} from 'lucide-react';
import { GRAMMAR_TOPICS } from '../data/scenarios';
import { ApiClientError, fetchGrammarLesson, type GrammarLessonResponse } from '../services/apiClient';
import { useAudioPlaybackTts } from '../hooks/useAudioPlaybackTts';
import { LruTtlCache } from '../utils/lruCache';
import type { LanguageConfig, NavView, ProficiencyLevel, VoiceSettings } from '../types';

interface GrammarViewProps {
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  settings: VoiceSettings;
  completedTopicIds: string[];
  onCompleteExercise: (topicId: string) => void;
  onNavigate?: (view: NavView) => void;
}

const lessonCache = new LruTtlCache<GrammarLessonResponse>(24, 30 * 60 * 1000);

export function GrammarView({
  nativeLang,
  targetLang,
  level,
  settings,
  completedTopicIds,
  onCompleteExercise,
  onNavigate,
}: GrammarViewProps) {
  const [selectedTopicId, setSelectedTopicId] = useState<string>(GRAMMAR_TOPICS[0].id);
  const [lesson, setLesson] = useState<GrammarLessonResponse | null>(() =>
    lessonCache.get(`${targetLang.code}|${nativeLang.code}|${level}|${GRAMMAR_TOPICS[0].id}`) ?? null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const tts = useAudioPlaybackTts();

  const currentTopic =
    GRAMMAR_TOPICS.find((t) => t.id === selectedTopicId) ?? GRAMMAR_TOPICS[0];

  const loadLesson = async (topicId: string, topicName: string) => {
    setSelectedTopicId(topicId);
    setError(null);
    setErrorCode(null);
    setAnswers({});

    const cacheKey = `${targetLang.code}|${nativeLang.code}|${level}|${topicId}`;
    const cached = lessonCache.get(cacheKey);
    if (cached) {
      setLesson(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await fetchGrammarLesson({
        topic: topicName,
        targetLang: targetLang.name,
        nativeLang: nativeLang.name,
        level,
      });
      lessonCache.set(cacheKey, data);
      setLesson(data);
    } catch (err) {
      setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
      setError(err instanceof Error ? err.message : 'Unable to generate grammar lesson.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectOption = (exIdx: number, optIdx: number) => {
    if (answers[exIdx] !== undefined) return;
    setAnswers((prev) => ({ ...prev, [exIdx]: optIdx }));
    onCompleteExercise(selectedTopicId);
  };

  const completedSet = useMemo(() => new Set(completedTopicIds), [completedTopicIds]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
          Grammar Studio
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {targetLang.name} grammar rules and interactive exercises explained in {nativeLang.name}{' '}
          for {level} learners.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Topic Index */}
        <aside
          aria-label="Grammar topics"
          className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-4 dark:divide-slate-800 dark:border-slate-800 dark:bg-[#111827]"
        >
          {GRAMMAR_TOPICS.map((topic, idx) => {
            const active = topic.id === selectedTopicId;
            const done = completedSet.has(topic.id);
            return (
              <button
                key={topic.id}
                type="button"
                onClick={() => void loadLesson(topic.id, topic.name)}
                className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${
                  active
                    ? 'bg-blue-50/80 dark:bg-blue-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="min-w-0">
                  <p
                    className={`text-sm font-semibold ${
                      active
                        ? 'text-blue-900 dark:text-blue-200'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {String(idx + 1).padStart(2, '0')}. {topic.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {topic.summary}
                  </p>
                </div>
                {done && (
                  <CheckCircle2
                    aria-label="Practiced"
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  />
                )}
              </button>
            );
          })}
        </aside>

        {/* Active Lesson Panel */}
        <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-8 dark:border-slate-800 dark:bg-[#111827]">
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200"
            >
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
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

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <span>
                Generating {targetLang.name} lesson on {currentTopic.name} in {nativeLang.name}...
              </span>
            </div>
          ) : !lesson ? (
            <div className="space-y-4 py-12 text-center">
              <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                {currentTopic.name}
              </h2>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {currentTopic.summary} Generate a tailored lesson for {targetLang.name} explained in{' '}
                {nativeLang.name} with spoken examples, common mistakes, and 4 interactive
                exercises.
              </p>
              <button
                type="button"
                onClick={() => void loadLesson(currentTopic.id, currentTopic.name)}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                Generate {currentTopic.name} lesson
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="space-y-2 border-b border-slate-200 pb-5 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {targetLang.name} · {level} · Explained in {nativeLang.name}
                </p>
                <h2
                  dir={nativeLang.dir}
                  className="font-display text-2xl font-semibold text-slate-900 dark:text-white"
                >
                  {lesson.title}
                </h2>
                <p
                  dir={nativeLang.dir}
                  className="text-sm leading-relaxed text-slate-600 dark:text-slate-300"
                >
                  {lesson.overview}
                </p>
                {lesson.coreFormula && (
                  <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 font-mono text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200">
                    Pattern: {lesson.coreFormula}
                  </div>
                )}
              </div>

              {/* Rules */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Key rules</h3>
                <div className="space-y-3">
                  {lesson.rules.map((rule, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/60"
                    >
                      <h4 dir={nativeLang.dir} className="text-sm font-semibold text-slate-900 dark:text-white">
                        {rule.heading}
                      </h4>
                      <p dir={nativeLang.dir} className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {rule.explanation}
                      </p>
                      <div className="mt-3 flex items-start justify-between gap-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                        <div>
                          <p dir={targetLang.dir} className="text-sm font-semibold text-slate-900 dark:text-white">
                            {rule.exampleTarget}
                          </p>
                          {rule.examplePronunciation && (
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {rule.examplePronunciation}
                            </p>
                          )}
                          <p dir={nativeLang.dir} className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                            {rule.exampleNative}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void tts.speak({
                              text: rule.exampleTarget,
                              bcp47: targetLang.bcp47,
                              targetLangName: targetLang.name,
                              engine: settings.ttsEngine,
                              voice: settings.voiceName,
                              pace: 'normal',
                            })
                          }
                          aria-label={`Listen to example ${i + 1}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Listen</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Common Mistakes */}
              {lesson.commonMistakes.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Common mistakes to watch for
                  </h3>
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {lesson.commonMistakes.map((m, i) => (
                      <div key={i} className="space-y-1 p-4 text-xs">
                        <p dir={targetLang.dir} className="text-red-700 line-through dark:text-red-400">
                          {m.incorrect}
                        </p>
                        <p dir={targetLang.dir} className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                          {m.correct}
                        </p>
                        <p dir={nativeLang.dir} className="text-slate-600 dark:text-slate-300">
                          {m.why}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Interactive Exercises */}
              {lesson.exercises.length > 0 && (
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Interactive practice ({Object.keys(answers).length}/{lesson.exercises.length})
                  </h3>
                  <div className="space-y-4">
                    {lesson.exercises.map((ex, exIdx) => {
                      const picked = answers[exIdx];
                      const answered = picked !== undefined;
                      const isCorrect = picked === ex.correctIndex;
                      return (
                        <div
                          key={exIdx}
                          className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
                        >
                          <p dir={nativeLang.dir} className="text-sm font-medium text-slate-900 dark:text-white">
                            {exIdx + 1}. {ex.prompt}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {ex.options.map((opt, optIdx) => {
                              const selected = picked === optIdx;
                              const rightOpt = optIdx === ex.correctIndex;
                              let cls =
                                'border-slate-200 bg-white text-slate-800 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
                              if (answered) {
                                if (rightOpt) {
                                  cls =
                                    'border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                                } else if (selected) {
                                  cls =
                                    'border-red-400 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200';
                                } else {
                                  cls =
                                    'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-500';
                                }
                              }
                              return (
                                <button
                                  key={optIdx}
                                  type="button"
                                  disabled={answered}
                                  onClick={() => handleSelectOption(exIdx, optIdx)}
                                  dir={targetLang.dir}
                                  className={`rounded-lg border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${cls}`}
                                >
                                  {opt}
                                </button>
                              );
                            })}
                          </div>
                          {answered && (
                            <div
                              dir={nativeLang.dir}
                              className={`flex items-start gap-2 text-xs ${
                                isCorrect
                                  ? 'text-emerald-800 dark:text-emerald-300'
                                  : 'text-red-800 dark:text-red-300'
                              }`}
                            >
                              {isCorrect ? (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                              ) : (
                                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                              )}
                              <span>
                                <strong>{isCorrect ? 'Correct.' : 'Not quite.'}</strong>{' '}
                                {ex.explanation}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

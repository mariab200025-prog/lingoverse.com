import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Loader2,
  RefreshCw,
  RotateCw,
  Trash2,
  Volume2,
} from 'lucide-react';
import { VOCAB_TOPICS } from '../data/scenarios';
import { ApiClientError, fetchVocabularyPack, type GeneratedVocabWord } from '../services/apiClient';
import { useAudioPlaybackTts } from '../hooks/useAudioPlaybackTts';
import type {
  LanguageConfig,
  NavView,
  ProficiencyLevel,
  SavedVocabItem,
  VoiceSettings,
} from '../types';

type VocabTab = 'daily' | 'saved' | 'flashcards' | 'quiz';

interface VocabularyViewProps {
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  settings: VoiceSettings;
  savedWords: SavedVocabItem[];
  onSaveFullWord: (word: GeneratedVocabWord) => void;
  onDeleteWord: (id: string) => void;
  onReviewWord: (id: string, outcome: 'again' | 'good' | 'mastered') => void;
  onNavigate?: (view: NavView) => void;
}

const MASTERY_LABELS = ['New', 'Learning', 'Familiar', 'Mastered'] as const;

export function VocabularyView({
  nativeLang,
  targetLang,
  level,
  settings,
  savedWords,
  onSaveFullWord,
  onDeleteWord,
  onReviewWord,
  onNavigate,
}: VocabularyViewProps) {
  const [tab, setTab] = useState<VocabTab>('daily');
  const [topic, setTopic] = useState<string>(VOCAB_TOPICS[0]);
  const [generated, setGenerated] = useState<GeneratedVocabWord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Flashcards state
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Quiz state
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizPicked, setQuizPicked] = useState<string | null>(null);
  const [quizScore, setQuizScore] = useState(0);

  const tts = useAudioPlaybackTts();

  const langSaved = useMemo(
    () => savedWords.filter((w) => w.targetLangCode === targetLang.code),
    [savedWords, targetLang.code]
  );

  const savedLookup = useMemo(
    () => new Set(langSaved.map((w) => w.word.toLowerCase())),
    [langSaved]
  );

  const filteredSaved = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return langSaved;
    return langSaved.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.meaning.toLowerCase().includes(q) ||
        w.pronunciation.toLowerCase().includes(q)
    );
  }, [langSaved, search]);

  const handleGeneratePack = async (chosenTopic = topic) => {
    setTopic(chosenTopic);
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      const res = await fetchVocabularyPack({
        targetLang: targetLang.name,
        nativeLang: nativeLang.name,
        level,
        topic: chosenTopic,
      });
      setGenerated(Array.isArray(res.words) ? res.words : []);
    } catch (err) {
      setErrorCode(err instanceof ApiClientError ? err.code || String(err.status) : null);
      setError(err instanceof Error ? err.message : 'Unable to generate vocabulary pack.');
    } finally {
      setLoading(false);
    }
  };

  // Quiz pool combines saved words and generated pack so quiz works immediately when words exist
  const quizPool = useMemo(() => {
    const map = new Map<string, { word: string; meaning: string; pronunciation: string }>();
    for (const w of langSaved) {
      map.set(w.word.toLowerCase(), {
        word: w.word,
        meaning: w.meaning,
        pronunciation: w.pronunciation,
      });
    }
    for (const w of generated) {
      if (!map.has(w.word.toLowerCase())) {
        map.set(w.word.toLowerCase(), {
          word: w.word,
          meaning: w.meaning,
          pronunciation: w.pronunciation,
        });
      }
    }
    return Array.from(map.values());
  }, [langSaved, generated]);

  const currentQuizItem = quizPool.length >= 2 ? quizPool[quizIdx % quizPool.length] : null;
  const quizOptions = useMemo(() => {
    if (!currentQuizItem || quizPool.length < 2) return [];
    const distractors = quizPool
      .filter((x) => x.meaning !== currentQuizItem.meaning)
      .slice(0, 3)
      .map((x) => x.meaning);
    const all = [currentQuizItem.meaning, ...distractors];
    // Deterministic order rotation based on index
    return all.sort((a, b) => a.localeCompare(b));
  }, [currentQuizItem, quizPool]);

  const activeCard = langSaved.length > 0 ? langSaved[cardIdx % langSaved.length] : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Vocabulary Builder
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {targetLang.name} · {level} · {langSaved.length} saved{' '}
            {langSaved.length === 1 ? 'word' : 'words'}
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900"
          role="tablist"
          aria-label="Vocabulary sections"
        >
          {[
            { id: 'daily' as VocabTab, label: 'Daily Pack' },
            { id: 'saved' as VocabTab, label: `Saved (${langSaved.length})` },
            { id: 'flashcards' as VocabTab, label: 'Flashcards' },
            { id: 'quiz' as VocabTab, label: 'Quiz' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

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

      {/* TAB 1: Daily AI Pack */}
      {tab === 'daily' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="vocab-topic-select" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Topic:
              </label>
              <select
                id="vocab-topic-select"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {VOCAB_TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void handleGeneratePack(topic)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Generate 6 words</span>
            </button>
          </div>

          {generated.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-[#111827]">
              <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Build your {targetLang.name} vocabulary pack
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Generate 6 practical words for "{topic}" with pronunciation guides, example
                sentences, synonyms, antonyms, and audio playback.
              </p>
              <button
                type="button"
                onClick={() => void handleGeneratePack(topic)}
                disabled={loading}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
              >
                Generate {topic} pack
              </button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {generated.map((w) => {
                const isSaved = savedLookup.has(w.word.toLowerCase());
                return (
                  <article
                    key={w.word}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827]"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h2 dir={targetLang.dir} className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                            {w.word}
                          </h2>
                          <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {w.pronunciation} · {w.partOfSpeech}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void tts.speak({
                              text: w.word,
                              bcp47: targetLang.bcp47,
                              targetLangName: targetLang.name,
                              engine: settings.ttsEngine,
                              voice: settings.voiceName,
                              pace: 'slow',
                            })
                          }
                          aria-label={`Listen to ${w.word}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <Volume2 className="h-4 w-4" />
                        </button>
                      </div>

                      <p dir={nativeLang.dir} className="text-sm font-medium text-blue-800 dark:text-blue-300">
                        {w.meaning}
                      </p>

                      <div className="border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                        <p dir={targetLang.dir} className="text-slate-800 dark:text-slate-100">
                          {w.example}
                        </p>
                        <p dir={nativeLang.dir} className="mt-0.5 text-slate-500 dark:text-slate-400">
                          {w.exampleTranslation}
                        </p>
                      </div>

                      {(w.synonyms.length > 0 || w.antonyms.length > 0) && (
                        <div className="space-y-0.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {w.synonyms.length > 0 && (
                            <p>
                              Synonyms:{' '}
                              <span dir={targetLang.dir} className="text-slate-700 dark:text-slate-300">
                                {w.synonyms.join(', ')}
                              </span>
                            </p>
                          )}
                          {w.antonyms.length > 0 && (
                            <p>
                              Antonyms:{' '}
                              <span dir={targetLang.dir} className="text-slate-700 dark:text-slate-300">
                                {w.antonyms.join(', ')}
                              </span>
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isSaved}
                      onClick={() => onSaveFullWord(w)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        isSaved
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300'
                          : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isSaved ? <Check className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                      <span>{isSaved ? 'Saved to flashcards' : 'Save word'}</span>
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Saved Words */}
      {tab === 'saved' && (
        <div className="space-y-4">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search saved ${targetLang.name} words...`}
            aria-label="Search saved vocabulary"
            className="w-full max-w-md rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />

          {filteredSaved.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
              No saved words for {targetLang.name} yet. Save words from the Daily Pack, Live
              Speaking Room, or AI Chat.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#111827]">
              {filteredSaved.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2.5">
                      <span dir={targetLang.dir} className="text-sm font-semibold text-slate-900 dark:text-white">
                        {item.word}
                      </span>
                      {item.pronunciation && (
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {item.pronunciation}
                        </span>
                      )}
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {MASTERY_LABELS[item.masteryLevel]}
                      </span>
                    </div>
                    <p dir={nativeLang.dir} className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                      {item.meaning}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void tts.speak({
                          text: item.word,
                          bcp47: targetLang.bcp47,
                          targetLangName: targetLang.name,
                          engine: settings.ttsEngine,
                          voice: settings.voiceName,
                          pace: 'slow',
                        })
                      }
                      aria-label={`Pronounce ${item.word}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteWord(item.id)}
                      aria-label={`Delete '${item.word}'`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Interactive Flashcards */}
      {tab === 'flashcards' && (
        <div className="mx-auto max-w-xl">
          {!activeCard ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
              Save at least 1 word in {targetLang.name} to start flashcard revision.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums dark:text-slate-400">
                <span>
                  Card {(cardIdx % langSaved.length) + 1} of {langSaved.length}
                </span>
                <span>
                  Status: {MASTERY_LABELS[activeCard.masteryLevel]} · Reviewed{' '}
                  {activeCard.reviewCount}×
                </span>
              </div>

              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="flex min-h-[260px] w-full flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-8 text-center transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-blue-700"
              >
                {!flipped ? (
                  <>
                    <p className="text-xs text-slate-400">{targetLang.name}</p>
                    <p
                      dir={targetLang.dir}
                      className="font-display text-3xl font-semibold text-slate-900 dark:text-white"
                    >
                      {activeCard.word}
                    </p>
                    {activeCard.pronunciation && (
                      <p className="font-mono text-sm text-slate-500 dark:text-slate-400">
                        {activeCard.pronunciation}
                      </p>
                    )}
                    <span className="mt-4 inline-flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400">
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Tap card to reveal meaning</span>
                    </span>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-slate-400">{nativeLang.name} meaning</p>
                    <p
                      dir={nativeLang.dir}
                      className="font-display text-2xl font-semibold text-blue-800 dark:text-blue-300"
                    >
                      {activeCard.meaning}
                    </p>
                    {activeCard.example && (
                      <div className="mt-2 space-y-1 text-xs">
                        <p dir={targetLang.dir} className="text-slate-800 dark:text-slate-200">
                          {activeCard.example}
                        </p>
                        <p dir={nativeLang.dir} className="text-slate-500 dark:text-slate-400">
                          {activeCard.exampleTranslation}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </button>

              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { id: 'again' as const, label: 'Practice again', cls: 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300 dark:hover:bg-amber-950/30' },
                  { id: 'good' as const, label: 'Remembered', cls: 'border-blue-300 text-blue-800 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950/30' },
                  { id: 'mastered' as const, label: 'Mastered', cls: 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/30' },
                ].map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => {
                      onReviewWord(activeCard.id, btn.id);
                      setFlipped(false);
                      setCardIdx((i) => i + 1);
                    }}
                    className={`rounded-xl border bg-white py-2.5 text-xs font-semibold transition-colors dark:bg-[#111827] ${btn.cls}`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Vocabulary Quiz */}
      {tab === 'quiz' && (
        <div className="mx-auto max-w-xl">
          {!currentQuizItem ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
              Generate a Daily Pack or save at least 2 words in {targetLang.name} to start a quiz.
            </div>
          ) : (
            <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums dark:text-slate-400">
                <span>
                  Question {(quizIdx % quizPool.length) + 1} of {quizPool.length}
                </span>
                <span>Correct answers: {quizScore}</span>
              </div>

              <div className="py-4 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Choose the meaning of:
                </p>
                <p
                  dir={targetLang.dir}
                  className="mt-2 font-display text-3xl font-semibold text-slate-900 dark:text-white"
                >
                  {currentQuizItem.word}
                </p>
                {currentQuizItem.pronunciation && (
                  <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {currentQuizItem.pronunciation}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                {quizOptions.map((opt) => {
                  const answered = quizPicked !== null;
                  const isCorrect = opt === currentQuizItem.meaning;
                  const isPicked = opt === quizPicked;
                  let cls =
                    'border-slate-200 bg-white text-slate-800 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
                  if (answered) {
                    if (isCorrect) {
                      cls =
                        'border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                    } else if (isPicked) {
                      cls =
                        'border-red-400 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200';
                    }
                  }
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={answered}
                      onClick={() => {
                        setQuizPicked(opt);
                        if (isCorrect) setQuizScore((s) => s + 1);
                      }}
                      dir={nativeLang.dir}
                      className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-medium transition-colors ${cls}`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>

              {quizPicked !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setQuizPicked(null);
                    setQuizIdx((i) => i + 1);
                  }}
                  className="w-full rounded-xl bg-blue-700 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
                >
                  Next word
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

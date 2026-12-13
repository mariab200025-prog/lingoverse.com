import { useMemo } from 'react';
import { Mic } from 'lucide-react';
import {
  buildWeeklySummary,
  calculateLearningStreak,
  formatLocalDateKey,
  summarizeRecurringMistakes,
} from '../utils/progressStats';
import { getLanguageByCode } from '../data/languages';
import type {
  ActivityEvent,
  LanguageConfig,
  MistakeLogEntry,
  NavView,
  SavedVocabItem,
  SpeakingSessionRecord,
  UserProfile,
} from '../types';

interface ProgressViewProps {
  profile: UserProfile;
  targetLang: LanguageConfig;
  activityByDate: Record<string, ActivityEvent>;
  sessions: SpeakingSessionRecord[];
  savedWords: SavedVocabItem[];
  mistakes: MistakeLogEntry[];
  completedGrammarTopics: string[];
  onNavigate: (view: NavView) => void;
  onPracticeCorrection: (sentence: string) => void;
}

export function ProgressView({
  profile,
  targetLang,
  activityByDate,
  sessions,
  savedWords,
  mistakes,
  completedGrammarTopics,
  onNavigate,
  onPracticeCorrection,
}: ProgressViewProps) {
  const streak = useMemo(() => calculateLearningStreak(activityByDate), [activityByDate]);
  const weekly = useMemo(() => buildWeeklySummary(activityByDate), [activityByDate]);
  const todayKey = formatLocalDateKey();
  const todayEntry = activityByDate[todayKey];
  const todayMinutes = todayEntry ? Math.round((todayEntry.speakingSeconds / 60) * 10) / 10 : 0;
  const goalPct = Math.min(100, Math.round((todayMinutes / Math.max(1, profile.dailyGoalMinutes)) * 100));

  const totals = useMemo(() => {
    let speakingTurns = 0;
    let speakingSeconds = 0;
    let chatMessages = 0;
    let pronunciationAttempts = 0;
    let grammarCompleted = 0;
    for (const ev of Object.values(activityByDate)) {
      speakingTurns += ev.speakingTurns;
      speakingSeconds += ev.speakingSeconds;
      chatMessages += ev.chatMessages;
      pronunciationAttempts += ev.pronunciationAttempts;
      grammarCompleted += ev.grammarCompleted;
    }
    return {
      speakingTurns,
      speakingMinutes: Math.round((speakingSeconds / 60) * 10) / 10,
      chatMessages,
      pronunciationAttempts,
      grammarCompleted,
    };
  }, [activityByDate]);

  const masteredCount = useMemo(
    () => savedWords.filter((w) => w.masteryLevel === 3).length,
    [savedWords]
  );

  const mistakeSummary = useMemo(
    () => summarizeRecurringMistakes(mistakes),
    [mistakes]
  );

  const maxBar = Math.max(1, ...weekly.map((d) => d.totalActions));

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
          My Progress
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Every metric below reflects your real recorded activity—nothing is fabricated or estimated.
        </p>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: 'Learning streak',
            value: `${streak} ${streak === 1 ? 'day' : 'days'}`,
            note: streak === 0 ? 'Start a session today' : 'Consecutive active days',
          },
          {
            label: 'Total speaking',
            value: `${totals.speakingMinutes.toFixed(1)} min`,
            note: `${totals.speakingTurns} spoken/tutor turns`,
          },
          {
            label: 'Vocabulary saved',
            value: `${savedWords.length}`,
            note: `${masteredCount} marked mastered`,
          },
          {
            label: 'Grammar topics',
            value: `${completedGrammarTopics.length}/12`,
            note: `${totals.grammarCompleted} exercises answered`,
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#111827]"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
            <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{kpi.note}</p>
          </div>
        ))}
      </div>

      {/* Daily Goal + 7-Day Activity Chart */}
      <div className="grid gap-5 lg:grid-cols-12">
        <section className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Daily speaking goal
            </h2>
            <p className="font-display text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {todayMinutes.toFixed(1)}{' '}
              <span className="text-base font-normal text-slate-500 dark:text-slate-400">
                / {profile.dailyGoalMinutes} min
              </span>
            </p>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-700 transition-all dark:bg-blue-500"
                style={{ width: `${goalPct}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {goalPct}% of today’s target · Chat messages: {todayEntry?.chatMessages ?? 0} ·
              Pronunciation tries: {todayEntry?.pronunciationAttempts ?? 0}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('speaking')}
            className="inline-flex w-fit items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Practice {targetLang.name} now</span>
          </button>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Last 7 days activity
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Total learning actions per day
            </span>
          </div>
          <div className="mt-6 grid h-40 grid-cols-7 items-end gap-3">
            {weekly.map((day) => {
              const heightPct = day.totalActions === 0 ? 4 : Math.max(12, Math.round((day.totalActions / maxBar) * 100));
              const isToday = day.date === todayKey;
              return (
                <div key={day.date} className="flex h-full flex-col items-center justify-end gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {day.totalActions}
                  </span>
                  <div className="flex w-full flex-1 items-end">
                    <div
                      title={`${day.date}: ${day.totalActions} actions, ${day.speakingMinutes} min speaking`}
                      className={`w-full rounded-t-lg transition-all ${
                        day.totalActions === 0
                          ? 'bg-slate-200 dark:bg-slate-800'
                          : isToday
                            ? 'bg-blue-700 dark:bg-blue-500'
                            : 'bg-slate-700 dark:bg-slate-500'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span
                    className={`text-[11px] ${
                      isToday
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {day.shortLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Recurring Mistake Patterns + Past Speaking Sessions */}
      <div className="grid gap-5 lg:grid-cols-12">
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Personalized focus areas
          </h2>
          {mistakeSummary.length === 0 ? (
            <p className="py-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              No tutor corrections recorded yet. As you speak with LingoBot in the Live Speaking
              Room, recurring grammar or word-choice patterns will appear here automatically.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {mistakeSummary.slice(0, 6).map((m) => (
                <li key={m.category} className="space-y-1 py-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {m.category}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {m.count}×
                    </span>
                  </div>
                  <p className="text-slate-500 line-through dark:text-slate-400">
                    {m.latestExample.original}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-emerald-700 dark:text-emerald-400">
                      {m.latestExample.corrected}
                    </p>
                    <button
                      type="button"
                      onClick={() => onPracticeCorrection(m.latestExample.corrected)}
                      className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-400"
                    >
                      Practice
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Speaking practice history
          </h2>
          {sessions.length === 0 ? (
            <p className="py-6 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Finished speaking sessions appear here when you click "End" or "New" in the Live
              Speaking Room.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">Scenario</th>
                    <th className="py-2 pr-3 font-medium">Language</th>
                    <th className="py-2 pr-3 text-right font-medium">Turns</th>
                    <th className="py-2 pr-3 text-right font-medium">Duration</th>
                    <th className="py-2 text-right font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sessions.slice(0, 12).map((s) => (
                    <tr key={s.id} className="text-slate-700 dark:text-slate-200">
                      <td className="py-2.5 pr-3 font-medium">{s.scenarioTitle}</td>
                      <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400">
                        {getLanguageByCode(s.targetLangCode).name}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {s.turnCount}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {Math.max(1, Math.round(s.durationSeconds / 60))}m
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {new Date(s.endedAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

import type { ActivityEvent, MistakeLogEntry, SavedVocabItem } from '../types';

export function formatLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function hasRecordedActivity(entry: ActivityEvent): boolean {
  return (
    entry.speakingTurns > 0 ||
    entry.speakingSeconds > 0 ||
    entry.chatMessages > 0 ||
    entry.pronunciationAttempts > 0 ||
    entry.grammarCompleted > 0 ||
    entry.vocabReviewed > 0
  );
}

/**
 * Calculate the real consecutive daily learning streak ending today or yesterday.
 * Returns 0 when the learner has no recorded activity yet.
 */
export function calculateLearningStreak(
  activityByDate: Record<string, ActivityEvent>,
  todayDate: Date = new Date()
): number {
  const activeDates = new Set(
    Object.values(activityByDate)
      .filter(hasRecordedActivity)
      .map((e) => e.date)
  );
  if (activeDates.size === 0) return 0;

  const cursor = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
  const todayKey = formatLocalDateKey(cursor);
  if (!activeDates.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
    if (!activeDates.has(formatLocalDateKey(cursor))) {
      return 0;
    }
  }

  let streak = 0;
  while (activeDates.has(formatLocalDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export interface DaySummary {
  date: string;
  shortLabel: string;
  totalActions: number;
  speakingMinutes: number;
  speakingTurns: number;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Return the last 7 days of real recorded learning activity (zero-filled where unused).
 */
export function buildWeeklySummary(
  activityByDate: Record<string, ActivityEvent>,
  todayDate: Date = new Date()
): DaySummary[] {
  const result: DaySummary[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - offset);
    const key = formatLocalDateKey(d);
    const entry = activityByDate[key];
    const totalActions = entry
      ? entry.speakingTurns +
        entry.chatMessages +
        entry.pronunciationAttempts +
        entry.grammarCompleted +
        entry.vocabReviewed
      : 0;
    result.push({
      date: key,
      shortLabel: WEEKDAY_SHORT[d.getDay()],
      totalActions,
      speakingMinutes: entry ? Math.round((entry.speakingSeconds / 60) * 10) / 10 : 0,
      speakingTurns: entry ? entry.speakingTurns : 0,
    });
  }
  return result;
}

/**
 * Tally recurring mistake categories recorded by the AI tutor during actual conversations.
 */
export function summarizeRecurringMistakes(
  mistakes: MistakeLogEntry[],
  targetLangCode?: string
): Array<{ category: string; count: number; latestExample: MistakeLogEntry }> {
  const filtered = targetLangCode
    ? mistakes.filter((m) => m.targetLangCode === targetLangCode)
    : mistakes;

  const map = new Map<string, { category: string; count: number; latestExample: MistakeLogEntry }>();
  for (const item of filtered) {
    const key = item.category.trim() || 'Grammar';
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { category: key, count: 1, latestExample: item });
    } else {
      existing.count += 1;
      if (item.timestamp > existing.latestExample.timestamp) {
        existing.latestExample = item;
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

/**
 * Advance vocabulary flashcard mastery level cleanly based on user rating.
 */
export function nextMasteryLevel(
  current: SavedVocabItem['masteryLevel'],
  outcome: 'again' | 'good' | 'mastered'
): SavedVocabItem['masteryLevel'] {
  if (outcome === 'again') return Math.max(0, current - 1) as SavedVocabItem['masteryLevel'];
  if (outcome === 'mastered') return 3;
  return Math.min(3, current + 1) as SavedVocabItem['masteryLevel'];
}

import { useMemo, useState } from 'react';
import { Mic } from 'lucide-react';
import { SCENARIOS } from '../data/scenarios';
import type { LanguageConfig, ScenarioConfig } from '../types';

const CATEGORIES = ['All', 'Daily Life', 'Travel', 'Social', 'Career', 'Academic'] as const;

interface ScenariosViewProps {
  targetLang: LanguageConfig;
  activeScenarioId: string;
  onStartScenario: (scenario: ScenarioConfig) => void;
}

export function ScenariosView({
  targetLang,
  activeScenarioId,
  onStartScenario,
}: ScenariosViewProps) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');

  const items = useMemo(
    () =>
      category === 'All'
        ? SCENARIOS
        : SCENARIOS.filter((s) => s.category === category),
    [category]
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Conversation Practice
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {SCENARIOS.length} real-life speaking simulations in {targetLang.name}. Launch any
            scenario directly into the Live Speaking Room.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900"
          role="tablist"
          aria-label="Filter scenarios by category"
        >
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              onClick={() => setCategory(c)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                category === c
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {items.map((sc) => {
          const isCurrent = sc.id === activeScenarioId;
          return (
            <article
              key={sc.id}
              className={`flex flex-col justify-between overflow-hidden rounded-2xl border bg-white transition-colors dark:bg-[#111827] ${
                isCurrent
                  ? 'border-blue-600 dark:border-blue-500'
                  : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
              }`}
            >
              <div>
                {sc.imageUrl && (
                  <div className="h-36 w-full overflow-hidden border-b border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                    <img
                      src={sc.imageUrl}
                      alt={sc.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
                <div className="space-y-2 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {sc.category} · {sc.recommendedLevel}
                    {isCurrent ? ' · Active' : ''}
                  </p>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {sc.title}
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {sc.summary}
                  </p>
                  <p className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <strong className="font-medium text-slate-700 dark:text-slate-300">
                      AI role:
                    </strong>{' '}
                    {sc.aiRole}
                  </p>
                </div>
              </div>

              <div className="border-t border-slate-100 px-5 py-3.5 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onStartScenario(sc)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 dark:bg-slate-800 dark:hover:bg-blue-600"
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>Enter Speaking Room</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

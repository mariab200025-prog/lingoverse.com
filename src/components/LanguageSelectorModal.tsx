import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { LANGUAGES } from '../data/languages';
import { filterLanguages, getLanguageCapabilityMatrix } from '../utils/languageUtils';
import type { LanguageConfig, LanguageRegion, LanguageSupportTier } from '../types';

const QUICK_PICK_CODES = ['en', 'es', 'ur', 'ps', 'ar', 'ko', 'ja'];

const REGIONS: Array<LanguageRegion | 'All'> = [
  'All',
  'Asia',
  'Europe',
  'Middle East',
  'Africa',
  'Americas',
  'Oceania',
];

const TIERS: Array<{ value: LanguageSupportTier | 'all'; label: string }> = [
  { value: 'all', label: 'All capabilities' },
  { value: 'full', label: 'Full voice & AI' },
  { value: 'partial_speech', label: 'AI + transcribe' },
  { value: 'text_first', label: 'Text-first' },
];

interface LanguageSelectorModalProps {
  open: boolean;
  title: string;
  selectedCode: string;
  onSelect: (lang: LanguageConfig) => void;
  onClose: () => void;
}

export function LanguageSelectorModal({
  open,
  title,
  selectedCode,
  onSelect,
  onClose,
}: LanguageSelectorModalProps) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<LanguageRegion | 'All'>('All');
  const [tier, setTier] = useState<LanguageSupportTier | 'all'>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRegion('All');
    setTier('all');
    const id = window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const quickPicks = useMemo(
    () =>
      QUICK_PICK_CODES.map((code) => LANGUAGES.find((l) => l.code === code)).filter(
        (l): l is LanguageConfig => Boolean(l)
      ),
    []
  );

  const filtered = useMemo(
    () => filterLanguages(LANGUAGES, query, region, tier),
    [query, region, tier]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-800 dark:bg-[#111827] dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {LANGUAGES.length} supported languages · showing {filtered.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language selector"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search, Quick Picks & Filters */}
        <div className="space-y-3 border-b border-slate-200 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-[#0E1422]">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, native script, code, or script (e.g. Urdu, اردو, Pashto, 한국어)..."
              aria-label="Search languages"
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          {/* Quick-pick global scripts */}
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Popular languages">
            <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Quick pick:
            </span>
            {quickPicks.map((lang) => {
              const active = lang.code === selectedCode;
              const shortLabel = lang.name.replace(/\s*\([^)]*\)/, '');
              return (
                <button
                  key={`qp-${lang.code}`}
                  type="button"
                  onClick={() => {
                    onSelect(lang);
                    onClose();
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50 font-semibold text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600'
                  }`}
                >
                  <span>{shortLabel}</span>
                  <span dir={lang.dir} className="text-slate-500 dark:text-slate-400">
                    {lang.nativeName}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter by region">
              {REGIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="tab"
                  aria-selected={region === r}
                  onClick={() => setRegion(r)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    region === r
                      ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by speech support level"
              value={tier}
              onChange={(e) => setTier(e.target.value as LanguageSupportTier | 'all')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {TIERS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Language List */}
        <div className="thin-scroll flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {filtered.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No languages match "{query}".
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Try another spelling, script name, or reset the region filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setRegion('All');
                  setTier('all');
                }}
                className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Reset filters
              </button>
            </div>
          ) : (
            filtered.map((lang) => {
              const isSelected = lang.code === selectedCode;
              const cap = getLanguageCapabilityMatrix(lang.supportTier);
              const capColor =
                lang.supportTier === 'full'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : lang.supportTier === 'partial_speech'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400';

              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    onSelect(lang);
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-4 px-6 py-3 text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-50/90 dark:bg-blue-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {lang.name}
                      </span>
                      <span
                        dir={lang.dir}
                        className="text-sm text-slate-600 dark:text-slate-300"
                      >
                        {lang.nativeName}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>{lang.script}</span>
                      <span aria-hidden="true">·</span>
                      <span>{lang.dir === 'rtl' ? 'RTL' : 'LTR'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px]">{lang.bcp47}</span>
                      <span aria-hidden="true">·</span>
                      <span className={capColor}>
                        {cap.voiceInput} · {cap.voiceOutput} · {cap.translation}
                      </span>
                    </div>
                  </div>
                  {isSelected && (
                    <Check
                      className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer legend */}
        <div className="border-t border-slate-200 bg-slate-50/70 px-6 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-[#0E1422] dark:text-slate-400">
          Live Web Speech availability varies by OS and browser. Languages marked &ldquo;Record STT&rdquo; support voice input via Cloud Record &amp; Transcribe.
        </div>
      </div>
    </div>
  );
}

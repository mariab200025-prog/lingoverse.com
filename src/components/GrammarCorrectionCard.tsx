import { memo, useMemo } from 'react';
import { Volume2 } from 'lucide-react';
import { alignPronunciationWords } from '../utils/pronunciationDiff';

interface GrammarCorrectionCardProps {
  category?: string;
  original?: string;
  corrected: string;
  explanation?: string;
  additionalExample?: string;
  naturalAlternatives?: string[];
  targetDir: 'ltr' | 'rtl';
  nativeDir: 'ltr' | 'rtl';
  onListen?: (text: string) => void;
  onPractice?: (corrected: string) => void;
}

/**
 * Clean, high-clarity grammar correction card with real inline word-level diff highlighting
 * powered by Levenshtein alignment (no invented percentage scores, no thick left-border clichés).
 */
export const GrammarCorrectionCard = memo(function GrammarCorrectionCard({
  category,
  original,
  corrected,
  explanation,
  additionalExample,
  naturalAlternatives = [],
  targetDir,
  nativeDir,
  onListen,
  onPractice,
}: GrammarCorrectionCardProps) {
  const cleanOriginal = (original || '').trim();
  const cleanCorrected = corrected.trim();
  const showWordDiff =
    cleanOriginal.length > 0 &&
    cleanCorrected.length > 0 &&
    cleanOriginal.toLowerCase() !== cleanCorrected.toLowerCase();

  const alignment = useMemo(
    () => (showWordDiff ? alignPronunciationWords(cleanCorrected, cleanOriginal) : null),
    [showWordDiff, cleanCorrected, cleanOriginal]
  );

  return (
    <div
      data-testid="grammar-correction-card"
      className="rounded-xl border border-amber-200/90 bg-amber-50/70 px-4 py-3 text-xs dark:border-amber-800/60 dark:bg-amber-950/25"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
        <span className="font-semibold">
          Gentle correction{category ? ` · ${category}` : ''}
        </span>
        <div className="flex items-center gap-3">
          {onListen && (
            <button
              type="button"
              onClick={() => onListen(cleanCorrected)}
              className="inline-flex items-center gap-1 font-medium text-amber-900/80 transition-colors hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100"
            >
              <Volume2 className="h-3 w-3" aria-hidden="true" />
              <span>Hear fix</span>
            </button>
          )}
          {onPractice && (
            <button
              type="button"
              onClick={() => onPractice(cleanCorrected)}
              className="font-semibold text-amber-900 underline decoration-amber-400 underline-offset-2 transition-colors hover:text-amber-950 dark:text-amber-200 dark:hover:text-white"
            >
              Practice aloud
            </button>
          )}
        </div>
      </div>

      {/* Original vs Corrected with subtle inline token highlighting */}
      <div className="mt-2.5 grid gap-2 sm:grid-cols-1">
        {cleanOriginal && (
          <div className="space-y-0.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Original
            </span>
            <p
              dir={targetDir}
              className="break-words text-xs leading-relaxed text-slate-600 dark:text-slate-300"
            >
              {alignment
                ? alignment.tokens.map((tok, i) => {
                    if (!tok.spoken) return null;
                    const changed = tok.status === 'substituted' || tok.status === 'extra';
                    return (
                      <span
                        key={`o-${i}`}
                        className={
                          changed
                            ? 'mx-0.5 inline-block rounded bg-red-100/90 px-1 py-0.2 text-red-800 line-through decoration-red-500 dark:bg-red-950/70 dark:text-red-300'
                            : 'mx-0.5 inline-block'
                        }
                      >
                        {tok.spoken}
                      </span>
                    );
                  })
                : <span className="line-through">{cleanOriginal}</span>}
            </p>
          </div>
        )}

        <div className="space-y-0.5">
          <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
            Corrected
          </span>
          <p
            dir={targetDir}
            className="break-words text-sm font-semibold leading-relaxed text-emerald-900 dark:text-emerald-200"
          >
            {alignment
              ? alignment.tokens.map((tok, i) => {
                  if (!tok.expected) return null;
                  const changed = tok.status === 'substituted' || tok.status === 'missing';
                  return (
                    <span
                      key={`c-${i}`}
                      className={
                        changed
                          ? 'mx-0.5 inline-block rounded bg-emerald-100 px-1 py-0.2 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200'
                          : 'mx-0.5 inline-block'
                      }
                    >
                      {tok.expected}
                    </span>
                  );
                })
              : cleanCorrected}
          </p>
        </div>
      </div>

      {explanation && (
        <div className="mt-2.5 border-t border-amber-200/70 pt-2 dark:border-amber-900/50">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Why:{' '}
          </span>
          <span
            dir={nativeDir}
            className="leading-relaxed text-slate-700 dark:text-slate-200"
          >
            {explanation}
          </span>
        </div>
      )}

      {additionalExample && additionalExample.trim().length > 0 && (
        <div className="mt-2 border-t border-amber-200/60 pt-2 dark:border-amber-900/40">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Another example:{' '}
          </span>
          <span
            dir={targetDir}
            className="font-medium text-slate-800 dark:text-slate-100"
          >
            {additionalExample.trim()}
          </span>
        </div>
      )}

      {naturalAlternatives.length > 0 && (
        <div className="mt-2 border-t border-amber-200/60 pt-2 dark:border-amber-900/40">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Natural alternatives:{' '}
          </span>
          <span dir={targetDir} className="text-slate-800 dark:text-slate-200">
            {naturalAlternatives.join('  ·  ')}
          </span>
        </div>
      )}
    </div>
  );
});

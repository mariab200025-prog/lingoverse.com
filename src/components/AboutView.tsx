import {
  Award,
  ExternalLink,
  Globe2,
  HeartHandshake,
  Languages,
  Mic,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { SOCIAL_LINKS } from '../config/socialLinks';
import { LANGUAGES } from '../data/languages';
import type { NavView } from '../types';

interface AboutViewProps {
  onNavigate?: (view: NavView) => void;
}

const SOCIAL_BADGE_COLORS: Record<string, string> = {
  youtube: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60',
  facebook: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/60',
  tiktok: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  instagram: 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/40 dark:text-pink-300 dark:border-pink-900/60',
  whatsapp: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
};

export function AboutView({ onNavigate }: AboutViewProps) {
  return (
    <div data-testid="about-page" className="mx-auto max-w-5xl space-y-8 pb-10">
      {/* Creator & Platform Hero */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-blue-700 uppercase dark:text-blue-400">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>About LingoWorld AI</span>
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
              Free, human-like language education built for every learner worldwide
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              LingoWorld AI is created and engineered by{' '}
              <strong className="font-semibold text-slate-900 dark:text-white">Sajid Khan</strong>,
              a software engineer with approximately 8 years of coding and full-stack product
              engineering experience. The platform combines live voice interaction, supportive
              corrections, and clear native-language guidance across {LANGUAGES.length} global
              languages without paywalls or subscriptions.
            </p>
          </div>

          <div className="shrink-0 rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:min-w-[260px] dark:border-slate-800 dark:bg-[#0D1320]">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-700 text-base font-bold text-white dark:bg-blue-600">
                SK
              </div>
              <div>
                <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Sajid Khan
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Creator &amp; Lead Engineer
                </p>
              </div>
            </div>
            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <p className="flex items-center gap-2">
                <Award className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                <span>~8 years software engineering experience</span>
              </p>
              <p className="flex items-center gap-2">
                <Languages className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                <span>{LANGUAGES.length} supported world languages</span>
              </p>
              <p className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                <span>User-owned encrypted API key vault</span>
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Core Principles */}
      <section className="grid gap-4 sm:grid-cols-3">
        {[
          {
            icon: HeartHandshake,
            title: 'Accessible Education First',
            desc: 'All practice rooms—Speaking, Chat, Pronunciation, Grammar, Scenarios, and Vocabulary—are unlocked for learners everywhere.',
          },
          {
            icon: Mic,
            title: 'Natural Human-Like Tutoring',
            desc: 'LingoBot responds warmly with facial expressions, natural nods, gentle corrections, and clear explanations in your native tongue.',
          },
          {
            icon: UserCheck,
            title: 'Your Own AI Keys & Privacy',
            desc: 'Bring your own API key from Gemini, OpenAI, Anthropic, Groq, Mistral, OpenRouter, NVIDIA NIM, Nebius, or local models—stored encrypted per account.',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827]"
            >
              <Icon className="h-5 w-5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-white">
                {card.title}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {card.desc}
              </p>
            </div>
          );
        })}
      </section>

      {/* Official Social & Community Channels */}
      <section
        aria-label="Official channels"
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-[#111827]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              Official Social Channels
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Follow LingoWorld AI updates, speaking lessons, and announcements from Sajid Khan.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>5 official platforms</span>
          </span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {SOCIAL_LINKS.map((item) => {
            const cleanUrl = item.url.trim();
            const isActiveUrl = /^https?:\/\//i.test(cleanUrl);
            const badgeStyle =
              SOCIAL_BADGE_COLORS[item.id] ??
              'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

            if (isActiveUrl) {
              return (
                <a
                  key={item.id}
                  href={cleanUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`social-link-${item.id}`}
                  className="group flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 transition-colors hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-800 dark:bg-[#0D1320] dark:hover:border-blue-600"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${badgeStyle}`}
                      >
                        {item.label}
                      </span>
                      <ExternalLink
                        className="h-3.5 w-3.5 text-slate-400 transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {item.description}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-blue-700 group-hover:underline dark:text-blue-400">
                    Visit {item.label}
                  </span>
                </a>
              );
            }

            return (
              <div
                key={item.id}
                data-testid={`social-link-${item.id}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-[#0D1320]"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex rounded-lg border px-2.5 py-0.5 text-xs font-semibold ${badgeStyle}`}
                    >
                      {item.label}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      Link pending
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.description}
                  </p>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Official URL can be added in <code className="font-mono">src/config/socialLinks.ts</code>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {onNavigate && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-blue-200 bg-blue-50/70 px-6 py-5 dark:border-blue-900/60 dark:bg-blue-950/30">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Ready to practice speaking with LingoBot?
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              Sign in, connect your preferred AI provider key, and start your first voice session.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('ai-providers')}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              AI Provider Settings
            </button>
            <button
              type="button"
              onClick={() => onNavigate('speaking')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Start Speaking</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

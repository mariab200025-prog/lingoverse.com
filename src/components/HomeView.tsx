import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Compass,
  Cpu,
  Layers,
  MessageSquare,
  Mic,
  User,
  Video,
  Volume2,
} from 'lucide-react';
import { LANGUAGES } from '../data/languages';
import { SCENARIOS } from '../data/scenarios';
import { getSupportTierLabel } from '../utils/languageUtils';
import {
  ALL_ROBOT_TUTOR_STATES,
  type RobotTutorState,
} from '../utils/robotRigMath';
import { estimateVisemeForCharacter, SILENT_VISEMES, type LipSyncVisemes } from '../utils/lipSyncEngine';
import { RobotTutorStage } from './RobotTutorStage';
import type {
  LanguageConfig,
  NavView,
  ProficiencyLevel,
  ScenarioConfig,
  SpeakingSessionRecord,
  UserProfile,
} from '../types';

const LEVELS: ProficiencyLevel[] = [
  'Beginner',
  'Elementary',
  'Intermediate',
  'Upper Intermediate',
  'Advanced',
];

const PREVIEW_LABELS: Record<RobotTutorState, string> = {
  GREETING: 'Wave Hello',
  IDLE: 'Idle',
  LISTENING: 'Listen',
  THINKING: 'Think',
  SPEAKING: 'Speak',
  HAPPY: 'Happy',
  CORRECT: 'Yes (Correct)',
  INCORRECT: 'No (Gentle Tip)',
  EXPLAINING: 'Explain',
  GOODBYE: 'Wave Bye',
};

interface HomeViewProps {
  profile: UserProfile;
  isSignedIn: boolean;
  hasConfiguredProvider: boolean;
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  level: ProficiencyLevel;
  streakDays: number;
  todaySpeakingMinutes: number;
  savedVocabCount: number;
  grammarCompletedCount: number;
  recentSessions: SpeakingSessionRecord[];
  onNavigate: (view: NavView) => void;
  onStartScenario: (scenario: ScenarioConfig) => void;
  onOpenNativePicker: () => void;
  onOpenTargetPicker: () => void;
  onSwapLanguages: () => void;
  onChangeLevel: (level: ProficiencyLevel) => void;
}

export function HomeView({
  profile,
  isSignedIn,
  hasConfiguredProvider,
  nativeLang,
  targetLang,
  level,
  streakDays,
  todaySpeakingMinutes,
  savedVocabCount,
  grammarCompletedCount,
  recentSessions,
  onNavigate,
  onStartScenario,
  onOpenNativePicker,
  onOpenTargetPicker,
  onSwapLanguages,
  onChangeLevel,
}: HomeViewProps) {
  const [previewState, setPreviewState] = useState<RobotTutorState>('GREETING');
  const [previewAudioSpeaking, setPreviewAudioSpeaking] = useState(false);
  const previewVisemesRef = useRef<LipSyncVisemes>({ ...SILENT_VISEMES });
  const previewTimerRef = useRef<number | null>(null);
  const featuredScenarios = SCENARIOS.filter((s) => s.imageUrl).slice(0, 2);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPreviewState((cur) => (cur === 'GREETING' ? 'IDLE' : cur));
    }, 2600);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearInterval(previewTimerRef.current);
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const triggerPreviewState = (next: RobotTutorState) => {
    if (previewTimerRef.current !== null) {
      window.clearInterval(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPreviewAudioSpeaking(false);
    previewVisemesRef.current = { ...SILENT_VISEMES };
    setPreviewState(next);

    if (next === 'SPEAKING') {
      const sampleLine =
        targetLang.sampleGreeting || `Hello! Let us practice ${targetLang.name} together.`;
      const canSynth =
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof SpeechSynthesisUtterance !== 'undefined';

      const stopDemoSpeech = () => {
        if (previewTimerRef.current !== null) {
          window.clearInterval(previewTimerRef.current);
          previewTimerRef.current = null;
        }
        setPreviewAudioSpeaking(false);
        previewVisemesRef.current = { ...SILENT_VISEMES };
        setPreviewState('IDLE');
      };

      let charCursor = 0;
      setPreviewAudioSpeaking(true);
      previewTimerRef.current = window.setInterval(() => {
        const ch = sampleLine[charCursor % sampleLine.length] || 'a';
        previewVisemesRef.current = estimateVisemeForCharacter(ch, 0.78);
        charCursor += 1;
        if (!canSynth && charCursor >= 18) {
          stopDemoSpeech();
        }
      }, 95);

      if (canSynth) {
        try {
          const utt = new SpeechSynthesisUtterance(sampleLine);
          utt.lang = targetLang.bcp47;
          utt.onend = stopDemoSpeech;
          utt.onerror = stopDemoSpeech;
          window.speechSynthesis.speak(utt);
          window.setTimeout(stopDemoSpeech, 3600);
        } catch {
          window.setTimeout(stopDemoSpeech, 1800);
        }
      }
    }
  };

  return (
    <div data-testid="home-page" className="mx-auto max-w-6xl space-y-8 pb-10">
      {/* Redesigned Flagship Hero with Live Articulated 2.5D LingoBot Stage */}
      <section className="grid items-stretch gap-6 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 lg:grid-cols-12 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-col justify-between gap-6 lg:col-span-6">
          <div className="space-y-3">
            <p className="text-xs font-semibold tracking-wide text-blue-700 dark:text-blue-400">
              LingoWorld AI · {LANGUAGES.length} languages · Open free education
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
              Speak naturally with LingoBot, your human-like AI language tutor
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Welcome, {profile.name}. Pick your native and target language below to practice live
              speaking, receive gentle explanations in {nativeLang.name}, and get instant visual and
              voice feedback.
            </p>
          </div>

          {/* Setup Guidance Ribbon when unauthenticated or no provider key saved */}
          {(!isSignedIn || !hasConfiguredProvider) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-100">
              <span>
                {!isSignedIn
                  ? 'Sign in or create a free account to add your own AI API key.'
                  : 'Connect your preferred AI provider API key to unlock live tutor replies.'}
              </span>
              <button
                type="button"
                onClick={() => onNavigate(isSignedIn ? 'ai-providers' : 'profile')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {isSignedIn ? (
                  <>
                    <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add API Key</span>
                  </>
                ) : (
                  <>
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sign In</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Language Pair + Level Controls */}
          <div className="space-y-3">
            <div className="grid items-center gap-2.5 sm:grid-cols-[1fr_auto_1fr]">
              <button
                type="button"
                onClick={onOpenNativePicker}
                className="flex flex-col rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-left transition-colors hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600"
              >
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Your native language
                </span>
                <span className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                  {nativeLang.name}{' '}
                  <span
                    dir={nativeLang.dir}
                    className="font-normal text-slate-500 dark:text-slate-400"
                  >
                    {nativeLang.nativeName}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={onSwapLanguages}
                aria-label="Swap native and target languages"
                className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onOpenTargetPicker}
                className="flex flex-col rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-100/70 dark:border-blue-800/70 dark:bg-blue-950/40 dark:hover:border-blue-700"
              >
                <span className="text-[11px] text-blue-700 dark:text-blue-300">
                  Language you are learning
                </span>
                <span className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                  {targetLang.name}{' '}
                  <span
                    dir={targetLang.dir}
                    className="font-normal text-blue-700/80 dark:text-blue-300/80"
                  >
                    {targetLang.nativeName}
                  </span>
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="home-level-select"
                  className="text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Level:
                </label>
                <select
                  id="home-level-select"
                  value={level}
                  onChange={(e) => onChangeLevel(e.target.value as ProficiencyLevel)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  · {getSupportTierLabel(targetLang.supportTier)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('chat')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>AI Chat</span>
                </button>
                <button
                  type="button"
                  data-testid="home-start-speaking-btn"
                  onClick={() => onNavigate('speaking')}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Start Speaking</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right visual: Live Articulated 2.5D Robot Tutor Stage + Interactive Expression Demo */}
        <div className="flex flex-col gap-3 lg:col-span-6">
          <RobotTutorStage
            tutorState={previewState}
            visemesRef={previewVisemesRef}
            isAudioSpeaking={previewAudioSpeaking}
            targetLangName={targetLang.name}
            compact
            onStartSpeaking={() => onNavigate('speaking')}
          />
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Preview tutor expressions">
            <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Preview reaction:
            </span>
            {ALL_ROBOT_TUTOR_STATES.map((st) => {
              const active = previewState === st;
              return (
                <button
                  key={st}
                  type="button"
                  data-testid={`home-robot-state-${st}`}
                  onClick={() => triggerPreviewState(st)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {PREVIEW_LABELS[st]}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Truthful 4-Column Activity Strip */}
      <section
        aria-label="Your real learning activity"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {[
          {
            label: 'Active streak',
            value: `${streakDays} ${streakDays === 1 ? 'day' : 'days'}`,
            sub: streakDays === 0 ? 'Complete 1 turn today to start' : 'Consecutive recorded days',
          },
          {
            label: 'Spoken today',
            value: `${todaySpeakingMinutes.toFixed(1)} min`,
            sub: `Daily goal: ${profile.dailyGoalMinutes} min`,
          },
          {
            label: 'Saved vocabulary',
            value: `${savedVocabCount}`,
            sub: savedVocabCount === 0 ? 'Save words from any session' : 'Ready for flashcards & quiz',
          },
          {
            label: 'Grammar completed',
            value: `${grammarCompletedCount}`,
            sub: 'Exercises answered in studio',
          },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#111827]"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
            <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {stat.value}
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{stat.sub}</p>
          </div>
        ))}
      </section>

      {/* Practice Studios Grid */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Practice studios
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            All modules unlocked · no subscription required
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              view: 'chat' as NavView,
              icon: MessageSquare,
              title: 'AI Language Chat',
              desc: 'Text tutoring, rewrites, translations, and idiom breakdowns.',
            },
            {
              view: 'global-chat' as NavView,
              icon: Video,
              title: 'Global Live Chat & Video',
              desc: 'Real-time learner rooms, safety controls, and 1:1 or group video calls.',
            },
            {
              view: 'pronunciation' as NavView,
              icon: Volume2,
              title: 'Pronunciation Coach',
              desc: 'Exact word alignment & phonetic articulation coaching.',
            },
            {
              view: 'grammar' as NavView,
              icon: BookOpen,
              title: 'Grammar Studio',
              desc: `12 core topics explained clearly in ${nativeLang.name}.`,
            },
            {
              view: 'vocabulary' as NavView,
              icon: Layers,
              title: 'Vocabulary Builder',
              desc: 'Daily packs, spaced flashcards, audio playback, and quizzes.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.view}
                type="button"
                onClick={() => onNavigate(item.view)}
                className="group flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-blue-700"
              >
                <div className="space-y-2">
                  <Icon className="h-5 w-5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {item.desc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 group-hover:underline dark:text-blue-400">
                  <span>Open</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Featured Real-Life Scenarios */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Featured real-life scenarios
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('scenarios')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Browse all {SCENARIOS.length} scenarios</span>
          </button>
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          {featuredScenarios.map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => onStartScenario(sc)}
              className="group relative flex h-56 flex-col justify-end overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 text-left dark:border-slate-800"
            >
              {sc.imageUrl && (
                <img
                  src={sc.imageUrl}
                  alt={sc.title}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/10" />
              <div className="relative z-10 p-5 text-white">
                <p className="text-xs text-slate-200">
                  {sc.category} · {sc.recommendedLevel}
                </p>
                <h3 className="mt-1 font-display text-lg font-semibold">{sc.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-slate-200/90">{sc.summary}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Recent Real Sessions */}
      {recentSessions.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              Recent speaking sessions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('progress')}
              className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              View full progress
            </button>
          </div>
          <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#111827]">
            {recentSessions.slice(0, 3).map((sess) => (
              <div
                key={sess.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {sess.scenarioTitle}
                  </p>
                  <p className="mt-0.5 truncate text-slate-500 dark:text-slate-400">
                    {sess.preview}
                  </p>
                </div>
                <div className="flex items-center gap-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>{sess.turnCount} turns</span>
                  <span aria-hidden="true">·</span>
                  <span>{Math.max(1, Math.round(sess.durationSeconds / 60))}m</span>
                  <span aria-hidden="true">·</span>
                  <span>{new Date(sess.endedAt).toLocaleDateString()}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Subtle Platform Attribution Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <span>Built by Sajid Khan · Free multilingual speaking education</span>
        <button
          type="button"
          onClick={() => onNavigate('about')}
          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
        >
          About &amp; Official Social Links
        </button>
      </footer>
    </div>
  );
}

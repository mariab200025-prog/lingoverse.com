import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Compass,
  Cpu,
  Home,
  Info,
  Layers,
  Loader2,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  Settings,
  Sun,
  User,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { getLanguageByCode } from './data/languages';
import { SCENARIOS } from './data/scenarios';
import {
  fetchAuthSession,
  fetchServerHealth,
  setActiveAiRouting,
  type GeneratedVocabWord,
} from './services/apiClient';
import {
  calculateLearningStreak,
  formatLocalDateKey,
  nextMasteryLevel,
  summarizeRecurringMistakes,
} from './utils/progressStats';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IncomingCallBanner } from './components/IncomingCallBanner';
import { LiveSpeakingRoom } from './components/LiveSpeakingRoom';
import { useGlobalChatAndCalls } from './hooks/useGlobalChatAndCalls';

const LanguageSelectorModal = lazy(() =>
  import('./components/LanguageSelectorModal').then((m) => ({
    default: m.LanguageSelectorModal,
  }))
);

const HomeView = lazy(() =>
  import('./components/HomeView').then((m) => ({ default: m.HomeView }))
);
const ChatView = lazy(() =>
  import('./components/ChatView').then((m) => ({ default: m.ChatView }))
);
const GlobalChatView = lazy(() =>
  import('./components/GlobalChatView').then((m) => ({ default: m.GlobalChatView }))
);
const PronunciationCoachView = lazy(() =>
  import('./components/PronunciationCoachView').then((m) => ({
    default: m.PronunciationCoachView,
  }))
);
const ScenariosView = lazy(() =>
  import('./components/ScenariosView').then((m) => ({ default: m.ScenariosView }))
);
const GrammarView = lazy(() =>
  import('./components/GrammarView').then((m) => ({ default: m.GrammarView }))
);
const VocabularyView = lazy(() =>
  import('./components/VocabularyView').then((m) => ({ default: m.VocabularyView }))
);
const ProgressView = lazy(() =>
  import('./components/ProgressView').then((m) => ({ default: m.ProgressView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const AiProviderSettingsView = lazy(() =>
  import('./components/AiProviderSettingsView').then((m) => ({
    default: m.AiProviderSettingsView,
  }))
);
const AboutView = lazy(() =>
  import('./components/AboutView').then((m) => ({ default: m.AboutView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
import type {
  ActivityEvent,
  AuthUserSummary,
  ChatMessage,
  MistakeLogEntry,
  NavView,
  ProficiencyLevel,
  SavedVocabItem,
  ScenarioConfig,
  ServerHealth,
  SpeakingMessage,
  SpeakingSessionRecord,
  UserProfile,
  UserProvidersSnapshot,
  VocabSuggestion,
  VoiceSettings,
} from './types';

const STORAGE_KEY = 'lingoworld_ai_state_v1';

interface PersistedState {
  isDark: boolean;
  isSignedIn: boolean;
  profile: UserProfile;
  settings: VoiceSettings;
  speakingMessages: SpeakingMessage[];
  speakingSessions: SpeakingSessionRecord[];
  chatMessages: ChatMessage[];
  savedWords: SavedVocabItem[];
  mistakes: MistakeLogEntry[];
  completedGrammarTopics: string[];
  activityByDate: Record<string, ActivityEvent>;
}

const DEFAULT_PROFILE: UserProfile = {
  id: 'guest-learner',
  name: 'Guest Learner',
  email: '',
  bio: '',
  createdAt: new Date().toISOString(),
  dailyGoalMinutes: 15,
  nativeLangCode: 'en',
  targetLangCode: 'es',
  level: 'Beginner',
};

const DEFAULT_SETTINGS: VoiceSettings = {
  ttsEngine: 'gemini-stream',
  sttEngine: 'auto',
  voiceName: 'Kore',
  pace: 'normal',
  autoPlayAudio: true,
  handsFreeAutoResume: true,
  vadThreshold: 0.028,
  silenceAutoSendMs: 1400,
  showTranslations: true,
  showTransliterations: true,
  selectedMicDeviceId: 'default',
  stageMode: 'robot',
  aiProvider: 'auto',
  aiModel: '',
  autoFallbackProvider: true,
};

function sanitizeStageMode(raw: unknown): 'robot' | 'orb' {
  return raw === 'orb' ? 'orb' : 'robot';
}

function loadInitialState(): PersistedState {
  if (typeof window === 'undefined') {
    return {
      isDark: false,
      isSignedIn: false,
      profile: DEFAULT_PROFILE,
      settings: DEFAULT_SETTINGS,
      speakingMessages: [],
      speakingSessions: [],
      chatMessages: [],
      savedWords: [],
      mistakes: [],
      completedGrammarTopics: [],
      activityByDate: {},
    };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const rawSettings = (parsed.settings ?? {}) as Partial<VoiceSettings> & {
      customAvatarUrl?: string;
    };
    return {
      isDark: Boolean(parsed.isDark),
      isSignedIn: false,
      profile: { ...DEFAULT_PROFILE, ...(parsed.profile ?? {}) },
      settings: {
        ...DEFAULT_SETTINGS,
        ...rawSettings,
        stageMode: sanitizeStageMode(rawSettings.stageMode),
      },
      speakingMessages: Array.isArray(parsed.speakingMessages)
        ? parsed.speakingMessages.slice(-80)
        : [],
      speakingSessions: Array.isArray(parsed.speakingSessions)
        ? parsed.speakingSessions.slice(-50)
        : [],
      chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages.slice(-80) : [],
      savedWords: Array.isArray(parsed.savedWords) ? parsed.savedWords : [],
      mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes.slice(-120) : [],
      completedGrammarTopics: Array.isArray(parsed.completedGrammarTopics)
        ? parsed.completedGrammarTopics
        : [],
      activityByDate:
        parsed.activityByDate && typeof parsed.activityByDate === 'object'
          ? parsed.activityByDate
          : {},
    };
  } catch {
    return {
      isDark: false,
      isSignedIn: false,
      profile: DEFAULT_PROFILE,
      settings: DEFAULT_SETTINGS,
      speakingMessages: [],
      speakingSessions: [],
      chatMessages: [],
      savedWords: [],
      mistakes: [],
      completedGrammarTopics: [],
      activityByDate: {},
    };
  }
}

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'speaking', label: 'AI Speaking', icon: Mic },
  { id: 'chat', label: 'AI Chat', icon: MessageSquare },
  { id: 'global-chat', label: 'Global Live Chat', icon: Users },
  { id: 'pronunciation', label: 'Pronunciation Coach', icon: Volume2 },
  { id: 'scenarios', label: 'Conversation Practice', icon: Compass },
  { id: 'grammar', label: 'Grammar', icon: BookOpen },
  { id: 'vocabulary', label: 'Vocabulary', icon: Layers },
  { id: 'progress', label: 'My Progress', icon: BarChart3 },
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'ai-providers', label: 'AI Provider & Model Settings', icon: Cpu },
  { id: 'about', label: 'About', icon: Info },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const VIEW_TITLES: Record<NavView, string> = {
  home: 'Home',
  speaking: 'Live Speaking Room',
  chat: 'AI Chat',
  'global-chat': 'Global Live Chat',
  pronunciation: 'Pronunciation Coach',
  scenarios: 'Conversation Practice',
  grammar: 'Grammar Studio',
  vocabulary: 'Vocabulary Builder',
  progress: 'My Progress',
  profile: 'Profile & Account',
  'ai-providers': 'AI Provider & Model Settings',
  about: 'About LingoWorld AI',
  settings: 'Settings',
};

function getInitialView(): NavView {
  if (typeof window === 'undefined') return 'home';
  const param = new URLSearchParams(window.location.search).get('view') as NavView | null;
  if (param && NAV_ITEMS.some((i) => i.id === param)) return param;
  return 'home';
}

function LingoWorldShell() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [vaultSnapshot, setVaultSnapshot] = useState<UserProvidersSnapshot | null>(null);
  const [activeView, setActiveView] = useState<NavView>(getInitialView);
  const [activeScenario, setActiveScenario] = useState<ScenarioConfig>(SCENARIOS[0]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<'native' | 'target' | null>(null);
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);
  const [pronunciationHandoff, setPronunciationHandoff] = useState<string | null>(null);

  const navigateToGlobalChat = useCallback(() => {
    setActiveView('global-chat');
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const globalChat = useGlobalChatAndCalls({
    isSignedIn: state.isSignedIn,
    authUser,
    onNavigateToGlobalChat: navigateToGlobalChat,
  });

  // Sync Tailwind v4 class-based dark mode on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (state.isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.isDark]);

  // Persist user state locally (debounced + flushed on tab hide/unload so turns never block main thread)
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const lastSavedStateRef = useRef(state);

  useEffect(() => {
    if (lastSavedStateRef.current === state) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStateRef.current));
        lastSavedStateRef.current = latestStateRef.current;
      } catch {
        // Ignore quota errors on private browsing
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    const flushState = () => {
      if (lastSavedStateRef.current === latestStateRef.current) return;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestStateRef.current));
        lastSavedStateRef.current = latestStateRef.current;
      } catch {
        // Ignore quota errors
      }
    };
    window.addEventListener('pagehide', flushState);
    window.addEventListener('beforeunload', flushState);
    return () => {
      window.removeEventListener('pagehide', flushState);
      window.removeEventListener('beforeunload', flushState);
      flushState();
    };
  }, []);

  // Let the server-side API Management Center be the single source of truth for provider routing
  useEffect(() => {
    setActiveAiRouting({
      provider: 'auto',
      model: '',
      autoFallback: true,
    });
  }, []);

  const refreshServerHealth = useCallback(async () => {
    try {
      const h = await fetchServerHealth();
      setServerHealth(h);
      setActiveAiRouting({
        provider: 'auto',
        model: '',
        autoFallback: h.autoFallback !== false,
      });
    } catch {
      // Non-fatal if server health check briefly unreachable
    }
  }, []);

  // Load authenticated user session & server AI provider readiness cleanly on mount
  useEffect(() => {
    let active = true;
    fetchAuthSession()
      .then((res) => {
        if (!active) return;
        setAuthUser(res.authenticated ? res.user : null);
        setVaultSnapshot(res.snapshot ?? null);
        setState((prev) => ({
          ...prev,
          isSignedIn: Boolean(res.authenticated && res.user),
          profile:
            res.authenticated && res.user
              ? {
                  ...prev.profile,
                  id: res.user.id,
                  name: res.user.name,
                  email: res.user.email,
                  createdAt: res.user.createdAt,
                  nativeLangCode: res.user.nativeLangCode || prev.profile.nativeLangCode,
                  targetLangCode: res.user.targetLangCode || prev.profile.targetLangCode,
                  level: (res.user.level as ProficiencyLevel) || prev.profile.level,
                }
              : prev.profile,
        }));
      })
      .catch(() => {
        // Non-fatal if auth endpoint temporarily unreachable
      });

    fetchServerHealth()
      .then((h) => {
        if (active) setServerHealth(h);
      })
      .catch(() => {
        // Non-fatal if server health check briefly unreachable
      });

    return () => {
      active = false;
    };
  }, []);

  const handleAuthSessionChanged = useCallback(
    (user: AuthUserSummary | null, snapshot: UserProvidersSnapshot) => {
      setAuthUser(user);
      setVaultSnapshot(snapshot);
      setState((prev) => ({
        ...prev,
        isSignedIn: Boolean(user),
        profile: user
          ? {
              ...prev.profile,
              id: user.id,
              name: user.name,
              email: user.email,
              createdAt: user.createdAt,
              nativeLangCode: user.nativeLangCode || prev.profile.nativeLangCode,
              targetLangCode: user.targetLangCode || prev.profile.targetLangCode,
              level: (user.level as ProficiencyLevel) || prev.profile.level,
            }
          : {
              ...DEFAULT_PROFILE,
              nativeLangCode: prev.profile.nativeLangCode,
              targetLangCode: prev.profile.targetLangCode,
              level: prev.profile.level,
            },
      }));
      void refreshServerHealth();
    },
    [refreshServerHealth]
  );

  const nativeLang = useMemo(
    () => getLanguageByCode(state.profile.nativeLangCode),
    [state.profile.nativeLangCode]
  );
  const targetLang = useMemo(
    () => getLanguageByCode(state.profile.targetLangCode),
    [state.profile.targetLangCode]
  );

  const savedWordsSet = useMemo(
    () =>
      new Set(
        state.savedWords
          .filter((w) => w.targetLangCode === targetLang.code)
          .map((w) => w.word.toLowerCase())
      ),
    [state.savedWords, targetLang.code]
  );

  const recurringMistakeCategories = useMemo(
    () =>
      summarizeRecurringMistakes(state.mistakes, targetLang.code)
        .slice(0, 4)
        .map((m) => m.category),
    [state.mistakes, targetLang.code]
  );

  const bumpTodayActivity = useCallback(
    (updater: (entry: ActivityEvent) => ActivityEvent) => {
      const key = formatLocalDateKey();
      setState((prev) => {
        const existing: ActivityEvent = prev.activityByDate[key] ?? {
          date: key,
          speakingTurns: 0,
          speakingSeconds: 0,
          chatMessages: 0,
          pronunciationAttempts: 0,
          grammarCompleted: 0,
          vocabReviewed: 0,
        };
        return {
          ...prev,
          activityByDate: {
            ...prev.activityByDate,
            [key]: updater(existing),
          },
        };
      });
    },
    []
  );

  const handleUpdateProfile = useCallback((patch: Partial<UserProfile>) => {
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...patch },
    }));
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<VoiceSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleSwapLanguages = useCallback(() => {
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        nativeLangCode: prev.profile.targetLangCode,
        targetLangCode: prev.profile.nativeLangCode,
      },
    }));
  }, []);

  const handleSaveVocabSuggestion = useCallback(
    (item: VocabSuggestion) => {
      const clean = item.word.trim();
      if (!clean) return;
      setState((prev) => {
        const exists = prev.savedWords.some(
          (w) =>
            w.targetLangCode === prev.profile.targetLangCode &&
            w.word.toLowerCase() === clean.toLowerCase()
        );
        if (exists) return prev;
        const nextItem: SavedVocabItem = {
          id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          word: clean,
          pronunciation: item.pronunciation || '',
          partOfSpeech: '',
          meaning: item.meaning || '',
          example: '',
          exampleTranslation: '',
          synonyms: [],
          antonyms: [],
          targetLangCode: prev.profile.targetLangCode,
          savedAt: new Date().toISOString(),
          reviewCount: 0,
          masteryLevel: 0,
        };
        return { ...prev, savedWords: [nextItem, ...prev.savedWords] };
      });
    },
    []
  );

  const handleSaveFullVocab = useCallback((item: GeneratedVocabWord) => {
    setState((prev) => {
      const exists = prev.savedWords.some(
        (w) =>
          w.targetLangCode === prev.profile.targetLangCode &&
          w.word.toLowerCase() === item.word.toLowerCase()
      );
      if (exists) return prev;
      const nextItem: SavedVocabItem = {
        id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        word: item.word,
        pronunciation: item.pronunciation,
        partOfSpeech: item.partOfSpeech,
        meaning: item.meaning,
        example: item.example,
        exampleTranslation: item.exampleTranslation,
        synonyms: item.synonyms ?? [],
        antonyms: item.antonyms ?? [],
        targetLangCode: prev.profile.targetLangCode,
        savedAt: new Date().toISOString(),
        reviewCount: 0,
        masteryLevel: 0,
      };
      return { ...prev, savedWords: [nextItem, ...prev.savedWords] };
    });
  }, []);

  const handleRecordSpeakingTurn = useCallback(
    (
      secondsDelta: number,
      correction?: { category: string; original: string; corrected: string }
    ) => {
      const key = formatLocalDateKey();
      setState((prev) => {
        const existing: ActivityEvent = prev.activityByDate[key] ?? {
          date: key,
          speakingTurns: 0,
          speakingSeconds: 0,
          chatMessages: 0,
          pronunciationAttempts: 0,
          grammarCompleted: 0,
          vocabReviewed: 0,
        };
        const nextMistakes = correction
          ? [
              {
                category: correction.category,
                original: correction.original,
                corrected: correction.corrected,
                targetLangCode: prev.profile.targetLangCode,
                timestamp: new Date().toISOString(),
              },
              ...prev.mistakes,
            ].slice(0, 120)
          : prev.mistakes;

        return {
          ...prev,
          mistakes: nextMistakes,
          activityByDate: {
            ...prev.activityByDate,
            [key]: {
              ...existing,
              speakingTurns: existing.speakingTurns + 1,
              speakingSeconds: existing.speakingSeconds + secondsDelta,
            },
          },
        };
      });
    },
    []
  );

  const handleEndSpeakingSession = useCallback(
    (durationSeconds: number) => {
      setState((prev) => {
        if (prev.speakingMessages.length === 0) return prev;
        const firstUser = prev.speakingMessages.find((m) => m.role === 'user');
        const firstAny = prev.speakingMessages[0];
        const correctionsCount = prev.speakingMessages.filter((m) => m.hasCorrection).length;
        const record: SpeakingSessionRecord = {
          id: `sess-${Date.now()}`,
          startedAt: firstAny.timestamp,
          endedAt: new Date().toISOString(),
          targetLangCode: prev.profile.targetLangCode,
          nativeLangCode: prev.profile.nativeLangCode,
          level: prev.profile.level,
          scenarioTitle: activeScenario.title,
          turnCount: prev.speakingMessages.length,
          correctionsCount,
          durationSeconds: Math.max(durationSeconds, prev.speakingMessages.length * 12),
          preview: (firstUser?.text || firstAny.text).slice(0, 110),
        };
        return {
          ...prev,
          speakingMessages: [],
          speakingSessions: [record, ...prev.speakingSessions].slice(0, 50),
        };
      });
    },
    [activeScenario.title]
  );

  const handleStartScenario = useCallback((scenario: ScenarioConfig) => {
    setActiveScenario(scenario);
    setState((prev) => ({ ...prev, speakingMessages: [] }));
    setActiveView('speaking');
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handlePracticePronunciation = useCallback((sentence: string) => {
    setPronunciationHandoff(sentence);
    setActiveView('pronunciation');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleExportData = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'LingoWorld AI',
      profile: state.profile,
      savedWords: state.savedWords,
      speakingSessions: state.speakingSessions,
      mistakes: state.mistakes,
      completedGrammarTopics: state.completedGrammarTopics,
      activityByDate: state.activityByDate,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lingoworld-ai-export-${formatLocalDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [state]);

  const handleResetAllData = useCallback(() => {
    setState((prev) => ({
      ...prev,
      speakingMessages: [],
      speakingSessions: [],
      chatMessages: [],
      savedWords: [],
      mistakes: [],
      completedGrammarTopics: [],
      activityByDate: {},
    }));
  }, []);

  const streakDays = useMemo(
    () => calculateLearningStreak(state.activityByDate),
    [state.activityByDate]
  );
  const todayKey = formatLocalDateKey();
  const todaySpeakingMinutes = state.activityByDate[todayKey]
    ? Math.round((state.activityByDate[todayKey].speakingSeconds / 60) * 10) / 10
    : 0;
  const totalGrammarAnswered = useMemo(
    () => Object.values(state.activityByDate).reduce((sum, e) => sum + e.grammarCompleted, 0),
    [state.activityByDate]
  );

  const selectNav = useCallback((view: NavView) => {
    setActiveView(view);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleOpenNativePicker = useCallback(() => setPickerTarget('native'), []);
  const handleOpenTargetPicker = useCallback(() => setPickerTarget('target'), []);
  const handleClosePicker = useCallback(() => setPickerTarget(null), []);
  const handleChangeLevel = useCallback(
    (lvl: ProficiencyLevel) => handleUpdateProfile({ level: lvl }),
    [handleUpdateProfile]
  );
  const handleClearScenario = useCallback(() => setActiveScenario(SCENARIOS[0]), []);
  const handleSpeakingMessagesChange = useCallback(
    (updater: (prev: SpeakingMessage[]) => SpeakingMessage[]) =>
      setState((prev) => ({
        ...prev,
        speakingMessages: updater(prev.speakingMessages).slice(-80),
      })),
    []
  );
  const handleChatMessagesChange = useCallback(
    (updater: (prev: ChatMessage[]) => ChatMessage[]) =>
      setState((prev) => ({
        ...prev,
        chatMessages: updater(prev.chatMessages).slice(-80),
      })),
    []
  );
  const handleRecordChatMessage = useCallback(
    () => bumpTodayActivity((e) => ({ ...e, chatMessages: e.chatMessages + 1 })),
    [bumpTodayActivity]
  );
  const handleToggleTheme = useCallback(
    (dark: boolean) => setState((prev) => ({ ...prev, isDark: dark })),
    []
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F6F8FA] text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100">
      {/* Desktop Sidebar Navigation (248px fixed width) */}
      <aside
        aria-label="Main navigation"
        className="sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col justify-between overflow-y-auto border-r border-slate-200 bg-white lg:flex dark:border-slate-800 dark:bg-[#0F1624]"
      >
        <div className="flex flex-col gap-6 p-4">
          {/* Clean Brand Wordmark (single element, no badge clutter) */}
          <button
            type="button"
            onClick={() => selectNav('home')}
            className="flex items-center gap-2.5 px-2.5 pt-1 text-left whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white dark:bg-blue-600">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 12h2M9 7v10M12 4v16M15 8v8M18 12h2" />
              </svg>
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              LingoWorld AI
            </span>
          </button>

          {/* Primary 10-destination Sidebar List */}
          <nav className="flex flex-col gap-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => selectNav(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-blue-700 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Quiet Sidebar Footer: Active language pair shortcut */}
        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setPickerTarget('target')}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left transition-colors hover:border-slate-300 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
          >
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Active target</p>
            <p className="mt-0.5 truncate text-xs font-semibold text-slate-900 dark:text-white">
              {targetLang.name} · {state.profile.level}
            </p>
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col justify-between bg-white p-4 shadow-xl dark:bg-[#0F1624]">
            <div className="space-y-4">
              <div className="flex items-center justify-between px-2">
                <span className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  LingoWorld AI
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex flex-col gap-0.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectNav(item.id)}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${
                        active
                          ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <p className="px-3 text-[11px] text-slate-500 dark:text-slate-400">
              {nativeLang.name} → {targetLang.name}
            </p>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact single-row Top Bar (SaaS Workspace Contract: Breadcrumb/Title — Right single action + theme icon) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-[#0F1624]">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="truncate font-display text-sm font-semibold text-slate-900 sm:text-base dark:text-white">
              {VIEW_TITLES[activeView]}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, isDark: !prev.isDark }))}
              aria-label={state.isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              {state.isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {activeView !== 'speaking' && (
              <button
                type="button"
                onClick={() => selectNav('speaking')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>Live Room</span>
              </button>
            )}
          </div>
        </header>

        {/* Active Route Viewport */}
        <main className="flex-1 min-h-0 px-4 py-5 sm:px-6">
          {activeView === 'speaking' && (
            <LiveSpeakingRoom
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              activeScenario={activeScenario}
              settings={state.settings}
              messages={state.speakingMessages}
              isDark={state.isDark}
              isSignedIn={state.isSignedIn}
              serverHealth={serverHealth}
              recurringMistakeCategories={recurringMistakeCategories}
              savedWordsSet={savedWordsSet}
              onChangeLevel={handleChangeLevel}
              onOpenNativePicker={handleOpenNativePicker}
              onOpenTargetPicker={handleOpenTargetPicker}
              onSwapLanguages={handleSwapLanguages}
              onClearScenario={handleClearScenario}
              onUpdateSettings={handleUpdateSettings}
              onMessagesChange={handleSpeakingMessagesChange}
              onRecordSpeakingTurn={handleRecordSpeakingTurn}
              onEndSession={handleEndSpeakingSession}
              onSaveVocab={handleSaveVocabSuggestion}
              onPracticePronunciation={handlePracticePronunciation}
              onNavigate={selectNav}
            />
          )}

          <Suspense
            fallback={
              <div className="flex min-h-[320px] items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading workspace...</span>
              </div>
            }
          >
          {activeView === 'home' && (
            <HomeView
              profile={state.profile}
              isSignedIn={state.isSignedIn}
              hasConfiguredProvider={Boolean(
                vaultSnapshot?.anyProviderConfigured || serverHealth?.anyProviderConfigured
              )}
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              streakDays={streakDays}
              todaySpeakingMinutes={todaySpeakingMinutes}
              savedVocabCount={state.savedWords.length}
              grammarCompletedCount={totalGrammarAnswered}
              recentSessions={state.speakingSessions}
              onNavigate={selectNav}
              onStartScenario={handleStartScenario}
              onOpenNativePicker={handleOpenNativePicker}
              onOpenTargetPicker={handleOpenTargetPicker}
              onSwapLanguages={handleSwapLanguages}
              onChangeLevel={handleChangeLevel}
            />
          )}

          {activeView === 'chat' && (
            <ChatView
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              settings={state.settings}
              messages={state.chatMessages}
              savedWordsSet={savedWordsSet}
              onMessagesChange={handleChatMessagesChange}
              onRecordChatMessage={handleRecordChatMessage}
              onSaveVocab={handleSaveVocabSuggestion}
              onPracticePronunciation={handlePracticePronunciation}
              onNavigate={selectNav}
            />
          )}

          {activeView === 'global-chat' && (
            <GlobalChatView
              isSignedIn={state.isSignedIn}
              authUser={authUser}
              loading={globalChat.loading}
              wsStatus={globalChat.wsStatus}
              rooms={globalChat.rooms}
              learners={globalChat.learners}
              onlineUserIds={globalChat.onlineUserIds}
              safety={globalChat.safety}
              messagesByChannel={globalChat.messagesByChannel}
              groupVideoParticipants={globalChat.groupVideoParticipants}
              incomingCall={globalChat.incomingCall}
              outgoingCall={globalChat.outgoingCall}
              activeMedia={globalChat.activeMedia}
              callPhase={globalChat.callPhase}
              callStatusDetail={globalChat.callStatusDetail}
              callError={globalChat.callError}
              localStream={globalChat.localStream}
              remoteTiles={globalChat.remoteTiles}
              isMicMuted={globalChat.isMicMuted}
              isCameraOn={globalChat.isCameraOn}
              audioOnlyFallback={globalChat.audioOnlyFallback}
              actionNotice={globalChat.actionNotice}
              onClearActionNotice={globalChat.clearActionNotice}
              onClearCallError={globalChat.clearCallError}
              onNavigate={selectNav}
              onLoadChannelHistory={globalChat.loadChannelHistory}
              onSendMessage={globalChat.sendMessage}
              onSaveSafety={globalChat.saveSafety}
              onConnectionAction={globalChat.handleConnection}
              onBlockLearner={globalChat.handleBlock}
              onReportLearner={globalChat.handleReport}
              onInvitePrivateCall={globalChat.startPrivateCallInvite}
              onCancelOutgoingCall={globalChat.cancelOutgoingCall}
              onAcceptIncomingCall={globalChat.acceptIncomingCall}
              onDeclineIncomingCall={globalChat.declineIncomingCall}
              onEndActivePrivateCall={globalChat.endActivePrivateCall}
              onJoinGroupRoomVideo={globalChat.joinGroupRoomVideo}
              onLeaveGroupVideoRoom={globalChat.leaveGroupVideoRoom}
              onToggleMicMute={globalChat.toggleMicMute}
              onToggleCamera={globalChat.toggleCamera}
            />
          )}

          {activeView === 'pronunciation' && (
            <PronunciationCoachView
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              settings={state.settings}
              initialCustomSentence={pronunciationHandoff}
              onClearInitialSentence={() => setPronunciationHandoff(null)}
              onRecordAttempt={() =>
                bumpTodayActivity((e) => ({
                  ...e,
                  pronunciationAttempts: e.pronunciationAttempts + 1,
                }))
              }
              onNavigate={selectNav}
            />
          )}

          {activeView === 'scenarios' && (
            <ScenariosView
              targetLang={targetLang}
              activeScenarioId={activeScenario.id}
              onStartScenario={handleStartScenario}
            />
          )}

          {activeView === 'grammar' && (
            <GrammarView
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              settings={state.settings}
              completedTopicIds={state.completedGrammarTopics}
              onCompleteExercise={(topicId) => {
                const key = formatLocalDateKey();
                setState((prev) => {
                  const existing: ActivityEvent = prev.activityByDate[key] ?? {
                    date: key,
                    speakingTurns: 0,
                    speakingSeconds: 0,
                    chatMessages: 0,
                    pronunciationAttempts: 0,
                    grammarCompleted: 0,
                    vocabReviewed: 0,
                  };
                  const topics = prev.completedGrammarTopics.includes(topicId)
                    ? prev.completedGrammarTopics
                    : [...prev.completedGrammarTopics, topicId];
                  return {
                    ...prev,
                    completedGrammarTopics: topics,
                    activityByDate: {
                      ...prev.activityByDate,
                      [key]: { ...existing, grammarCompleted: existing.grammarCompleted + 1 },
                    },
                  };
                });
              }}
            />
          )}

          {activeView === 'vocabulary' && (
            <VocabularyView
              nativeLang={nativeLang}
              targetLang={targetLang}
              level={state.profile.level}
              settings={state.settings}
              savedWords={state.savedWords}
              onSaveFullWord={handleSaveFullVocab}
              onDeleteWord={(id) =>
                setState((prev) => ({
                  ...prev,
                  savedWords: prev.savedWords.filter((w) => w.id !== id),
                }))
              }
              onReviewWord={(id, outcome) => {
                const key = formatLocalDateKey();
                setState((prev) => {
                  const existing: ActivityEvent = prev.activityByDate[key] ?? {
                    date: key,
                    speakingTurns: 0,
                    speakingSeconds: 0,
                    chatMessages: 0,
                    pronunciationAttempts: 0,
                    grammarCompleted: 0,
                    vocabReviewed: 0,
                  };
                  return {
                    ...prev,
                    savedWords: prev.savedWords.map((w) =>
                      w.id === id
                        ? {
                            ...w,
                            reviewCount: w.reviewCount + 1,
                            masteryLevel: nextMasteryLevel(w.masteryLevel, outcome),
                            lastReviewedAt: new Date().toISOString(),
                          }
                        : w
                    ),
                    activityByDate: {
                      ...prev.activityByDate,
                      [key]: { ...existing, vocabReviewed: existing.vocabReviewed + 1 },
                    },
                  };
                });
              }}
              onNavigate={selectNav}
            />
          )}

          {activeView === 'progress' && (
            <ProgressView
              profile={state.profile}
              targetLang={targetLang}
              activityByDate={state.activityByDate}
              sessions={state.speakingSessions}
              savedWords={state.savedWords}
              mistakes={state.mistakes}
              completedGrammarTopics={state.completedGrammarTopics}
              onNavigate={selectNav}
              onPracticeCorrection={handlePracticePronunciation}
            />
          )}

          {activeView === 'profile' && (
            <ProfileView
              profile={state.profile}
              isSignedIn={state.isSignedIn}
              authUser={authUser}
              nativeLang={nativeLang}
              targetLang={targetLang}
              onUpdateProfile={handleUpdateProfile}
              onAuthSessionChanged={handleAuthSessionChanged}
              onOpenNativePicker={() => setPickerTarget('native')}
              onOpenTargetPicker={() => setPickerTarget('target')}
              onNavigate={selectNav}
            />
          )}

          {activeView === 'ai-providers' && (
            <AiProviderSettingsView
              isSignedIn={state.isSignedIn}
              authUser={authUser}
              onNavigate={selectNav}
              onServerConfigChanged={refreshServerHealth}
            />
          )}

          {activeView === 'about' && <AboutView onNavigate={selectNav} />}

          {activeView === 'settings' && (
            <SettingsView
              isDark={state.isDark}
              targetLang={targetLang}
              settings={state.settings}
              onToggleTheme={handleToggleTheme}
              onUpdateSettings={handleUpdateSettings}
              onExportData={handleExportData}
              onResetAllData={handleResetAllData}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Shared Searchable Language Selector Modal (lazy-loaded only when opened) */}
      {pickerTarget !== null && (
        <Suspense fallback={null}>
          <LanguageSelectorModal
            open
            title={
              pickerTarget === 'native'
                ? 'Choose your native language'
                : 'Choose the language you want to learn'
            }
            selectedCode={
              pickerTarget === 'native'
                ? state.profile.nativeLangCode
                : state.profile.targetLangCode
            }
            onSelect={(lang) => {
              if (pickerTarget === 'native') {
                handleUpdateProfile({ nativeLangCode: lang.code });
              } else if (pickerTarget === 'target') {
                handleUpdateProfile({ targetLangCode: lang.code });
              }
            }}
            onClose={handleClosePicker}
          />
        </Suspense>
      )}

      {state.isSignedIn && (
        <IncomingCallBanner
          incomingCall={globalChat.incomingCall}
          outgoingCall={globalChat.outgoingCall}
          onAccept={() => void globalChat.acceptIncomingCall()}
          onDecline={() => void globalChat.declineIncomingCall()}
          onCancelOutgoing={() => void globalChat.cancelOutgoingCall()}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LingoWorldShell />
    </ErrorBoundary>
  );
}

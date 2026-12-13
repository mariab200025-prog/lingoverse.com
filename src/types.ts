export type NavView =
  | 'home'
  | 'speaking'
  | 'chat'
  | 'global-chat'
  | 'pronunciation'
  | 'scenarios'
  | 'grammar'
  | 'vocabulary'
  | 'progress'
  | 'profile'
  | 'ai-providers'
  | 'about'
  | 'settings';

export type ProficiencyLevel =
  | 'Beginner'
  | 'Elementary'
  | 'Intermediate'
  | 'Upper Intermediate'
  | 'Advanced';

export type LanguageSupportTier = 'full' | 'partial_speech' | 'text_first';

export type LanguageRegion =
  | 'Europe'
  | 'Asia'
  | 'Middle East'
  | 'Africa'
  | 'Americas'
  | 'Oceania';

export interface LanguageConfig {
  code: string;
  bcp47: string;
  name: string;
  nativeName: string;
  script: string;
  dir: 'ltr' | 'rtl';
  region: LanguageRegion;
  supportTier: LanguageSupportTier;
  sampleGreeting?: string;
}

export type TtsEngineMode = 'gemini-stream' | 'gemini-wav' | 'browser';
export type SttEngineMode = 'auto' | 'webspeech' | 'gemini-record';
export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
export type SpeakingPace = 'slow' | 'normal' | 'brisk';

export type TutorExpression =
  | 'friendly'
  | 'explaining'
  | 'encouraging'
  | 'curious'
  | 'thoughtful';

export type TutorAnimationState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'happy'
  | 'correct'
  | 'incorrect'
  | 'explaining'
  | 'greeting'
  | 'goodbye';

export type StageVisualMode = 'robot' | 'orb';

export interface TutorCorrection {
  original: string;
  corrected: string;
  explanation: string;
  additionalExample?: string;
  naturalAlternatives: string[];
  mistakeCategory: string;
}

export interface VocabSuggestion {
  word: string;
  meaning: string;
  pronunciation: string;
}

export interface SpeakingMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  transliteration?: string;
  nativeTranslation?: string;
  hasCorrection?: boolean;
  correction?: TutorCorrection | null;
  tutorExpression?: TutorExpression;
  tutorState?: TutorAnimationState;
  isCorrectAnswer?: boolean | null;
  followUpPrompt?: string;
  suggestedVocab?: VocabSuggestion[];
  sttEngine?: 'webspeech' | 'gemini-transcribe' | 'text';
  sttConfidence?: number | null;
  ttsEngineUsed?: TtsEngineMode | null;
  audioLatencyMs?: number | null;
  providerName?: string;
  modelUsed?: string;
  fellBackFrom?: string;
}

export interface SpeakingSessionRecord {
  id: string;
  startedAt: string;
  endedAt: string;
  targetLangCode: string;
  nativeLangCode: string;
  level: ProficiencyLevel;
  scenarioTitle: string;
  turnCount: number;
  correctionsCount: number;
  durationSeconds: number;
  preview: string;
}

export type ChatMode = 'natural' | 'grammar' | 'rewrite' | 'translate' | 'idiom' | 'vocabulary';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: ChatMode;
  timestamp: string;
  correctedSentence?: string;
  originalSentence?: string;
  explanation?: string;
  additionalExample?: string;
  alternatives?: string[];
  keyWords?: VocabSuggestion[];
  providerUsed?: string;
  providerName?: string;
  modelUsed?: string;
  fellBackFrom?: string;
}

export interface SavedVocabItem {
  id: string;
  word: string;
  pronunciation: string;
  partOfSpeech: string;
  meaning: string;
  example: string;
  exampleTranslation: string;
  synonyms: string[];
  antonyms: string[];
  targetLangCode: string;
  savedAt: string;
  reviewCount: number;
  masteryLevel: 0 | 1 | 2 | 3;
  lastReviewedAt?: string;
}

export interface ScenarioConfig {
  id: string;
  title: string;
  category: 'Social' | 'Travel' | 'Career' | 'Academic' | 'Daily Life';
  recommendedLevel: ProficiencyLevel;
  summary: string;
  aiRole: string;
  learnerGoal: string;
  starterHints: string[];
  imageUrl?: string;
}

export interface ActivityEvent {
  date: string;
  speakingTurns: number;
  speakingSeconds: number;
  chatMessages: number;
  pronunciationAttempts: number;
  grammarCompleted: number;
  vocabReviewed: number;
}

export interface MistakeLogEntry {
  category: string;
  original: string;
  corrected: string;
  targetLangCode: string;
  timestamp: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  bio: string;
  createdAt: string;
  dailyGoalMinutes: number;
  nativeLangCode: string;
  targetLangCode: string;
  level: ProficiencyLevel;
}

export interface AuthUserSummary {
  id: string;
  name: string;
  email: string;
  nativeLangCode: string;
  targetLangCode: string;
  level: string;
  createdAt: string;
}

export type BuiltInProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'mistral'
  | 'nvidia'
  | 'nebius'
  | 'custom'
  | 'local';

export type AiProviderSelection = 'auto' | BuiltInProviderId;

export type ProviderTestState =
  | 'untested'
  | 'not_configured'
  | 'testing'
  | 'connected'
  | 'invalid_key'
  | 'auth_failed'
  | 'model_not_available'
  | 'rate_limited'
  | 'insufficient_quota'
  | 'network_error'
  | 'provider_unavailable';

export interface AiProviderCapabilities {
  chat: boolean;
  tts: boolean;
  transcribe: boolean;
  liveAudio?: boolean;
  supportsModelListing?: boolean;
}

export interface UserProviderPublicView {
  id: BuiltInProviderId;
  name: string;
  shortName: string;
  description: string;
  configured: boolean;
  enabled: boolean;
  maskedKey: string | null;
  selectedModel: string;
  defaultModel: string;
  baseUrl: string;
  allowBaseUrlEdit: boolean;
  apiKeyOptional: boolean;
  keyPrefixHint?: string;
  models: Array<{ id: string; label: string }>;
  capabilities: AiProviderCapabilities;
  lastTestState: ProviderTestState;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
}

export interface UserProvidersSnapshot {
  activeProvider: BuiltInProviderId | null;
  autoFallback: boolean;
  effectiveProviderId: BuiltInProviderId | null;
  effectiveProviderName: string | null;
  effectiveModel: string | null;
  anyProviderConfigured: boolean;
  providers: UserProviderPublicView[];
}

export interface ProviderTestResult {
  ok: boolean;
  configured: boolean;
  state: ProviderTestState;
  stateLabel: string;
  provider: BuiltInProviderId;
  providerName: string;
  model?: string;
  latencyMs?: number;
  status?: number;
  code?: string;
  testedAt?: string;
  message: string;
}

export interface LoadModelsResult {
  ok: boolean;
  provider: BuiltInProviderId;
  source: 'live' | 'catalog';
  models: Array<{ id: string; label: string }>;
  message: string;
  snapshot?: UserProvidersSnapshot;
}

export interface VoiceSettings {
  ttsEngine: TtsEngineMode;
  sttEngine: SttEngineMode;
  voiceName: GeminiVoiceName;
  pace: SpeakingPace;
  autoPlayAudio: boolean;
  handsFreeAutoResume: boolean;
  vadThreshold: number;
  silenceAutoSendMs: number;
  showTranslations: boolean;
  showTransliterations: boolean;
  selectedMicDeviceId: string;
  stageMode: StageVisualMode;
  aiProvider: AiProviderSelection;
  aiModel: string;
  autoFallbackProvider: boolean;
}

export interface ServerHealth {
  ok: boolean;
  authenticated: boolean;
  user: AuthUserSummary | null;
  anyProviderConfigured: boolean;
  activeProvider: BuiltInProviderId | null;
  effectiveProviderId: BuiltInProviderId | null;
  effectiveProviderName: string | null;
  effectiveModel: string | null;
  autoFallback: boolean;
  providers: UserProviderPublicView[];
  models: {
    chat: string;
    tts: string;
    transcribe: string;
  };
  voices: GeminiVoiceName[];
}

export interface GlobalChatRoom {
  id: string;
  name: string;
  topic: string;
  languageLabel: string;
  safetyNote: string;
  conversationName: string;
}

export interface GlobalChatMessage {
  id: string;
  channelType: 'room' | 'dm';
  channelId: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt: string;
}

export interface GlobalLearnerPeer {
  id: string;
  name: string;
  nativeLangCode: string;
  targetLangCode: string;
  level: string;
  online: boolean;
  ageGroup: 'adult' | 'under_18';
  privateCallPolicy: 'connections_only' | 'everyone' | 'nobody';
  connectionStatus: 'none' | 'pending_outgoing' | 'pending_incoming' | 'connected';
  blockedByMe: boolean;
  blockedEitherWay: boolean;
  canPrivateCall: boolean;
  callBlockReason: string | null;
}

export interface ActiveCallSession {
  callId: string;
  callerId: string;
  callerName: string;
  recipientId: string;
  recipientName: string;
  mode: 'video' | 'audio';
  conversationName: string;
  status: 'ringing' | 'accepted';
  createdAt: string;
  acceptedAt?: string;
}

export interface RemoteVideoTile {
  streamId: string;
  contactId: string;
  contactName: string;
  mediaStream: MediaStream | null;
  hasVideo: boolean;
  hasAudio: boolean;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
}


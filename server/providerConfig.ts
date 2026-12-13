/**
 * Pure multi-provider AI catalog (9 providers + custom OpenAI-compatible support),
 * strict input/URL/SSRF validation, key format checking, masking, exact 9-state
 * connection error classification, 8-feature capability gating, fallback-chain resolution,
 * secret redaction, and safe JSON extraction.
 *
 * Zero network, filesystem, or DOM side effects so every rule is deterministically unit-testable.
 */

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

export type ConcreteAiProviderId = BuiltInProviderId | `custom-${string}`;

export type AiProviderSelection = 'auto' | ConcreteAiProviderId;

export type ApiCompatibilityType = 'gemini' | 'openai-compatible' | 'anthropic';

export type AiFeatureKey =
  | 'tutor'
  | 'chat'
  | 'live_speaking'
  | 'grammar'
  | 'translation'
  | 'vocabulary'
  | 'tts'
  | 'stt';

export type FeatureProviderChoice = 'auto' | 'browser' | ConcreteAiProviderId;

export type FeatureRoutingMap = Record<AiFeatureKey, FeatureProviderChoice>;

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

export interface AiProviderModelOption {
  id: string;
  label: string;
}

export interface AiProviderDefinition {
  id: BuiltInProviderId;
  name: string;
  shortName: string;
  description: string;
  envVar: string;
  protocol: 'gemini' | 'openai-compat' | 'anthropic';
  compatibilityType: ApiCompatibilityType;
  /** Official HTTPS API base URL (without /chat/completions). Empty for custom provider until configured. */
  defaultBaseUrl: string;
  allowBaseUrlEdit: boolean;
  supportsOrgId?: boolean;
  supportsProjectId?: boolean;
  supportsApiVersion?: boolean;
  defaultApiVersion?: string;
  apiVersions?: string[];
  supportsRefererMeta?: boolean;
  apiKeyOptional?: boolean;
  keyPrefixHint?: string;
  docsNote?: string;
  defaultModel: string;
  models: AiProviderModelOption[];
  capabilities: AiProviderCapabilities;
}

export interface AiProviderStatus {
  id: ConcreteAiProviderId;
  name: string;
  shortName: string;
  description: string;
  envVar: string;
  configured: boolean;
  enabled?: boolean;
  isCustom?: boolean;
  defaultModel: string;
  selectedModel?: string;
  models: AiProviderModelOption[];
  capabilities: AiProviderCapabilities;
  lastTestState?: ProviderTestState;
}

export interface AiFeatureDefinition {
  key: AiFeatureKey;
  label: string;
  description: string;
  requiredCapability: 'chat' | 'tts' | 'transcribe';
  supportsBrowserLocal: boolean;
}

export const AI_FEATURE_DEFINITIONS: readonly AiFeatureDefinition[] = [
  {
    key: 'tutor',
    label: 'AI Tutor',
    description: 'Core pedagogical coaching and pronunciation feedback explanations.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'chat',
    label: 'AI Chat',
    description: 'Natural conversation, rewrite registers, and idiom coaching.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'live_speaking',
    label: 'Live Speaking',
    description: 'Real-time spoken room turns with LingoBot interactive tutor expressions.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'grammar',
    label: 'Grammar Correction',
    description: 'Structured grammar lessons, exercises, and sentence checks.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'translation',
    label: 'Translation',
    description: 'Nuanced translation mode inside AI Chat.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'vocabulary',
    label: 'Vocabulary Generation',
    description: 'Topic vocabulary packs, examples, synonyms, and phonetic guides.',
    requiredCapability: 'chat',
    supportsBrowserLocal: false,
  },
  {
    key: 'tts',
    label: 'Text-to-Speech',
    description: 'Spoken tutor voice output. Requires a provider with native audio synthesis.',
    requiredCapability: 'tts',
    supportsBrowserLocal: true,
  },
  {
    key: 'stt',
    label: 'Speech Recognition',
    description: 'Cloud audio transcription fallback when Web Speech API is unavailable.',
    requiredCapability: 'transcribe',
    supportsBrowserLocal: true,
  },
] as const;

export const DEFAULT_FEATURE_ROUTING: FeatureRoutingMap = {
  tutor: 'auto',
  chat: 'auto',
  live_speaking: 'auto',
  grammar: 'auto',
  translation: 'auto',
  vocabulary: 'auto',
  tts: 'auto',
  stt: 'auto',
};

export const PROVIDER_TEST_STATE_LABELS: Record<ProviderTestState, string> = {
  untested: 'Not Tested',
  not_configured: 'Not Configured',
  testing: 'Testing Connection...',
  connected: 'Connection Successful',
  invalid_key: 'Invalid API Key',
  auth_failed: 'Authentication Failed',
  model_not_available: 'Model Not Available',
  rate_limited: 'Rate Limit Reached',
  insufficient_quota: 'Insufficient Credits or Quota',
  network_error: 'Network Error',
  provider_unavailable: 'Provider Unavailable',
};

export const PROVIDER_PRIORITY_ORDER: readonly BuiltInProviderId[] = [
  'gemini',
  'openai',
  'custom',
  'anthropic',
  'groq',
  'openrouter',
  'mistral',
  'nvidia',
  'nebius',
  'local',
] as const;

export const AI_PROVIDER_CATALOG: Record<BuiltInProviderId, AiProviderDefinition> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini API',
    shortName: 'Gemini',
    description:
      'Default all-in-one engine for live tutoring, streaming voice audio, and speech transcription.',
    envVar: 'GEMINI_API_KEY',
    protocol: 'gemini',
    compatibilityType: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    allowBaseUrlEdit: false,
    keyPrefixHint: 'AIza...',
    defaultModel: 'gemini-4-hydrogen',
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini Flash (Default fast tutor)' },
    ],
    capabilities: {
      chat: true,
      tts: true,
      transcribe: true,
      liveAudio: true,
      supportsModelListing: false,
    },
  },
  openai: {
    id: 'openai',
    name: 'OpenAI API',
    shortName: 'OpenAI',
    description:
      'GPT models for structured tutoring, plus native speech synthesis and Whisper transcription.',
    envVar: 'OPENAI_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    allowBaseUrlEdit: false,
    supportsOrgId: true,
    supportsProjectId: true,
    keyPrefixHint: 'sk-...',
    defaultModel: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini (Fast & balanced)' },
      { id: 'gpt-4o', label: 'GPT-4o (High accuracy)' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini (Fast)' },
      { id: 'gpt-4.1', label: 'GPT-4.1 (Flagship)' },
    ],
    capabilities: {
      chat: true,
      tts: true,
      transcribe: true,
      liveAudio: false,
      supportsModelListing: true,
    },
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    description:
      'Claude models tuned for nuanced grammar explanations, natural conversation, and rewrites.',
    envVar: 'ANTHROPIC_API_KEY',
    protocol: 'anthropic',
    compatibilityType: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    allowBaseUrlEdit: false,
    supportsApiVersion: true,
    defaultApiVersion: '2023-06-01',
    apiVersions: ['2023-06-01'],
    keyPrefixHint: 'sk-ant-...',
    defaultModel: 'claude-3-5-haiku-latest',
    models: [
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku (Low latency)' },
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Deep coaching)' },
      { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet (Nuanced)' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    description:
      'Ultra-low-latency Llama inference for live turns plus fast Whisper audio transcription.',
    envVar: 'GROQ_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    allowBaseUrlEdit: false,
    keyPrefixHint: 'gsk_...',
    defaultModel: 'llama-3.3-70b-versatile',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
      { id: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: true,
      supportsModelListing: true,
    },
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    description:
      'Single API gateway routing across OpenAI, Anthropic, Gemini, and open-weight models.',
    envVar: 'OPENROUTER_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    allowBaseUrlEdit: false,
    supportsRefererMeta: true,
    keyPrefixHint: 'sk-or-v1-...',
    defaultModel: 'openai/gpt-4o-mini',
    models: [
      { id: 'openai/gpt-4o-mini', label: 'OpenAI GPT-4o mini (via OpenRouter)' },
      { id: 'anthropic/claude-3.5-haiku', label: 'Claude 3.5 Haiku (via OpenRouter)' },
      { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash (via OpenRouter)' },
      { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B (via OpenRouter)' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral AI',
    shortName: 'Mistral',
    description:
      'Strong multilingual European and global language models for text tutoring and grammar.',
    envVar: 'MISTRAL_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    allowBaseUrlEdit: false,
    defaultModel: 'mistral-small-latest',
    models: [
      { id: 'mistral-small-latest', label: 'Mistral Small (Fast multilingual)' },
      { id: 'mistral-large-latest', label: 'Mistral Large (Advanced)' },
      { id: 'ministral-8b-latest', label: 'Ministral 8B (Lightweight)' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    shortName: 'NVIDIA NIM',
    description:
      'Enterprise-grade hosted open models via NVIDIA NIM OpenAI-compatible inference endpoints.',
    envVar: 'NVIDIA_NIM_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    allowBaseUrlEdit: false,
    keyPrefixHint: 'nvapi-...',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    models: [
      { id: 'meta/llama-3.3-70b-instruct', label: 'Llama 3.3 70B Instruct' },
      { id: 'nvidia/llama-3.1-nemotron-70b-instruct', label: 'Llama 3.1 Nemotron 70B' },
      { id: 'qwen/qwen2.5-72b-instruct', label: 'Qwen 2.5 72B Instruct' },
      { id: 'mistralai/mistral-large-2-instruct', label: 'Mistral Large 2 Instruct' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  nebius: {
    id: 'nebius',
    name: 'Nebius AI',
    shortName: 'Nebius',
    description:
      'Fast OpenAI-compatible open-weight inference studio for multilingual tutoring and chat.',
    envVar: 'NEBIUS_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://api.studio.nebius.com/v1',
    allowBaseUrlEdit: false,
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct',
    models: [
      { id: 'meta-llama/Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B Instruct' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', label: 'Qwen 2.5 72B Instruct' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek V3' },
      { id: 'mistralai/Mistral-Nemo-Instruct-2407', label: 'Mistral Nemo Instruct' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  custom: {
    id: 'custom',
    name: 'OpenAI-Compatible API',
    shortName: 'Custom API',
    description:
      'Connect any HTTPS OpenAI-compatible chat completions endpoint with a server secret.',
    envVar: 'CUSTOM_AI_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    allowBaseUrlEdit: true,
    docsNote: 'Requires a valid public HTTPS base URL (ending in /v1) and a model ID.',
    defaultModel: 'gpt-4o-mini',
    models: [{ id: 'gpt-4o-mini', label: 'GPT-4o mini' }],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
  local: {
    id: 'local',
    name: 'Local AI Model (Ollama / LM Studio)',
    shortName: 'Local AI',
    description:
      'Run local open-weight models via Ollama, LM Studio, or an HTTPS tunnel endpoint.',
    envVar: 'LOCAL_AI_API_KEY',
    protocol: 'openai-compat',
    compatibilityType: 'openai-compatible',
    defaultBaseUrl: 'http://localhost:11434/v1',
    allowBaseUrlEdit: true,
    apiKeyOptional: true,
    docsNote:
      'Use an HTTPS tunnel URL, or set ALLOW_LOCAL_AI_LOOPBACK=true when self-hosting locally for Ollama (:11434/v1) or LM Studio (:1234/v1).',
    defaultModel: 'llama3.2',
    models: [
      { id: 'llama3.2', label: 'Llama 3.2 (Ollama default)' },
      { id: 'llama3.1:8b', label: 'Llama 3.1 8B' },
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B (Multilingual)' },
      { id: 'gemma2:9b', label: 'Gemma 2 9B' },
      { id: 'mistral', label: 'Mistral 7B' },
    ],
    capabilities: {
      chat: true,
      tts: false,
      transcribe: false,
      supportsModelListing: true,
    },
  },
};

const PLACEHOLDER_VALUES = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'MY_OPENAI_API_KEY',
  'MY_ANTHROPIC_API_KEY',
  'MY_GROQ_API_KEY',
  'MY_OPENROUTER_API_KEY',
  'MY_MISTRAL_API_KEY',
  'MY_NVIDIA_NIM_API_KEY',
  'MY_NEBIUS_API_KEY',
  'MY_CUSTOM_AI_API_KEY',
  'YOUR_API_KEY',
]);

export function isEnvKeyConfigured(raw: string | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 6) return false;
  return !PLACEHOLDER_VALUES.has(trimmed);
}

/**
 * Mask a server-side API key so only the final 4 characters are shown (never returns the full key or prefix).
 */
export function maskApiKey(raw: string | undefined): string | null {
  if (!isEnvKeyConfigured(raw)) return null;
  const trimmed = raw!.trim();
  if (trimmed.length < 12) return '••••••••••••';
  return `••••••••••••${trimmed.slice(-4)}`;
}

/**
 * Lightweight format check before issuing a live connectivity request.
 */
export function validateApiKeyFormat(
  providerId: string,
  raw: string | undefined
): { valid: boolean; reason?: string } {
  if (!isEnvKeyConfigured(raw)) {
    return { valid: false, reason: 'Please enter an API key.' };
  }
  const key = raw!.trim();
  if (/\s/.test(key)) {
    return { valid: false, reason: 'API key contains whitespace or newline characters.' };
  }
  if (key.length < 12) {
    return { valid: false, reason: 'API key appears too short to be valid.' };
  }
  if (providerId === 'anthropic' && !key.startsWith('sk-ant-')) {
    return { valid: false, reason: 'Anthropic keys should start with "sk-ant-".' };
  }
  if (providerId === 'groq' && !key.startsWith('gsk_')) {
    return { valid: false, reason: 'Groq keys should start with "gsk_".' };
  }
  if (providerId === 'openrouter' && !key.startsWith('sk-or-')) {
    return { valid: false, reason: 'OpenRouter keys should start with "sk-or-".' };
  }
  if (providerId === 'nvidia' && !key.startsWith('nvapi-')) {
    return { valid: false, reason: 'NVIDIA NIM keys should start with "nvapi-".' };
  }
  if (providerId === 'openai' && !key.startsWith('sk-')) {
    return { valid: false, reason: 'OpenAI keys should start with "sk-".' };
  }
  return { valid: true };
}

export function isBuiltInProviderId(value: unknown): value is BuiltInProviderId {
  return typeof value === 'string' && value in AI_PROVIDER_CATALOG;
}

export function isCustomProviderId(value: unknown): value is `custom-${string}` {
  return typeof value === 'string' && /^custom-[a-z0-9][a-z0-9-]{1,38}$/.test(value);
}

export function isConcreteProviderId(value: unknown): value is ConcreteAiProviderId {
  return isBuiltInProviderId(value) || isCustomProviderId(value);
}

export function sanitizeProviderSelection(
  value: unknown,
  knownCustomIds?: ReadonlySet<string>
): AiProviderSelection {
  if (value === 'auto') return 'auto';
  if (isBuiltInProviderId(value)) return value;
  if (isCustomProviderId(value) && (!knownCustomIds || knownCustomIds.has(value))) {
    return value;
  }
  return 'auto';
}

const MODEL_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,119}$/;

export function isValidModelId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('//')) return false;
  return MODEL_ID_REGEX.test(trimmed);
}

/**
 * Allow curated models or safe manual model IDs (blocks path traversal & control chars).
 * For Gemini we restrict to the allowlisted SDK model when not explicitly matching known models.
 */
export function resolveAllowedModel(
  provider: BuiltInProviderId,
  requestedModel: unknown,
  allowManual = false
): string {
  const def = AI_PROVIDER_CATALOG[provider];
  if (typeof requestedModel !== 'string') return def.defaultModel;
  const trimmed = requestedModel.trim();
  if (!trimmed) return def.defaultModel;
  const match = def.models.find((m) => m.id === trimmed);
  if (match) return match.id;
  if (allowManual && isValidModelId(trimmed)) {
    return trimmed;
  }
  return def.defaultModel;
}

/**
 * Restrict custom provider envVar references to dedicated custom AI key prefixes so an admin
 * cannot bind a custom provider to read unrelated system environment variables.
 */
const ALLOWED_CUSTOM_ENV_VAR = /^(CUSTOM_AI_API_KEY|(CUSTOM|LLM|OPENAI_COMPAT)_[A-Z0-9_]{1,36}_API_KEY)$/;

export function validateCustomEnvVarName(value: unknown): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  if (typeof value !== 'string') {
    return { valid: false, error: 'Secret variable name is required.' };
  }
  const normalized = value.trim().toUpperCase();
  if (!ALLOWED_CUSTOM_ENV_VAR.test(normalized)) {
    return {
      valid: false,
      error:
        'Use CUSTOM_AI_API_KEY or a name matching CUSTOM_<NAME>_API_KEY, LLM_<NAME>_API_KEY, or OPENAI_COMPAT_<NAME>_API_KEY.',
    };
  }
  return { valid: true, normalized };
}

/**
 * Determine whether an IPv4 or IPv6 address belongs to loopback, private, link-local,
 * cloud metadata, CGNAT, unspecified, or multicast ranges (SSRF guard).
 */
export function isPrivateOrBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:169.254.169.254
  const mappedMatch = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const candidate = mappedMatch ? mappedMatch[1] : ip;

  // IPv4 check
  const ipv4Parts = candidate.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    const octets = ipv4Parts.map((p) => Number(p));
    if (octets.some((o) => o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8 unspecified
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark range
    if (a >= 224) return true; // multicast & reserved/broadcast
    return false;
  }

  // IPv6 checks
  if (candidate.includes(':')) {
    const stripped = candidate.split('%')[0];
    if (stripped === '::' || stripped === '::1') return true;
    if (stripped.startsWith('fc') || stripped.startsWith('fd')) return true; // fc00::/7 ULA
    if (/^fe[89ab]/.test(stripped)) return true; // fe80::/10 link-local
    if (stripped.startsWith('ff')) return true; // ff00::/8 multicast
    if (stripped.startsWith('::ffff:')) return true; // hex form IPv4-mapped IPv6
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

/**
 * Strictly validate a custom OpenAI-compatible API base URL (HTTPS only, no credentials,
 * no loopback/private/metadata IP literals or internal domain suffixes).
 */
export function validateCustomBaseUrl(raw: unknown): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: 'A valid HTTPS API Base URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { valid: false, error: 'API Base URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Custom API Base URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'API Base URL must not contain embedded credentials.' };
  }
  if (parsed.port && parsed.port !== '443' && parsed.port !== '8443') {
    return { valid: false, error: 'Only standard HTTPS ports (443 or 8443) are allowed.' };
  }
  if (parsed.search || parsed.hash) {
    return { valid: false, error: 'API Base URL must not include query strings or hash fragments.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) {
    return { valid: false, error: 'API Base URL must use a fully qualified public domain name.' };
  }
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa')
  ) {
    return { valid: false, error: 'Local, internal, and metadata hostnames are not permitted.' };
  }

  // Block raw IPv4 / IPv6 literals entirely for safety
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return { valid: false, error: 'Direct IP addresses are blocked; use a public HTTPS domain name.' };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.origin}${cleanPath}`;
  return { valid: true, normalized };
}

/**
 * Exact, tightly allowlisted local daemon loopback endpoints for Ollama (:11434) and LM Studio (:1234).
 * Arbitrary localhost ports, RFC1918 LAN IPs, and cloud metadata addresses are always blocked.
 */
const APPROVED_LOCAL_LOOPBACK_URLS = new Set([
  'http://localhost:11434/v1',
  'http://127.0.0.1:11434/v1',
  'http://localhost:1234/v1',
  'http://127.0.0.1:1234/v1',
]);

export function isApprovedLocalLoopbackUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const cleaned = raw.trim().replace(/\/+$/, '').toLowerCase();
  return APPROVED_LOCAL_LOOPBACK_URLS.has(cleaned);
}

/**
 * Validate base URL for the Local AI Model (Ollama / LM Studio) provider.
 * Permits either a standard public HTTPS tunnel URL (via validateCustomBaseUrl)
 * or one of the 4 exact official Ollama / LM Studio loopback endpoints.
 */
export function validateLocalAiBaseUrl(raw: unknown): {
  valid: boolean;
  isLoopback?: boolean;
  normalized?: string;
  error?: string;
} {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      valid: false,
      error:
        'Enter an HTTPS tunnel URL or an official Ollama (http://localhost:11434/v1) / LM Studio (http://localhost:1234/v1) endpoint.',
    };
  }
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (APPROVED_LOCAL_LOOPBACK_URLS.has(cleaned.toLowerCase())) {
    return { valid: true, isLoopback: true, normalized: cleaned.toLowerCase() };
  }
  const httpsCheck = validateCustomBaseUrl(cleaned);
  if (httpsCheck.valid) {
    return { valid: true, isLoopback: false, normalized: httpsCheck.normalized };
  }
  return {
    valid: false,
    error:
      'Use a public HTTPS tunnel URL, or exact http://localhost:11434/v1 (Ollama) / http://localhost:1234/v1 (LM Studio). Other local/private addresses are blocked.',
  };
}

export interface ClassifiedProviderError {
  state: ProviderTestState;
  label: string;
  httpStatus: number;
  code: string;
  message: string;
  retryable: boolean;
}

/**
 * Map an HTTP status code + error body from an AI provider into one of the exact diagnostic states.
 */
export function classifyProviderHttpFailure(
  providerName: string,
  envVar: string,
  status: number,
  bodyText: string
): ClassifiedProviderError {
  const safeBody = redactSecretTokens(bodyText).slice(0, 260);
  const lower = safeBody.toLowerCase();

  // Insufficient credits / billing / hard quota depletion (NOT a temporary rate limit!)
  if (
    status === 402 ||
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient credits') ||
    lower.includes('credit balance is too low') ||
    lower.includes('billing hard limit') ||
    lower.includes('payment required') ||
    lower.includes('exceeded your current quota')
  ) {
    return {
      state: 'insufficient_quota',
      label: PROVIDER_TEST_STATE_LABELS.insufficient_quota,
      httpStatus: 402,
      code: 'INSUFFICIENT_QUOTA',
      message: `${providerName} reported insufficient credits or exhausted billing quota. Top up billing or choose another active provider.`,
      retryable: false,
    };
  }

  // Invalid API key vs general authentication/permission failure
  if (status === 401) {
    const looksInvalidKey =
      lower.includes('invalid_api_key') ||
      lower.includes('api_key_invalid') ||
      lower.includes('incorrect api key') ||
      lower.includes('invalid x-api-key') ||
      lower.includes('invalid authentication');
    const state: ProviderTestState = looksInvalidKey ? 'invalid_key' : 'auth_failed';
    return {
      state,
      label: PROVIDER_TEST_STATE_LABELS[state],
      httpStatus: 401,
      code: looksInvalidKey ? 'API_KEY_INVALID' : 'AUTH_FAILED',
      message: `${providerName} rejected the API key. Check your key in AI Provider & Model Settings.`,
      retryable: false,
    };
  }

  if (status === 403) {
    const isInvalidKey = lower.includes('api_key_invalid') || lower.includes('invalid api key');
    const state: ProviderTestState = isInvalidKey ? 'invalid_key' : 'auth_failed';
    return {
      state,
      label: PROVIDER_TEST_STATE_LABELS[state],
      httpStatus: 403,
      code: isInvalidKey ? 'API_KEY_INVALID' : 'AUTH_FAILED',
      message: `${providerName} denied access (HTTP 403). Check permissions for your API key.`,
      retryable: false,
    };
  }

  // Model not found or inaccessible
  if (
    status === 404 ||
    (status === 400 &&
      (lower.includes('model_not_found') ||
        lower.includes('does not exist') ||
        lower.includes('not found for api version') ||
        lower.includes('unknown model') ||
        lower.includes('invalid model')))
  ) {
    return {
      state: 'model_not_available',
      label: PROVIDER_TEST_STATE_LABELS.model_not_available,
      httpStatus: 404,
      code: 'MODEL_NOT_AVAILABLE',
      message: `The selected model is not available on ${providerName}. Load available models or enter a different model ID.`,
      retryable: false,
    };
  }

  // Temporary rate limit (429) — eligible for fallback!
  if (status === 429 || lower.includes('rate_limit') || lower.includes('too many requests')) {
    return {
      state: 'rate_limited',
      label: PROVIDER_TEST_STATE_LABELS.rate_limited,
      httpStatus: 429,
      code: 'RATE_LIMITED',
      message: `${providerName} rate limit reached (HTTP 429). Wait a moment or allow automatic fallback to a backup provider.`,
      retryable: true,
    };
  }

  // Temporary provider outage (5xx) — eligible for fallback!
  if (status >= 500) {
    return {
      state: 'provider_unavailable',
      label: PROVIDER_TEST_STATE_LABELS.provider_unavailable,
      httpStatus: 503,
      code: 'PROVIDER_UNAVAILABLE',
      message: `${providerName} is temporarily unavailable (HTTP ${status}).`,
      retryable: true,
    };
  }

  return {
    state: 'provider_unavailable',
    label: PROVIDER_TEST_STATE_LABELS.provider_unavailable,
    httpStatus: 502,
    code: 'UPSTREAM_ERROR',
    message: `${providerName} returned HTTP ${status}${safeBody ? `: ${safeBody}` : ''}.`,
    retryable: false,
  };
}

/**
 * Only transient failures may trigger smart fallback to a backup provider.
 * Invalid credentials, insufficient credits, and missing models NEVER silently masquerade as outages.
 */
export function shouldRetryOrFailover(state: ProviderTestState): boolean {
  return (
    state === 'rate_limited' ||
    state === 'network_error' ||
    state === 'provider_unavailable'
  );
}

export function providerSupportsFeature(
  capabilities: AiProviderCapabilities,
  feature: AiFeatureKey
): boolean {
  const def = AI_FEATURE_DEFINITIONS.find((f) => f.key === feature);
  if (!def) return false;
  if (def.requiredCapability === 'tts') return Boolean(capabilities.tts);
  if (def.requiredCapability === 'transcribe') return Boolean(capabilities.transcribe);
  return Boolean(capabilities.chat);
}

export function getProviderCatalogStatus(
  env: Record<string, string | undefined>
): AiProviderStatus[] {
  return PROVIDER_PRIORITY_ORDER.map((id) => {
    const def = AI_PROVIDER_CATALOG[id];
    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      description: def.description,
      envVar: def.envVar,
      configured: isEnvKeyConfigured(env[def.envVar]),
      defaultModel: def.defaultModel,
      models: def.models,
      capabilities: def.capabilities,
    };
  });
}

/**
 * Determine the exact ordered sequence of concrete providers to attempt for a request.
 */
export function buildFallbackOrder(
  selection: AiProviderSelection,
  configured: ReadonlySet<ConcreteAiProviderId>,
  autoFallback: boolean,
  priorityOrder: readonly ConcreteAiProviderId[] = PROVIDER_PRIORITY_ORDER
): ConcreteAiProviderId[] {
  const configuredOrdered = priorityOrder.filter((id) => configured.has(id));
  if (selection === 'auto') {
    return configuredOrdered;
  }
  if (!autoFallback) {
    return [selection];
  }
  const rest = configuredOrdered.filter((id) => id !== selection);
  return [selection, ...rest];
}

/**
 * Safely extract a JSON object string from an LLM response (handling optional markdown fences).
 */
export function extractJsonFromModelText(raw: string): Record<string, unknown> {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    throw new Error('Model returned an empty response.');
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const direct = JSON.parse(candidate);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Attempt outermost brace extraction
  }

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = candidate.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(slice);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error('Model response did not contain a valid JSON object.');
}

/**
 * Redact anything resembling an API key or bearer token before returning error messages or logs.
 */
export function redactSecretTokens(message: string): string {
  return String(message || '')
    .replace(
      /\b(sk-ant-[a-zA-Z0-9_-]{8,}|sk-or-v1-[a-zA-Z0-9_-]{8,}|sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|gsk_[a-zA-Z0-9_-]{12,}|nvapi-[a-zA-Z0-9_-]{12,})\b/g,
      '[redacted-key]'
    )
    .replace(/Bearer\s+[a-zA-Z0-9._-]{12,}/gi, 'Bearer [redacted]');
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  activateUserProviderSelection,
  fetchUserProviderModels,
  fetchUserProvidersSnapshot,
  removeUserProviderKey,
  saveUserProviderSettings,
  testUserProviderConnection,
} from '../services/apiClient';
import type {
  AuthUserSummary,
  BuiltInProviderId,
  NavView,
  ProviderTestResult,
  ProviderTestState,
  UserProviderPublicView,
  UserProvidersSnapshot,
} from '../types';

interface AiProviderSettingsViewProps {
  isSignedIn: boolean;
  authUser: AuthUserSummary | null;
  onNavigate?: (view: NavView) => void;
  onServerConfigChanged?: () => Promise<void> | void;
}

const APPROVED_LOCAL_URLS = new Set([
  'http://localhost:11434/v1',
  'http://127.0.0.1:11434/v1',
  'http://localhost:1234/v1',
  'http://127.0.0.1:1234/v1',
]);

function validateClientHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'API Base URL is required.';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:') return 'API Base URL must use HTTPS.';
    if (u.username || u.password) return 'Remove embedded credentials from the URL.';
    if (u.port && u.port !== '443' && u.port !== '8443') {
      return 'Only standard HTTPS ports (443 or 8443) are allowed.';
    }
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost') ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.includes(':')
    ) {
      return 'Use a public HTTPS domain name.';
    }
    if (!host.includes('.')) return 'Use a public HTTPS domain name.';
    return null;
  } catch {
    return 'Enter a valid HTTPS URL (e.g. https://api.openai.com/v1).';
  }
}

function validateClientLocalUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned) return 'Enter a local endpoint or HTTPS tunnel URL.';
  if (APPROVED_LOCAL_URLS.has(cleaned.toLowerCase())) return null;
  if (!validateClientHttpsUrl(cleaned)) return null;
  return 'Use http://localhost:11434/v1, http://localhost:1234/v1, or a public HTTPS tunnel URL.';
}

function mapSimpleStateLabel(state: ProviderTestState): string {
  switch (state) {
    case 'testing':
      return 'Testing...';
    case 'connected':
      return 'Connection Successful';
    case 'not_configured':
      return 'API Key Not Set';
    case 'invalid_key':
    case 'auth_failed':
      return 'Invalid API Key';
    case 'model_not_available':
      return 'Model Not Found';
    case 'insufficient_quota':
      return 'Insufficient Credits';
    case 'rate_limited':
      return 'Rate Limit';
    default:
      return 'Connection Failed';
  }
}

function getDiagnosticTone(state: ProviderTestState): string {
  switch (state) {
    case 'connected':
      return 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/35 dark:text-emerald-200';
    case 'testing':
      return 'border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-500/40 dark:bg-blue-950/35 dark:text-blue-200';
    case 'invalid_key':
    case 'auth_failed':
    case 'insufficient_quota':
    case 'model_not_available':
      return 'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-500/40 dark:bg-rose-950/35 dark:text-rose-200';
    default:
      return 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200';
  }
}

function friendlyModelName(p: UserProviderPublicView, modelId: string): string {
  const clean = modelId.trim();
  if (!clean) return 'Not selected';
  const match = p.models.find((m) => m.id === clean);
  if (!match) return clean;
  return match.label.replace(/\s*\([^)]*\)\s*$/, '').trim() || clean;
}

export function AiProviderSettingsView({
  isSignedIn,
  authUser,
  onNavigate,
  onServerConfigChanged,
}: AiProviderSettingsViewProps) {
  const [snapshot, setSnapshot] = useState<UserProvidersSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<BuiltInProviderId>('openai');

  // Editable provider fields (always real editable HTML inputs)
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [selectedModel, setSelectedModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [dynamicModels, setDynamicModels] = useState<Array<{ id: string; label: string }>>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Live test & save state
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [applying, setApplying] = useState(false);
  const [removingKey, setRemovingKey] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const hydratedIdRef = useRef<string | null>(null);

  const loadSnapshot = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const snap = await fetchUserProvidersSnapshot();
      setSnapshot(snap);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to load provider settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    hydratedIdRef.current = null;
    void loadSnapshot(true);
  }, [loadSnapshot, isSignedIn, authUser?.id]);

  const providers = useMemo(() => snapshot?.providers ?? [], [snapshot]);

  useEffect(() => {
    if (providers.length > 0 && !providers.some((p) => p.id === selectedId)) {
      setSelectedId(providers[0].id);
    }
  }, [providers, selectedId]);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedId) ?? providers[0] ?? null,
    [providers, selectedId]
  );

  // Hydrate fields cleanly only when switching provider
  useEffect(() => {
    if (!selectedProvider) return;
    if (hydratedIdRef.current === selectedProvider.id) return;
    hydratedIdRef.current = selectedProvider.id;

    setApiKeyInput('');
    setShowApiKey(false);
    setSelectedModel(selectedProvider.selectedModel || selectedProvider.defaultModel);
    setBaseUrl(selectedProvider.baseUrl || '');
    setDynamicModels([]);
    setTestResult(null);
    setConfirmation(null);
    setFormError(null);
  }, [selectedProvider]);

  const showBaseUrlField = Boolean(selectedProvider?.allowBaseUrlEdit);
  const urlError = useMemo(() => {
    if (!selectedProvider || !showBaseUrlField || !baseUrl.trim()) return null;
    return selectedProvider.id === 'local'
      ? validateClientLocalUrl(baseUrl)
      : validateClientHttpsUrl(baseUrl);
  }, [selectedProvider, showBaseUrlField, baseUrl]);

  const modelOptions = useMemo(() => {
    if (!selectedProvider) return [];
    const seen = new Set<string>();
    const merged: Array<{ id: string; label: string }> = [];
    for (const m of [...selectedProvider.models, ...dynamicModels]) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        merged.push(m);
      }
    }
    return merged;
  }, [selectedProvider, dynamicModels]);

  const handleSelectProvider = (id: BuiltInProviderId) => {
    if (id === selectedId) return;
    hydratedIdRef.current = null;
    setSelectedId(id);
  };

  const handleLoadLiveModels = async () => {
    if (!selectedProvider) return;
    if (!isSignedIn) {
      setFormError('Please sign in first to fetch models with your API key.');
      return;
    }
    setFormError(null);
    setLoadingModels(true);
    try {
      const res = await fetchUserProviderModels(selectedProvider.id, {
        apiKey: apiKeyInput.trim() || undefined,
        baseUrl: showBaseUrlField && baseUrl.trim() ? baseUrl.trim() : undefined,
      });
      if (Array.isArray(res.models) && res.models.length > 0) {
        setDynamicModels(res.models);
        if (!res.models.some((m) => m.id === selectedModel)) {
          setSelectedModel(res.models[0].id);
        }
      }
      if (res.snapshot) setSnapshot(res.snapshot);
      setConfirmation(res.message);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to fetch models.');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (!selectedProvider) return;
    if (!isSignedIn) {
      setFormError('Please sign in or create an account to test and save your own API key.');
      return;
    }
    if (showBaseUrlField) {
      const err =
        selectedProvider.id === 'local'
          ? validateClientLocalUrl(baseUrl)
          : validateClientHttpsUrl(baseUrl);
      if (err) {
        setFormError(err);
        return;
      }
    }
    const cleanKey = apiKeyInput.trim();
    if (!cleanKey && !selectedProvider.configured && !selectedProvider.apiKeyOptional) {
      setFormError(`Enter your ${selectedProvider.name} API key before testing.`);
      return;
    }
    if (!selectedModel.trim()) {
      setFormError('Select or enter a model first.');
      return;
    }

    setFormError(null);
    setConfirmation(null);
    setTesting(true);
    setTestResult({
      ok: false,
      configured: Boolean(cleanKey || selectedProvider.configured),
      state: 'testing',
      stateLabel: 'Testing...',
      provider: selectedProvider.id,
      providerName: selectedProvider.name,
      model: selectedModel.trim(),
      message: `Testing ${selectedProvider.name} (${selectedModel.trim()})...`,
    });

    try {
      const { result, snapshot: nextSnap } = await testUserProviderConnection(
        selectedProvider.id,
        {
          apiKey: cleanKey || undefined,
          model: selectedModel.trim(),
          baseUrl: showBaseUrlField && baseUrl.trim() ? baseUrl.trim() : undefined,
        }
      );
      setTestResult(result);
      setSnapshot(nextSnap);
      void onServerConfigChanged?.();
    } catch (err) {
      setTestResult({
        ok: false,
        configured: Boolean(cleanKey || selectedProvider.configured),
        state: 'network_error',
        stateLabel: 'Connection Failed',
        provider: selectedProvider.id,
        providerName: selectedProvider.name,
        message: err instanceof Error ? err.message : 'Unable to reach provider.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAndApply = async () => {
    if (!selectedProvider) return;
    if (!isSignedIn) {
      setFormError('Please sign in or create an account to save your own API key.');
      return;
    }
    if (showBaseUrlField) {
      const err =
        selectedProvider.id === 'local'
          ? validateClientLocalUrl(baseUrl)
          : validateClientHttpsUrl(baseUrl);
      if (err) {
        setFormError(err);
        return;
      }
    }
    const cleanKey = apiKeyInput.trim();
    if (!cleanKey && !selectedProvider.configured && !selectedProvider.apiKeyOptional) {
      setFormError(`Enter your ${selectedProvider.name} API key to save and activate.`);
      return;
    }
    if (!selectedModel.trim()) {
      setFormError('Select or enter a model first.');
      return;
    }

    setFormError(null);
    setConfirmation(null);
    setApplying(true);
    try {
      const saved = await saveUserProviderSettings(selectedProvider.id, {
        apiKey: cleanKey || undefined,
        selectedModel: selectedModel.trim(),
        baseUrl: showBaseUrlField && baseUrl.trim() ? baseUrl.trim() : undefined,
        enabled: true,
        activate: true,
      });
      const activated = await activateUserProviderSelection(
        selectedProvider.id,
        selectedModel.trim()
      );
      setSnapshot(activated.snapshot ?? saved.snapshot);
      if (cleanKey) {
        setApiKeyInput('');
      }
      setConfirmation(
        `${selectedProvider.name} (${selectedModel.trim()}) saved to your account and activated.`
      );
      void onServerConfigChanged?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save provider settings.');
    } finally {
      setApplying(false);
    }
  };

  const handleRemoveKey = async () => {
    if (!selectedProvider || !isSignedIn) return;
    setFormError(null);
    setConfirmation(null);
    setRemovingKey(true);
    try {
      const res = await removeUserProviderKey(selectedProvider.id);
      setSnapshot(res.snapshot);
      setApiKeyInput('');
      setTestResult(null);
      setConfirmation(`Removed saved API key for ${selectedProvider.name}.`);
      void onServerConfigChanged?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to remove saved API key.');
    } finally {
      setRemovingKey(false);
    }
  };

  const isSelectedActive = Boolean(
    selectedProvider && snapshot?.effectiveProviderId === selectedProvider.id
  );
  const isCustomModelInput = Boolean(
    selectedProvider && (selectedProvider.id === 'custom' || selectedProvider.id === 'local')
  );

  return (
    <div
      data-testid="ai-provider-settings-page"
      className="mx-auto max-w-5xl space-y-6 pb-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            AI Provider &amp; Model Settings
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Enter and manage your own API key. Keys are encrypted per user account and never shared.
          </p>
        </div>
        {snapshot?.effectiveProviderName && (
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>
              Active: {snapshot.effectiveProviderName}
              {snapshot.effectiveModel ? ` (${snapshot.effectiveModel})` : ''}
            </span>
          </span>
        )}
      </header>

      {!isSignedIn && (
        <section
          data-testid="provider-signin-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200"
        >
          <div className="space-y-0.5">
            <p className="font-semibold">Sign in required to save your personal API key</p>
            <p className="opacity-85">
              Each user has an isolated encrypted key vault. Create a free account or sign in on
              Profile first.
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              data-testid="provider-goto-signin-btn"
              onClick={() => onNavigate('profile')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign in / Create Account</span>
            </button>
          )}
        </section>
      )}

      {loading ? (
        <div className="flex min-h-[380px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading providers...</span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:grid lg:grid-cols-[268px_minmax(0,1fr)] dark:border-slate-800 dark:bg-[#111827]">
          {/* Available Providers Sidebar */}
          <aside
            aria-label="Available Providers"
            data-testid="available-providers-sidebar"
            className="border-b border-slate-200 bg-slate-50/70 p-3.5 lg:border-r lg:border-b-0 dark:border-slate-800 dark:bg-[#0D1320]"
          >
            <p className="px-2.5 pb-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
              AI Providers
            </p>
            <div className="flex flex-col gap-1">
              {providers.map((p) => {
                const activeSelection = selectedProvider?.id === p.id;
                const isActiveDefault = snapshot?.effectiveProviderId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`provider-sidebar-item-${p.id}`}
                    aria-current={activeSelection ? 'true' : undefined}
                    onClick={() => handleSelectProvider(p.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-[13px] transition-colors ${
                      activeSelection
                        ? 'border-blue-500/60 bg-blue-50 font-semibold text-blue-950 dark:border-blue-500/60 dark:bg-[#151D30] dark:text-white'
                        : 'border-transparent text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60 dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    {isActiveDefault ? (
                      <span className="shrink-0 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                        Active
                      </span>
                    ) : p.configured ? (
                      <span className="shrink-0 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        Saved
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Clean Simple Provider Configuration Panel */}
          {selectedProvider && (
            <section
              aria-label="Provider configuration"
              data-testid="provider-detail-panel"
              className="flex min-w-0 flex-col justify-between p-6 sm:p-8"
            >
              <div className="max-w-xl space-y-6">
                {/* A. Provider Name */}
                <div className="flex items-baseline justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    {selectedProvider.name}
                  </h2>
                  {isSelectedActive && (
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                      Active
                    </span>
                  )}
                </div>

                {/* B. Model */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="simple-model-control"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Model
                    </label>
                    {selectedProvider.capabilities.supportsModelListing && isSignedIn && (
                      <button
                        type="button"
                        onClick={() => void handleLoadLiveModels()}
                        disabled={loadingModels}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-50 dark:text-blue-400"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                        <span>Refresh models</span>
                      </button>
                    )}
                  </div>

                  {isCustomModelInput ? (
                    <input
                      id="simple-model-control"
                      data-testid="model-input"
                      type="text"
                      value={selectedModel}
                      onChange={(e) => {
                        setSelectedModel(e.target.value);
                        setConfirmation(null);
                      }}
                      placeholder={selectedProvider.defaultModel || 'gpt-4o-mini'}
                      className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
                    />
                  ) : modelOptions.length > 1 ? (
                    <select
                      id="simple-model-control"
                      data-testid="model-select"
                      value={
                        modelOptions.some((m) => m.id === selectedModel)
                          ? selectedModel
                          : modelOptions[0].id
                      }
                      onChange={(e) => {
                        setSelectedModel(e.target.value);
                        setConfirmation(null);
                      }}
                      className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {modelOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {friendlyModelName(selectedProvider, m.id)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white">
                      {friendlyModelName(selectedProvider, selectedModel)}
                    </div>
                  )}

                  <p
                    data-testid="model-id-readout"
                    className="font-mono text-xs text-slate-500 dark:text-slate-400"
                  >
                    Model ID: {selectedModel.trim() || '—'}
                  </p>
                </div>

                {/* Optional Base URL (only for Custom / Local endpoints) */}
                {showBaseUrlField && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="simple-base-url"
                        className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        API Base URL
                      </label>
                      {selectedProvider.id === 'local' && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setBaseUrl('http://localhost:11434/v1')}
                            className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                          >
                            Ollama
                          </button>
                          <button
                            type="button"
                            onClick={() => setBaseUrl('http://localhost:1234/v1')}
                            className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-white"
                          >
                            LM Studio
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      id="simple-base-url"
                      type="url"
                      value={baseUrl}
                      onChange={(e) => {
                        setBaseUrl(e.target.value);
                        setConfirmation(null);
                      }}
                      placeholder={
                        selectedProvider.id === 'local'
                          ? 'http://localhost:11434/v1'
                          : 'https://api.example.com/v1'
                      }
                      className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
                    />
                    {urlError && <p className="text-xs text-rose-600 dark:text-rose-400">{urlError}</p>}
                  </div>
                )}

                {/* C. Editable User API Key Input with Show/Hide Toggle */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="user-api-key-input"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      API Key{selectedProvider.apiKeyOptional ? ' (Optional)' : ''}
                    </label>
                    {selectedProvider.maskedKey && (
                      <span
                        data-testid="saved-key-masked"
                        className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400"
                      >
                        Saved: {selectedProvider.maskedKey}
                      </span>
                    )}
                  </div>

                  <div className="relative flex items-center">
                    <input
                      id="user-api-key-input"
                      data-testid="api-key-input"
                      type={showApiKey ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKeyInput}
                      onChange={(e) => {
                        setApiKeyInput(e.target.value);
                        setFormError(null);
                        setConfirmation(null);
                      }}
                      placeholder={
                        selectedProvider.maskedKey
                          ? `Enter new ${selectedProvider.shortName} key to replace saved key`
                          : selectedProvider.keyPrefixHint
                            ? `Paste your API key (e.g. ${selectedProvider.keyPrefixHint}...)`
                            : 'Paste your personal API key'
                      }
                      className="h-11 w-full rounded-xl border border-slate-300 bg-white pr-11 pl-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      data-testid="toggle-api-key-visibility"
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      onClick={() => setShowApiKey((v) => !v)}
                      className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    >
                      {showApiKey ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {selectedProvider.maskedKey && isSignedIn && (
                    <div className="flex items-center justify-between pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Encrypted in your account vault. Leave blank to keep saved key.</span>
                      <button
                        type="button"
                        data-testid="remove-api-key-btn"
                        disabled={removingKey}
                        onClick={() => void handleRemoveKey()}
                        className="inline-flex items-center gap-1 font-medium text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Remove key</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Validation Error */}
                {formError && (
                  <p
                    role="alert"
                    data-testid="provider-form-error"
                    className="text-xs font-medium text-rose-600 dark:text-rose-400"
                  >
                    {formError}
                  </p>
                )}

                {/* Real Connection Test Result */}
                {testResult && (
                  <div
                    role="status"
                    data-testid="provider-test-result"
                    className={`rounded-xl border px-4 py-3 text-xs ${getDiagnosticTone(
                      testResult.state
                    )}`}
                  >
                    <div className="flex items-start gap-2.5">
                      {testResult.state === 'testing' ? (
                        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
                      ) : testResult.state === 'connected' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          {mapSimpleStateLabel(testResult.state)}
                          {typeof testResult.latencyMs === 'number' &&
                          testResult.state !== 'testing'
                            ? ` · ${testResult.latencyMs} ms`
                            : ''}
                        </p>
                        <p className="opacity-90">{testResult.message}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Activation Confirmation */}
                {confirmation && (
                  <div
                    role="status"
                    data-testid="save-apply-confirmation"
                    className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/35 dark:text-emerald-200"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{confirmation}</span>
                  </div>
                )}

                {/* D. Action Buttons: Test Connection + Save & Apply */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    data-testid="test-connection-btn"
                    onClick={() => void handleTestConnection()}
                    disabled={testing || applying || Boolean(urlError)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
                  >
                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>{testing ? 'Testing...' : 'Test Connection'}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="save-apply-btn"
                    onClick={() => void handleSaveAndApply()}
                    disabled={applying || testing || Boolean(urlError)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Save &amp; Apply</span>
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

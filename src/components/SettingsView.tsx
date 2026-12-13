import { useMemo, useState } from 'react';
import { Download, Moon, Sun, Trash2 } from 'lucide-react';
import { LANGUAGES } from '../data/languages';
import { getSupportTierDetail } from '../utils/languageUtils';
import type {
  GeminiVoiceName,
  LanguageConfig,
  SpeakingPace,
  SttEngineMode,
  TtsEngineMode,
  VoiceSettings,
} from '../types';

interface SettingsViewProps {
  isDark: boolean;
  targetLang: LanguageConfig;
  settings: VoiceSettings;
  onToggleTheme: (dark: boolean) => void;
  onUpdateSettings: (patch: Partial<VoiceSettings>) => void;
  onExportData: () => void;
  onResetAllData: () => void;
}

export function SettingsView({
  isDark,
  targetLang,
  settings,
  onToggleTheme,
  onUpdateSettings,
  onExportData,
  onResetAllData,
}: SettingsViewProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  const tierCounts = useMemo(() => {
    let full = 0;
    let partial = 0;
    let text = 0;
    let rtl = 0;
    for (const l of LANGUAGES) {
      if (l.supportTier === 'full') full += 1;
      else if (l.supportTier === 'partial_speech') partial += 1;
      else text += 1;
      if (l.dir === 'rtl') rtl += 1;
    }
    return { full, partial, text, rtl };
  }, []);

  return (
    <div data-testid="settings-page" className="mx-auto max-w-5xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Manage appearance, LingoBot visual stage, voice defaults, language capabilities, and local data.
        </p>
      </div>

      {/* Appearance */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Appearance</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Switch between cool alabaster Light mode and deep slate Dark mode.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => onToggleTheme(false)}
            aria-pressed={!isDark}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
              !isDark
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-200'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            <span>Light</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleTheme(true)}
            aria-pressed={isDark}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
              isDark
                ? 'bg-slate-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            <span>Dark</span>
          </button>
        </div>
      </section>

      {/* LingoBot Tutor Stage Mode */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Tutor stage mode
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Choose between LingoBot&apos;s articulated 2.5D animated robot tutor or the minimal
            radial voice activity orb.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => onUpdateSettings({ stageMode: 'robot' })}
            aria-pressed={settings.stageMode === 'robot'}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              settings.stageMode === 'robot'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Animated LingoBot
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ stageMode: 'orb' })}
            aria-pressed={settings.stageMode === 'orb'}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              settings.stageMode === 'orb'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Voice Activity Orb
          </button>
        </div>
      </section>

      {/* Voice Pipeline Defaults */}
      <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          Live Speaking Room &amp; Voice Defaults
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="set-tts" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Text-to-Speech engine
            </label>
            <select
              id="set-tts"
              value={settings.ttsEngine}
              onChange={(e) => onUpdateSettings({ ttsEngine: e.target.value as TtsEngineMode })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="gemini-stream">Neural TTS — Progressive PCM Stream</option>
              <option value="gemini-wav">Neural TTS — Unary WAV</option>
              <option value="browser">Browser SpeechSynthesis (Local)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-stt" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Speech-to-Text engine
            </label>
            <select
              id="set-stt"
              value={settings.sttEngine}
              onChange={(e) => onUpdateSettings({ sttEngine: e.target.value as SttEngineMode })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="auto">Auto (Web Speech live / Cloud STT fallback)</option>
              <option value="webspeech">Web Speech API (real-time interim)</option>
              <option value="gemini-record">Cloud Record &amp; Transcribe</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-voice" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Tutor voice
            </label>
            <select
              id="set-voice"
              value={settings.voiceName}
              onChange={(e) => onUpdateSettings({ voiceName: e.target.value as GeminiVoiceName })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="Kore">Kore — Warm &amp; clear</option>
              <option value="Zephyr">Zephyr — Calm &amp; airy</option>
              <option value="Puck">Puck — Bright &amp; lively</option>
              <option value="Charon">Charon — Deep &amp; steady</option>
              <option value="Fenrir">Fenrir — Crisp &amp; direct</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-pace" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Speaking pace
            </label>
            <select
              id="set-pace"
              value={settings.pace}
              onChange={(e) => onUpdateSettings({ pace: e.target.value as SpeakingPace })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="slow">Slow (clear articulation)</option>
              <option value="normal">Normal (relaxed tutor pace)</option>
              <option value="brisk">Brisk (natural fluent speed)</option>
            </select>
          </div>
        </div>

        <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
          <div className="space-y-1.5">
            <label
              htmlFor="set-vad"
              className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <span>VAD threshold gate</span>
              <span className="font-mono tabular-nums">{settings.vadThreshold.toFixed(3)} RMS</span>
            </label>
            <input
              id="set-vad"
              type="range"
              min={0.01}
              max={0.12}
              step={0.002}
              value={settings.vadThreshold}
              onChange={(e) => onUpdateSettings({ vadThreshold: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="set-silence"
              className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <span>Auto-send silence pause</span>
              <span className="font-mono tabular-nums">
                {(settings.silenceAutoSendMs / 1000).toFixed(1)}s
              </span>
            </label>
            <input
              id="set-silence"
              type="range"
              min={900}
              max={3500}
              step={100}
              value={settings.silenceAutoSendMs}
              onChange={(e) =>
                onUpdateSettings({ silenceAutoSendMs: parseInt(e.target.value, 10) })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>

        <div className="space-y-2.5 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          {[
            {
              key: 'autoPlayAudio' as const,
              label: 'Automatically speak AI tutor replies aloud',
            },
            {
              key: 'handsFreeAutoResume' as const,
              label: 'Hands-free mode: automatically resume listening after tutor finishes speaking',
            },
            {
              key: 'showTranslations' as const,
              label: 'Show native-language translations under tutor turns',
            },
            {
              key: 'showTransliterations' as const,
              label: 'Show phonetic transliteration for non-Latin scripts',
            },
          ].map((opt) => (
            <label
              key={opt.key}
              className="flex cursor-pointer items-center gap-2.5 text-slate-700 dark:text-slate-200"
            >
              <input
                type="checkbox"
                checked={settings[opt.key]}
                onChange={(e) => onUpdateSettings({ [opt.key]: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </section>

      {/* Transparent Language Capability Summary */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          Multilingual capability matrix ({LANGUAGES.length} languages)
        </h2>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          Active target language: <strong>{targetLang.name}</strong> ({targetLang.script} script,{' '}
          {targetLang.dir.toUpperCase()}). {getSupportTierDetail(targetLang.supportTier)}
        </p>
        <div className="grid gap-3 pt-1 text-xs tabular-nums sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
            <p className="text-slate-500 dark:text-slate-400">Full voice &amp; AI</p>
            <p className="mt-0.5 font-display text-lg font-semibold text-emerald-700 dark:text-emerald-400">
              {tierCounts.full}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
            <p className="text-slate-500 dark:text-slate-400">AI + transcribe</p>
            <p className="mt-0.5 font-display text-lg font-semibold text-amber-700 dark:text-amber-400">
              {tierCounts.partial}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
            <p className="text-slate-500 dark:text-slate-400">Text-first AI</p>
            <p className="mt-0.5 font-display text-lg font-semibold text-slate-700 dark:text-slate-200">
              {tierCounts.text}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
            <p className="text-slate-500 dark:text-slate-400">RTL scripts</p>
            <p className="mt-0.5 font-display text-lg font-semibold text-blue-700 dark:text-blue-400">
              {tierCounts.rtl}
            </p>
          </div>
        </div>
      </section>

      {/* Data Controls */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Your learning data
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Export your saved vocabulary, sessions, and activity log as JSON, or clear local history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </button>

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Reset history</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetAllData();
                  setConfirmReset(false);
                }}
                className="rounded-xl bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800"
              >
                Confirm clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

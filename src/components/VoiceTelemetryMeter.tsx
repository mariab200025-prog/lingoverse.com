import { memo, useSyncExternalStore } from 'react';
import type { VoiceTelemetrySnapshot } from '../hooks/useVoiceActivityMonitor';
import type { SpeakingRoomPhase } from './VoiceActivityStage';

interface VoiceTelemetryMeterProps {
  variant: 'robot' | 'orb';
  phase: SpeakingRoomPhase;
  vadThreshold: number;
  subscribeTelemetry: (listener: () => void) => () => void;
  getTelemetry: () => VoiceTelemetrySnapshot;
}

export const VoiceTelemetryMeter = memo(function VoiceTelemetryMeter({
  variant,
  phase,
  vadThreshold,
  subscribeTelemetry,
  getTelemetry,
}: VoiceTelemetryMeterProps) {
  const telemetry = useSyncExternalStore(subscribeTelemetry, getTelemetry);

  if (variant === 'robot') {
    const levelPercent = Math.min(
      100,
      Math.max(0, Math.round(((telemetry.dbfs + 60) / 60) * 100))
    );
    const thresholdPercent = Math.min(92, Math.max(6, Math.round(vadThreshold * 620)));

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Voice activity meter</span>
          <span className="font-mono tabular-nums">
            {telemetry.dbfs} dBFS · gate {Math.round(vadThreshold * 1000)}
          </span>
        </div>
        <div
          className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
          role="meter"
          aria-label="Audio voice level"
          aria-valuemin={-60}
          aria-valuemax={0}
          aria-valuenow={telemetry.dbfs}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-75 ${
              phase === 'speaking' || phase === 'buffering_tts'
                ? 'bg-blue-600 dark:bg-blue-400'
                : telemetry.isVoiceActive
                  ? 'bg-emerald-600 dark:bg-emerald-400'
                  : 'bg-slate-400 dark:bg-slate-600'
            }`}
            style={{ width: `${levelPercent}%` }}
          />
          <div
            title="Voice activity detection gate"
            className="absolute top-0 bottom-0 w-0.5 bg-slate-900/50 dark:bg-white/60"
            style={{ left: `${thresholdPercent}%` }}
          />
        </div>
        {phase === 'listening' && telemetry.silenceProgress > 0.04 && (
          <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-300">
            <span>Silence pause detected — sending automatically</span>
            <span className="font-mono tabular-nums">
              {Math.round(telemetry.silenceProgress * 100)}%
            </span>
          </div>
        )}
      </div>
    );
  }

  // 'orb' stage variant
  const meterPct = Math.min(100, Math.round((telemetry.rms / 0.16) * 100));
  const thresholdPct = Math.min(95, Math.max(4, Math.round((vadThreshold / 0.16) * 100)));

  return (
    <div className="w-full max-w-md space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          Voice activity meter
          {telemetry.isVoiceActive && (phase === 'listening' || phase === 'voice_detected')
            ? ' · Active'
            : ''}
        </span>
        <span className="font-mono tabular-nums">
          {telemetry.dbfs} dBFS · gate {Math.round(vadThreshold * 1000)}
        </span>
      </div>
      <div
        className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        role="meter"
        aria-label="Live audio input level"
        aria-valuemin={-60}
        aria-valuemax={0}
        aria-valuenow={telemetry.dbfs}
      >
        <div
          className={`h-full rounded-full transition-transform duration-75 origin-left ${
            phase === 'speaking'
              ? 'bg-blue-600 dark:bg-blue-400'
              : telemetry.isVoiceActive
                ? 'bg-emerald-600 dark:bg-emerald-400'
                : 'bg-slate-400 dark:bg-slate-600'
          }`}
          style={{ transform: `scaleX(${Math.max(0.01, meterPct / 100)})` }}
        />
        <div
          aria-hidden="true"
          title={`VAD sensitivity gate: ${vadThreshold.toFixed(3)} RMS`}
          className="absolute top-0 bottom-0 w-0.5 bg-slate-900/70 dark:bg-white/80"
          style={{ left: `${thresholdPct}%` }}
        />
      </div>
      {telemetry.silenceProgress > 0.05 && (phase === 'listening' || phase === 'voice_detected') && (
        <div className="flex items-center justify-between text-[11px] text-amber-700 dark:text-amber-400">
          <span>Silence detected — sending turn automatically</span>
          <span className="font-mono tabular-nums">
            {Math.round(telemetry.silenceProgress * 100)}%
          </span>
        </div>
      )}
    </div>
  );
});

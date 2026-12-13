import { PhoneIncoming, PhoneOff, PhoneOutgoing, Video } from 'lucide-react';
import type { ActiveCallSession } from '../types';

interface IncomingCallBannerProps {
  incomingCall: ActiveCallSession | null;
  outgoingCall: ActiveCallSession | null;
  onAccept: () => void;
  onDecline: () => void;
  onCancelOutgoing: () => void;
}

export function IncomingCallBanner({
  incomingCall,
  outgoingCall,
  onAccept,
  onDecline,
  onCancelOutgoing,
}: IncomingCallBannerProps) {
  if (!incomingCall && !outgoingCall) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      className="fixed bottom-4 right-4 z-50 w-[min(92vw,360px)] space-y-2.5"
    >
      {incomingCall && (
        <div
          data-testid="incoming-call-banner"
          className="rounded-2xl border border-blue-200 bg-white p-4 shadow-xl dark:border-blue-800 dark:bg-[#111827]"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
              {incomingCall.mode === 'video' ? (
                <Video className="h-5 w-5" aria-hidden="true" />
              ) : (
                <PhoneIncoming className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                Incoming {incomingCall.mode === 'video' ? '1:1 Video Call' : 'Audio Call'}
              </p>
              <p className="mt-0.5 truncate font-display text-base font-semibold text-slate-900 dark:text-white">
                {incomingCall.callerName}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Ready to connect in a private room
              </p>
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="incoming-call-decline"
              onClick={onDecline}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/50"
            >
              <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Decline</span>
            </button>
            <button
              type="button"
              data-testid="incoming-call-accept"
              onClick={onAccept}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Accept</span>
            </button>
          </div>
        </div>
      )}

      {outgoingCall && (
        <div
          data-testid="outgoing-call-banner"
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-700 dark:bg-[#111827]"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <PhoneOutgoing className="h-4 w-4 animate-pulse" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Calling learner...
                </p>
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                  {outgoingCall.recipientName}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="outgoing-call-cancel"
              onClick={onCancelOutgoing}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

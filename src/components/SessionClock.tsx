import { memo, useEffect, useState, type MutableRefObject } from 'react';

interface SessionClockProps {
  sessionActive: boolean;
  isPaused: boolean;
  resetSignal: number;
  sessionSecondsRef: MutableRefObject<number>;
}

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const SessionClock = memo(function SessionClock({
  sessionActive,
  isPaused,
  resetSignal,
  sessionSecondsRef,
}: SessionClockProps) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    sessionSecondsRef.current = 0;
    setSeconds(0);
  }, [resetSignal, sessionSecondsRef]);

  useEffect(() => {
    if (!sessionActive || isPaused) return;
    const id = window.setInterval(() => {
      setSeconds((prev) => {
        const next = prev + 1;
        sessionSecondsRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionActive, isPaused, sessionSecondsRef]);

  return <span>{formatDuration(seconds)}</span>;
});

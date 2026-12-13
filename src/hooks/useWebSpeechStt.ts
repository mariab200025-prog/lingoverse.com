import { useCallback, useEffect, useRef, useState } from 'react';

// Browser Web Speech API type declarations (not always present in lib.dom)
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export interface UseWebSpeechSttOptions {
  lang: string;
  silenceAutoSendMs: number;
  autoCommitOnSilence: boolean;
  onFinalUtterance: (transcript: string, confidence: number | null) => void;
  onSpeechDetectedChange?: (speaking: boolean) => void;
}

export interface UseWebSpeechSttResult {
  isSupported: boolean;
  isListening: boolean;
  interimTranscript: string;
  finalTranscript: string;
  lastConfidence: number | null;
  error: string | null;
  start: () => boolean;
  stop: () => void;
  abort: () => void;
  commitCurrent: () => string;
  clearTranscript: () => void;
  clearError: () => void;
}

function describeSpeechError(code: string, lang: string): string | null {
  switch (code) {
    case 'aborted':
    case 'no-speech':
      return null; // Routine idle/abort states, not hard failures
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Speech recognition permission was denied by the browser. Allow microphone access or switch to Record & Transcribe.';
    case 'audio-capture':
      return 'No microphone input was detected for speech recognition.';
    case 'language-not-supported':
      return `Your browser's built-in Web Speech engine does not support "${lang}". Switch STT engine to "Cloud Record & Transcribe" to speak in this language.`;
    case 'network':
      return 'Browser speech recognition encountered a network issue. Try again or use "Cloud Record & Transcribe".';
    default:
      return `Speech recognition error (${code}). You can retry or switch to Record & Transcribe.`;
  }
}

export function useWebSpeechStt(options: UseWebSpeechSttOptions): UseWebSpeechSttResult {
  const isSupported = Boolean(getSpeechRecognitionCtor());
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldKeepListeningRef = useRef(false);
  const accumulatedFinalRef = useRef('');
  const latestInterimRef = useRef('');
  const confidenceSamplesRef = useRef<number[]>([]);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);

  // Store fresh callbacks/options in refs to avoid tearing down recognition mid-sentence
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const flushUtterance = useCallback((): string => {
    clearTimers();
    const combined = `${accumulatedFinalRef.current} ${latestInterimRef.current}`
      .replace(/\s+/g, ' ')
      .trim();
    const samples = confidenceSamplesRef.current;
    const avgConf =
      samples.length > 0
        ? Math.round((samples.reduce((a, b) => a + b, 0) / samples.length) * 1000) / 1000
        : null;

    accumulatedFinalRef.current = '';
    latestInterimRef.current = '';
    confidenceSamplesRef.current = [];
    setFinalTranscript('');
    setInterimTranscript('');

    if (combined) {
      setLastConfidence(avgConf);
      optionsRef.current.onFinalUtterance(combined, avgConf);
    }
    return combined;
  }, [clearTimers]);

  const scheduleAutoCommit = useCallback(() => {
    if (!optionsRef.current.autoCommitOnSilence) return;
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
    }
    const waitMs = Math.max(700, optionsRef.current.silenceAutoSendMs);
    silenceTimerRef.current = window.setTimeout(() => {
      const pending = `${accumulatedFinalRef.current} ${latestInterimRef.current}`.trim();
      if (pending) {
        flushUtterance();
      }
    }, waitMs);
  }, [flushUtterance]);

  const stop = useCallback(() => {
    shouldKeepListeningRef.current = false;
    clearTimers();
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already stopped
    }
    setIsListening(false);
    optionsRef.current.onSpeechDetectedChange?.(false);
  }, [clearTimers]);

  const abort = useCallback(() => {
    shouldKeepListeningRef.current = false;
    clearTimers();
    accumulatedFinalRef.current = '';
    latestInterimRef.current = '';
    confidenceSamplesRef.current = [];
    setFinalTranscript('');
    setInterimTranscript('');
    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore
    }
    setIsListening(false);
    optionsRef.current.onSpeechDetectedChange?.(false);
  }, [clearTimers]);

  const start = useCallback((): boolean => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Web Speech API is not supported in this browser. Use "Cloud Record & Transcribe" or type below.');
      return false;
    }

    setError(null);
    clearTimers();
    shouldKeepListeningRef.current = true;

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }

    const rec = new Ctor();
    rec.lang = optionsRef.current.lang || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setIsListening(true);
    };

    rec.onspeechstart = () => {
      optionsRef.current.onSpeechDetectedChange?.(true);
    };

    rec.onspeechend = () => {
      optionsRef.current.onSpeechDetectedChange?.(false);
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const alt = result[0];
        if (!alt) continue;
        if (result.isFinal) {
          const piece = alt.transcript.trim();
          if (piece) {
            accumulatedFinalRef.current = `${accumulatedFinalRef.current} ${piece}`.trim();
            if (typeof alt.confidence === 'number' && alt.confidence > 0) {
              confidenceSamplesRef.current.push(alt.confidence);
            }
          }
        } else {
          interim += alt.transcript;
        }
      }
      latestInterimRef.current = interim.trim();
      setFinalTranscript(accumulatedFinalRef.current);
      setInterimTranscript(latestInterimRef.current);
      scheduleAutoCommit();
    };

    rec.onerror = (event) => {
      const msg = describeSpeechError(event.error, rec.lang);
      if (msg) {
        setError(msg);
        if (
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed' ||
          event.error === 'audio-capture' ||
          event.error === 'language-not-supported'
        ) {
          shouldKeepListeningRef.current = false;
          setIsListening(false);
        }
      }
    };

    rec.onend = () => {
      optionsRef.current.onSpeechDetectedChange?.(false);
      if (shouldKeepListeningRef.current) {
        // Keep session alive gently across Chrome's automatic idle disconnects
        restartTimerRef.current = window.setTimeout(() => {
          if (!shouldKeepListeningRef.current) return;
          try {
            rec.lang = optionsRef.current.lang || 'en-US';
            rec.start();
          } catch {
            setIsListening(false);
            shouldKeepListeningRef.current = false;
          }
        }, 250);
      } else {
        setIsListening(false);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      shouldKeepListeningRef.current = false;
      setIsListening(false);
      setError(err instanceof Error ? err.message : 'Could not start speech recognition.');
      return false;
    }
  }, [clearTimers, scheduleAutoCommit]);

  // If language changes while listening, gently restart recognition with new locale
  useEffect(() => {
    if (isListening && shouldKeepListeningRef.current && recognitionRef.current) {
      if (recognitionRef.current.lang !== options.lang) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    }
  }, [options.lang, isListening]);

  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      clearTimers();
      try {
        if (recognitionRef.current) {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        }
      } catch {
        // ignore
      }
    };
  }, [clearTimers]);

  const clearTranscript = useCallback(() => {
    accumulatedFinalRef.current = '';
    latestInterimRef.current = '';
    confidenceSamplesRef.current = [];
    setFinalTranscript('');
    setInterimTranscript('');
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    isSupported,
    isListening,
    interimTranscript,
    finalTranscript,
    lastConfidence,
    error,
    start,
    stop,
    abort,
    commitCurrent: flushUtterance,
    clearTranscript,
    clearError,
  };
}

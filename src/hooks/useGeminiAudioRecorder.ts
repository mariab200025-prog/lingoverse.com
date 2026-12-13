import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeAudioClip } from '../services/apiClient';

export interface UseGeminiAudioRecorderResult {
  isSupported: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  durationSec: number;
  error: string | null;
  startRecording: (stream: MediaStream) => boolean;
  stopAndTranscribe: (targetLangName: string) => Promise<string | null>;
  cancelRecording: () => void;
  clearError: () => void;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported?.(mime)) return mime;
  }
  return 'audio/webm';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio clip.'));
    reader.readAsDataURL(blob);
  });
}

export function useGeminiAudioRecorder(): UseGeminiAudioRecorderResult {
  const isSupported = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>('audio/webm');
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancelRecording = useCallback(() => {
    stopTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    setIsRecording(false);
    setDurationSec(0);
  }, [stopTimer]);

  const startRecording = useCallback(
    (stream: MediaStream): boolean => {
      if (!isSupported) {
        setError('Audio clip recording is not supported in this browser.');
        return false;
      }
      cancelRecording();
      setError(null);

      try {
        const mime = pickSupportedMimeType();
        mimeRef.current = mime;
        const recorder = new MediaRecorder(stream, { mimeType: mime });
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.start(250);
        recorderRef.current = recorder;
        startedAtRef.current = Date.now();
        setIsRecording(true);
        setDurationSec(0);

        timerRef.current = window.setInterval(() => {
          setDurationSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
        }, 250);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start audio recording.');
        return false;
      }
    },
    [cancelRecording, isSupported]
  );

  const stopAndTranscribe = useCallback(
    async (targetLangName: string): Promise<string | null> => {
      const rec = recorderRef.current;
      if (!rec || rec.state === 'inactive') {
        setIsRecording(false);
        stopTimer();
        return null;
      }

      stopTimer();
      setIsRecording(false);

      const blob = await new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          const full = new Blob(chunksRef.current, { type: mimeRef.current });
          chunksRef.current = [];
          resolve(full);
        };
        try {
          rec.stop();
        } catch {
          resolve(new Blob(chunksRef.current, { type: mimeRef.current }));
        }
      });

      recorderRef.current = null;
      setDurationSec(0);

      if (blob.size < 400) {
        setError('Recording was too short. Hold and speak for at least one second.');
        return null;
      }

      setIsTranscribing(true);
      setError(null);
      try {
        const audioBase64 = await blobToBase64(blob);
        const { transcript } = await transcribeAudioClip({
          audioBase64,
          mimeType: mimeRef.current,
          targetLang: targetLangName,
        });
        setIsTranscribing(false);
        if (!transcript.trim()) {
          setError('No clear speech was detected in that recording. Try speaking closer to the mic.');
          return null;
        }
        return transcript.trim();
      } catch (err) {
        setIsTranscribing(false);
        setError(err instanceof Error ? err.message : 'Transcription failed.');
        return null;
      }
    },
    [stopTimer]
  );

  useEffect(() => {
    return () => {
      cancelRecording();
    };
  }, [cancelRecording]);

  const clearError = useCallback(() => setError(null), []);

  return {
    isSupported,
    isRecording,
    isTranscribing,
    durationSec,
    error,
    startRecording,
    stopAndTranscribe,
    cancelRecording,
    clearError,
  };
}

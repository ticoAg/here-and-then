import type { Language } from '@hereandthen/core';
import { useCallback, useEffect, useRef, useState } from 'react';

import { transcriber, TranscriberError, type TranscriptionResult } from '@/platform/transcriber';

export type TranscriptionState =
  | { status: 'idle' }
  /** Fetching the speech model; `progress` is 0 to 1. */
  | { status: 'downloading'; progress: number }
  | { status: 'running'; progress: number }
  | { status: 'done' }
  | { status: 'error'; code: TranscriberError['code'] | 'unknown'; message: string };

/**
 * Transcribes one audio file: makes sure the model is on the device (downloading it on first
 * use), then runs it. Cancels when the screen goes away. `run` resolves to the result, or to null
 * when it failed (the state says why) or was cancelled.
 */
export function useTranscription() {
  const [state, setState] = useState<TranscriptionState>({ status: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);

  const set = useCallback((next: TranscriptionState) => {
    if (mounted.current) setState(next);
  }, []);

  const run = useCallback(
    async (
      fileUri: string,
      language: Language | undefined,
    ): Promise<TranscriptionResult | null> => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      try {
        set({ status: 'downloading', progress: 0 });
        await transcriber.ensureModel((progress) => set({ status: 'downloading', progress }), {
          signal: controller.signal,
        });
        set({ status: 'running', progress: 0 });
        const result = await transcriber.transcribe(fileUri, language, {
          signal: controller.signal,
          onProgress: (progress) => set({ status: 'running', progress }),
        });
        set({ status: 'done' });
        return result;
      } catch (error) {
        if ((error as Error).name === 'AbortError') {
          set({ status: 'idle' });
          return null;
        }
        if (error instanceof TranscriberError) {
          set({ status: 'error', code: error.code, message: error.message });
        } else {
          set({
            status: 'error',
            code: 'unknown',
            message: error instanceof Error ? error.message : String(error),
          });
        }
        return null;
      }
    },
    [set],
  );

  const cancel = useCallback(() => abort.current?.abort(), []);
  const reset = useCallback(() => set({ status: 'idle' }), [set]);

  return { state, run, cancel, reset };
}

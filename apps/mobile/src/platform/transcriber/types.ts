// Contract of the Transcriber capability (docs/tech-stack.md 3.3): on-device speech to text with
// whisper.rn. The multilingual model is downloaded from R2 on first use.

import type { Language } from '@hereandthen/core';

export type TranscriptionResult = {
  text: string;
  /** Language the model detected or was given (`zh`, `ja`, `en`...). */
  language: string;
  /** Wall time the transcription took, for the S4 measurements. */
  elapsedMs: number;
};

export type ModelInfo = {
  /** Identifier of the model, for example `ggml-small`. */
  id: string;
  sizeBytes: number;
  /** Downloaded and ready. */
  ready: boolean;
};

export interface Transcriber {
  /** False when the native library is not part of this build. All other calls then do nothing. */
  isSupported(): boolean;
  /** The model that `ensureModel` makes ready. Null when unsupported. */
  getModel(): Promise<ModelInfo | null>;
  /**
   * Downloads the model if it is not on the device. `onProgress` gets values from 0 to 1.
   * Resolves when the model is ready; rejects when offline or the download fails.
   */
  ensureModel(onProgress: (fraction: number) => void): Promise<void>;
  /**
   * Transcribes an audio file (a path or `file://` URI). `lang` is a hint; omit it to let the
   * model detect the language. Rejects when the model is not ready.
   */
  transcribe(file: string, lang?: Language): Promise<TranscriptionResult>;
}

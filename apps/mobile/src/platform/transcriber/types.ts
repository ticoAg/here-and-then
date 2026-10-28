// Contract of the Transcriber capability (docs/tech-stack.md 3.3): on-device speech to text with
// whisper.rn. The multilingual model is downloaded from R2 on first use.
//
// The first members (`isSupported`, `getModel`, `ensureModel(onProgress)`, `transcribe(file, lang)`)
// are the foundation's contract; the rest was added for the S4 spike (several models, timings,
// a download location that can be overridden at run time) and every addition is optional to call.

import type { Language } from '@hereandthen/core';

export type TranscriptionResult = {
  text: string;
  /** Language the model detected or was given (`zh`, `ja`, `en`...). */
  language: string;
  /** Wall time the transcription took (decoding only, without loading the model), for S4. */
  elapsedMs: number;
  /** Time spent loading the model into memory for this call; 0 when it was already loaded. */
  loadMs: number;
  /** The model that produced the text. */
  modelId: string;
};

export type ModelInfo = {
  /** Identifier of the model, for example `base` or `small-q5_1`. */
  id: string;
  /** Nominal download size. */
  sizeBytes: number;
  /** Downloaded and ready. */
  ready: boolean;
  /** Quantized variant. */
  quantized: boolean;
  /** Size of the file on the device when `ready`. */
  sizeOnDeviceBytes?: number;
};

export type EnsureModelOptions = {
  /** Which model; default is the selected one. */
  modelId?: string;
  /** Cancels the download. The promise then rejects with an `AbortError`. */
  signal?: AbortSignal;
};

export type TranscribeOptions = {
  /** Which model; default is the selected one. It must be downloaded. */
  modelId?: string;
  /** Decoding threads; default lets whisper.cpp choose. */
  maxThreads?: number;
  /** Progress from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Stops the transcription; the promise then rejects with an `AbortError`. */
  signal?: AbortSignal;
};

/** Why `ensureModel` failed, so a screen can word it. */
export type TranscriberErrorCode =
  | 'unsupported'
  /** No download location is configured (no R2 bucket yet). */
  | 'not-configured'
  | 'offline'
  | 'download-failed'
  | 'not-ready'
  | 'failed';

export class TranscriberError extends Error {
  readonly code: TranscriberErrorCode;
  constructor(code: TranscriberErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'TranscriberError';
    this.code = code;
  }
}

export interface Transcriber {
  /** False when the native library is not part of this build. All other calls then do nothing. */
  isSupported(): boolean;
  /** Whether models can be downloaded: a base URL is configured (`appConfig.modelBaseUrl`) or set. */
  canDownload(): boolean;
  /** The model that `ensureModel` makes ready. Null when unsupported. */
  getModel(): Promise<ModelInfo | null>;
  /** Every model of the catalog with its state on this device. Empty when unsupported. */
  listModels(): Promise<ModelInfo[]>;
  /** Chooses the model used when a call names none. */
  selectModel(id: string): void;
  /** Where models are downloaded from; null restores `appConfig.modelBaseUrl`. For the S4 tool. */
  setModelBaseUrl(url: string | null): void;
  /** Deletes a downloaded model from the device. */
  deleteModel(id: string): Promise<void>;
  /**
   * Downloads the model if it is not on the device. `onProgress` gets values from 0 to 1.
   * Resolves when the model is ready; rejects with a `TranscriberError` when it is not configured,
   * the device is offline or the download fails.
   */
  ensureModel(onProgress: (fraction: number) => void, options?: EnsureModelOptions): Promise<void>;
  /**
   * Transcribes an audio file (a path or `file://` URI; 16-bit PCM WAV). `lang` is a hint; omit
   * it to let the model detect the language. Rejects with a `TranscriberError` when the model is
   * not ready.
   */
  transcribe(
    file: string,
    lang?: Language,
    options?: TranscribeOptions,
  ): Promise<TranscriptionResult>;
  /** Frees the loaded model. It is loaded again by the next `transcribe`. */
  release(): Promise<void>;
}

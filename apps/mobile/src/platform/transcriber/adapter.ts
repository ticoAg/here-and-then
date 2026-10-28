import {
  DEFAULT_WHISPER_MODEL_ID,
  WHISPER_MODELS,
  whisperModelById,
  whisperModelUrl,
  type Language,
} from '@hereandthen/core';
import { File } from 'expo-file-system';
import { TurboModuleRegistry } from 'react-native';

import { appConfig } from '../app-config';
import { mediaFiles } from '../media-files';
import {
  TranscriberError,
  type EnsureModelOptions,
  type ModelInfo,
  type TranscribeOptions,
  type Transcriber,
  type TranscriptionResult,
} from './types';

// whisper.rn (whisper.cpp) behind the Transcriber contract. The library is autolinked by Expo
// prebuild (it has no config plugin and needs none: the CMake build compiles whisper.cpp). Its JS
// is required lazily, after checking that the native module is in this build, so a build without
// it still starts.

/**
 * The part of whisper.rn this adapter uses. It is declared here rather than imported because
 * TypeScript would then check whisper.rn's own sources (its `react-native` export condition
 * points at .ts files that do not pass this project's compiler options).
 */
type WhisperContext = {
  transcribe(
    file: string,
    options: {
      language?: string;
      prompt?: string;
      maxThreads?: number;
      onProgress?: (percent: number) => void;
    },
  ): {
    stop(): Promise<void>;
    promise: Promise<{ result: string; language: string; isAborted: boolean }>;
  };
  release(): Promise<void>;
};
type WhisperRn = {
  initWhisper(options: { filePath: string; useGpu?: boolean }): Promise<WhisperContext>;
};

const MODEL_DIR = 'models/whisper';
/** A model loaded into memory is freed after this long without a transcription. */
const IDLE_RELEASE_MS = 60_000;
/** Anything smaller than this is an error page or a cut-off download, not a model. */
const MIN_MODEL_BYTES = 10 * 1024 * 1024;

const relPathOf = (file: string) => `${MODEL_DIR}/${file}`;

let whisperRn: WhisperRn | null | undefined;

function library(): WhisperRn | null {
  if (whisperRn !== undefined) return whisperRn;
  whisperRn = null;
  if (TurboModuleRegistry.get('RNWhisper') != null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      whisperRn = require('whisper.rn/index') as WhisperRn;
    } catch {
      whisperRn = null;
    }
  }
  return whisperRn;
}

let selectedId = DEFAULT_WHISPER_MODEL_ID;
let baseUrlOverride: string | null = null;

const baseUrl = () => baseUrlOverride ?? appConfig.modelBaseUrl;

const abortError = () => {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
};

function modelOrThrow(id: string) {
  const model = whisperModelById(id);
  if (!model) throw new TranscriberError('failed', `unknown model ${id}`);
  return model;
}

function infoOf(id: string): ModelInfo {
  const model = modelOrThrow(id);
  const rel = relPathOf(model.file);
  const ready = mediaFiles.exists(rel);
  return {
    id: model.id,
    sizeBytes: model.sizeBytes,
    quantized: model.quantized,
    ready,
    sizeOnDeviceBytes: ready ? mediaFiles.size(rel) : undefined,
  };
}

// ---- download ---------------------------------------------------------------------------------

type Download = { promise: Promise<void>; listeners: Set<(fraction: number) => void> };
const downloads = new Map<string, Download>();

function classifyDownloadError(error: unknown): TranscriberError {
  const message = error instanceof Error ? error.message : String(error);
  const offline = /network|resolve host|timed out|timeout|connect|offline|unreachable|ENOTFOUND/i;
  return new TranscriberError(offline.test(message) ? 'offline' : 'download-failed', message);
}

async function download(id: string, url: string, notify: (fraction: number) => void) {
  const model = modelOrThrow(id);
  const rel = relPathOf(model.file);
  const partRel = `${rel}.part`;
  mediaFiles.ensureDir(MODEL_DIR);
  mediaFiles.remove(partRel);
  let totalBytes = -1;
  try {
    await File.downloadFileAsync(url, new File(mediaFiles.uriOf(partRel)), {
      idempotent: true,
      onProgress: ({ bytesWritten, totalBytes: total }) => {
        totalBytes = total;
        const expected = total > 0 ? total : model.sizeBytes;
        notify(Math.min(1, bytesWritten / expected));
      },
    });
    const size = mediaFiles.size(partRel);
    if (size < MIN_MODEL_BYTES || (totalBytes > 0 && size !== totalBytes)) {
      throw new Error(`incomplete download (${size} bytes)`);
    }
    await mediaFiles.moveInto(mediaFiles.uriOf(partRel), rel);
    notify(1);
  } catch (error) {
    mediaFiles.remove(partRel);
    throw error;
  }
}

// ---- loaded model -------------------------------------------------------------------------------

let loaded: { id: string; context: WhisperContext } | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let running = 0;

async function releaseLoaded() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const current = loaded;
  loaded = null;
  if (current) {
    try {
      await current.context.release();
    } catch {
      // Already gone.
    }
  }
}

function scheduleIdleRelease() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (running === 0) void releaseLoaded();
  }, IDLE_RELEASE_MS);
}

async function contextFor(id: string): Promise<{ context: WhisperContext; loadMs: number }> {
  const lib = library();
  if (!lib) throw new TranscriberError('unsupported');
  if (loaded?.id === id) return { context: loaded.context, loadMs: 0 };
  await releaseLoaded();
  const model = modelOrThrow(id);
  const started = Date.now();
  // GPU is an iOS-only option of whisper.rn; Android runs on the CPU.
  const context = await lib.initWhisper({
    filePath: mediaFiles.uriOf(relPathOf(model.file)),
    useGpu: false,
  });
  loaded = { id, context };
  return { context, loadMs: Date.now() - started };
}

// ---- language -----------------------------------------------------------------------------------

const WHISPER_LANGUAGE: Record<Language, string> = { 'zh-Hans': 'zh', ja: 'ja', en: 'en' };

/**
 * Whisper writes Chinese in Traditional characters about as often as in Simplified ones unless
 * the prompt is in Simplified Chinese; this sentence nudges it. (Not yet checked on a phone: S4.)
 */
const SIMPLIFIED_PROMPT = '以下是普通话的句子，使用简体中文。';

export const transcriber: Transcriber = {
  isSupported: () => library() != null,

  canDownload: () => whisperModelUrl(baseUrl(), selectedId) != null,

  async getModel() {
    return library() ? infoOf(selectedId) : null;
  },

  async listModels() {
    return library() ? WHISPER_MODELS.map((m) => infoOf(m.id)) : [];
  },

  selectModel(id) {
    if (whisperModelById(id)) selectedId = id;
  },

  setModelBaseUrl(url) {
    baseUrlOverride = url && url.trim() !== '' ? url.trim() : null;
  },

  async deleteModel(id) {
    const model = modelOrThrow(id);
    if (loaded?.id === id) await releaseLoaded();
    mediaFiles.remove(relPathOf(model.file));
  },

  async ensureModel(onProgress, options: EnsureModelOptions = {}) {
    if (!library()) throw new TranscriberError('unsupported');
    const id = options.modelId ?? selectedId;
    if (infoOf(id).ready) {
      onProgress(1);
      return;
    }
    const url = whisperModelUrl(baseUrl(), id);
    if (!url) throw new TranscriberError('not-configured');

    let entry = downloads.get(id);
    if (!entry) {
      const listeners = new Set<(fraction: number) => void>();
      const promise = download(id, url, (f) => listeners.forEach((l) => l(f)))
        .catch((error: unknown) => {
          throw classifyDownloadError(error);
        })
        .finally(() => downloads.delete(id));
      entry = { promise, listeners };
      downloads.set(id, entry);
    }
    entry.listeners.add(onProgress);
    const { signal } = options;
    try {
      if (!signal) return await entry.promise;
      // A caller that gives up stops waiting; the download itself finishes for the others.
      await Promise.race([
        entry.promise,
        new Promise<never>((_, reject) => {
          if (signal.aborted) reject(abortError());
          signal.addEventListener('abort', () => reject(abortError()), { once: true });
        }),
      ]);
    } finally {
      entry.listeners.delete(onProgress);
    }
  },

  async transcribe(file, lang, options: TranscribeOptions = {}): Promise<TranscriptionResult> {
    if (!library()) throw new TranscriberError('unsupported');
    const id = options.modelId ?? selectedId;
    if (!infoOf(id).ready) throw new TranscriberError('not-ready');
    if (options.signal?.aborted) throw abortError();

    running += 1;
    try {
      const { context, loadMs } = await contextFor(id);
      const started = Date.now();
      const task = context.transcribe(file, {
        language: lang ? WHISPER_LANGUAGE[lang] : 'auto',
        prompt: lang === 'zh-Hans' ? SIMPLIFIED_PROMPT : undefined,
        maxThreads: options.maxThreads,
        onProgress: options.onProgress ? (p) => options.onProgress?.(p / 100) : undefined,
      });
      const onAbort = () => void task.stop();
      options.signal?.addEventListener('abort', onAbort, { once: true });
      let result;
      try {
        result = await task.promise;
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
      }
      if (result.isAborted) throw abortError();
      return {
        text: result.result.trim(),
        language: result.language,
        elapsedMs: Date.now() - started,
        loadMs,
        modelId: id,
      };
    } catch (error) {
      if (error instanceof TranscriberError || (error as Error).name === 'AbortError') throw error;
      throw new TranscriberError('failed', error instanceof Error ? error.message : String(error));
    } finally {
      running -= 1;
      scheduleIdleRelease();
    }
  },

  release: releaseLoaded,
};

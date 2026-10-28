// The speech models voice notes can be transcribed with (docs/tech-stack.md 3.3, spike S4). They
// are whisper.cpp ggml files of the multilingual models: `ggml-<id>.bin`, mirrored in the project's
// R2 bucket and downloaded on first use. The mirror is a copy of
// https://huggingface.co/ggerganov/whisper.cpp (same file names), so uploading is a copy.

export type WhisperModel = {
  /** Short name used everywhere in the app: `tiny`, `base-q5_1`... */
  id: string;
  /** File name in the bucket and on the device. */
  file: string;
  /** Nominal download size in bytes (the whisper.cpp model table; the real file differs a little). */
  sizeBytes: number;
  /** Quantized (q5_1): a third of the size, a little less accurate. */
  quantized: boolean;
  /** `tiny`, `base` or `small`. */
  family: 'tiny' | 'base' | 'small';
};

const MIB = 1024 * 1024;

/** Sizes: whisper.cpp's model table (75, 142 and 466 MiB) and the Hugging Face listing for q5_1. */
export const WHISPER_MODELS: readonly WhisperModel[] = [
  { id: 'tiny', file: 'ggml-tiny.bin', sizeBytes: 75 * MIB, quantized: false, family: 'tiny' },
  { id: 'base', file: 'ggml-base.bin', sizeBytes: 142 * MIB, quantized: false, family: 'base' },
  { id: 'small', file: 'ggml-small.bin', sizeBytes: 466 * MIB, quantized: false, family: 'small' },
  {
    id: 'tiny-q5_1',
    file: 'ggml-tiny-q5_1.bin',
    sizeBytes: 31 * MIB,
    quantized: true,
    family: 'tiny',
  },
  {
    id: 'base-q5_1',
    file: 'ggml-base-q5_1.bin',
    sizeBytes: 57 * MIB,
    quantized: true,
    family: 'base',
  },
  {
    id: 'small-q5_1',
    file: 'ggml-small-q5_1.bin',
    sizeBytes: 181 * MIB,
    quantized: true,
    family: 'small',
  },
];

/**
 * The model voice notes use until S4 has been run on a phone and decided it. `base` is a
 * placeholder between size and accuracy, not a measured choice: replace it with the S4 result.
 */
export const DEFAULT_WHISPER_MODEL_ID = 'base';

export function whisperModelById(id: string): WhisperModel | undefined {
  return WHISPER_MODELS.find((m) => m.id === id);
}

/**
 * Where a model is downloaded from, or null when no base URL is configured (there is no bucket
 * yet in a fresh checkout) or the model is unknown.
 */
export function whisperModelUrl(baseUrl: string, id: string): string | null {
  const model = whisperModelById(id);
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!model || base === '') return null;
  return `${base}/${model.file}`;
}

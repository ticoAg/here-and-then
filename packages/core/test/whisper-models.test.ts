import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WHISPER_MODEL_ID,
  WHISPER_MODELS,
  whisperModelById,
  whisperModelUrl,
} from '../src';

describe('whisper model catalog', () => {
  it('has unique ids and file names, and the default exists', () => {
    expect(new Set(WHISPER_MODELS.map((m) => m.id)).size).toBe(WHISPER_MODELS.length);
    expect(new Set(WHISPER_MODELS.map((m) => m.file)).size).toBe(WHISPER_MODELS.length);
    expect(whisperModelById(DEFAULT_WHISPER_MODEL_ID)).toBeDefined();
  });

  it('only lists multilingual models: no ".en" files', () => {
    for (const m of WHISPER_MODELS) expect(m.file).not.toContain('.en');
  });

  it('makes quantized files smaller than the full model of the same family', () => {
    for (const q of WHISPER_MODELS.filter((m) => m.quantized)) {
      const full = WHISPER_MODELS.find((m) => !m.quantized && m.family === q.family)!;
      expect(q.sizeBytes).toBeLessThan(full.sizeBytes);
    }
  });
});

describe('whisperModelUrl', () => {
  it('joins the base and the file without doubling slashes', () => {
    expect(whisperModelUrl('https://models.example.com/whisper/', 'base')).toBe(
      'https://models.example.com/whisper/ggml-base.bin',
    );
    expect(whisperModelUrl('https://m.example.com', 'tiny-q5_1')).toBe(
      'https://m.example.com/ggml-tiny-q5_1.bin',
    );
  });

  it('is null when nothing is configured or the model is unknown', () => {
    expect(whisperModelUrl('', 'base')).toBeNull();
    expect(whisperModelUrl('   ', 'base')).toBeNull();
    expect(whisperModelUrl('https://m.example.com', 'large')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  meetsRoundTripLimit,
  s3Paragraphs,
  S3_ROUND_TRIP_LIMIT_MS,
  summarizeTimings,
} from '../src';

describe('s3Paragraphs', () => {
  it('makes exactly the asked number of characters in paragraphs of at most 240', () => {
    for (const language of ['zh', 'ja', 'en'] as const) {
      const paragraphs = s3Paragraphs(language, 5000);
      expect(paragraphs.join('').length).toBe(5000);
      expect(paragraphs.every((p) => p.length > 0 && p.length <= 240)).toBe(true);
      expect(paragraphs).toHaveLength(Math.ceil(5000 / 240));
    }
  });

  it('uses the script of the language', () => {
    expect(s3Paragraphs('zh', 20)[0]).toMatch(/^[一-鿿，。]+$/);
    expect(s3Paragraphs('ja', 40).join('')).toMatch(/[぀-ゟ]/);
    expect(s3Paragraphs('en', 50)[0]).toMatch(/^We crossed/);
  });

  it('handles zero and odd sizes', () => {
    expect(s3Paragraphs('en', 0)).toEqual([]);
    expect(s3Paragraphs('en', -5)).toEqual([]);
    expect(s3Paragraphs('zh', 1)).toHaveLength(1);
    expect(s3Paragraphs('zh', 12.9).join('')).toHaveLength(12);
  });
});

describe('summarizeTimings', () => {
  it('has nothing to say without samples', () => {
    expect(summarizeTimings([])).toBeNull();
    expect(meetsRoundTripLimit(null)).toBeNull();
  });

  it('gives the median and the nearest-rank 95th percentile', () => {
    const odd = summarizeTimings([30, 10, 20]);
    expect(odd).toEqual({ n: 3, min: 10, median: 20, p95: 30, max: 30 });
    const even = summarizeTimings([4, 1, 3, 2]);
    expect(even).toMatchObject({ median: 2.5, p95: 4 });
    const twenty = summarizeTimings(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(twenty).toMatchObject({ n: 20, median: 10.5, p95: 19, min: 1, max: 20 });
    expect(summarizeTimings([7])).toEqual({ n: 1, min: 7, median: 7, p95: 7, max: 7 });
  });

  it('does not change its input', () => {
    const samples = [3, 1, 2];
    summarizeTimings(samples);
    expect(samples).toEqual([3, 1, 2]);
  });

  it('checks the 200 ms criterion on both the median and the p95', () => {
    expect(S3_ROUND_TRIP_LIMIT_MS).toBe(200);
    expect(meetsRoundTripLimit(summarizeTimings([50, 60, 70, 80, 90]))).toBe(true);
    // A good median with a slow tail does not pass.
    const slowTail = [...Array.from({ length: 18 }, () => 50), 400, 500];
    expect(meetsRoundTripLimit(summarizeTimings(slowTail))).toBe(false);
    expect(meetsRoundTripLimit(summarizeTimings([200, 200]))).toBe(true);
  });
});

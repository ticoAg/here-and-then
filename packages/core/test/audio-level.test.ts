import { describe, expect, it } from 'vitest';
import { formatClock, pcm16Level, pcmLevel, pushLevel, realTimeFactor } from '../src';

describe('pcm16Level', () => {
  it('is 0 for silence and for no samples', () => {
    expect(pcm16Level(new Int16Array(100))).toBe(0);
    expect(pcm16Level([])).toBe(0);
  });

  it('is 1 at full scale and clamps above it', () => {
    expect(pcm16Level(new Int16Array(100).fill(-32768))).toBe(1);
    expect(pcmLevel([2, -2, 2], 1)).toBe(1);
  });

  it('maps -30 dBFS to the middle of the meter', () => {
    // Constant amplitude 10^(-30/20) of full scale has RMS equal to that amplitude.
    const amplitude = Math.round(32768 * 10 ** (-30 / 20));
    expect(pcm16Level(new Int16Array(64).fill(amplitude))).toBeCloseTo(0.5, 2);
  });

  it('is louder for louder input', () => {
    const quiet = pcm16Level(new Int16Array(64).fill(100));
    const loud = pcm16Level(new Int16Array(64).fill(10_000));
    expect(loud).toBeGreaterThan(quiet);
  });
});

describe('pushLevel', () => {
  it('appends and keeps the newest values', () => {
    expect(pushLevel([1, 2], 3, 5)).toEqual([1, 2, 3]);
    expect(pushLevel([1, 2, 3], 4, 3)).toEqual([2, 3, 4]);
  });
});

describe('formatClock', () => {
  it('shows minutes and seconds, and hours only when needed', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(23_999)).toBe('00:23');
    expect(formatClock(61_000)).toBe('01:01');
    expect(formatClock(3_723_000)).toBe('1:02:03');
    expect(formatClock(-5)).toBe('00:00');
  });
});

describe('realTimeFactor', () => {
  it('divides processing time by audio length', () => {
    expect(realTimeFactor(30_000, 60_000)).toBe(0.5);
    expect(realTimeFactor(90_000, 60_000)).toBe(1.5);
  });

  it('is null without an audio length', () => {
    expect(realTimeFactor(1_000, 0)).toBeNull();
  });
});

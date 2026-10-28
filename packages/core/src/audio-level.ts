// Level meter of the voice recorder: PCM samples in, bar heights out.

/** Quietest level that still moves the meter, in dBFS. Anything below counts as silence. */
export const METER_FLOOR_DB = -60;

/** Root-mean-square of PCM samples as a level from 0 (silence) to 1 (full scale). */
export function pcmLevel(samples: ArrayLike<number>, fullScale: number): number {
  const n = samples.length;
  if (n === 0 || fullScale <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = samples[i]! / fullScale;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / n);
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / -METER_FLOOR_DB));
}

/** Level of signed 16-bit samples. */
export const pcm16Level = (samples: ArrayLike<number>) => pcmLevel(samples, 32768);

/** Appends `level` and keeps the newest `max` values. */
export function pushLevel(levels: readonly number[], level: number, max: number): number[] {
  const next = [...levels, level];
  return next.length > max ? next.slice(next.length - max) : next;
}

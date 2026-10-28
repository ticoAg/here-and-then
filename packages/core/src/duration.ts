/** `23000` as "00:23", `3_723_000` as "1:02:03". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Real-time factor of a transcription: processing time divided by audio length. Below 1 is faster
 * than real time. Null when the audio length is unknown.
 */
export function realTimeFactor(elapsedMs: number, audioMs: number): number | null {
  return audioMs > 0 ? elapsedMs / audioMs : null;
}

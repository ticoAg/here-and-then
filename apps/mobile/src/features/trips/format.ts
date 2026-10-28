import { localParts } from '@hereandthen/core';
import type { TFunction } from 'i18next';

/** The device's current UTC offset in minutes east. */
export function deviceOffsetMin(atMs: number = Date.now()): number {
  return -new Date(atMs).getTimezoneOffset() || 0;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `08:10` in the wall clock of `offsetMin` (default: the device's). */
export function formatClock(ms: number, offsetMin: number = deviceOffsetMin(ms)): string {
  const p = localParts(ms, offsetMin);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** `2:05` / `1:02:09`: the length of a recording. */
export function formatDuration(ms: number | null): string {
  const total = Math.max(0, Math.round((ms ?? 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * `7月17日` / `Jul 17`. `t` is `useTranslation('trips').t`; month names come from the timeline
 * namespace so the whole app words months the same way.
 */
export function formatShortDate(
  t: TFunction,
  ms: number,
  offsetMin: number = deviceOffsetMin(ms),
): string {
  const p = localParts(ms, offsetMin);
  return t('date', { month: t(`timeline:months.${p.month}`), day: p.day });
}

/** `7月17日 – 7月19日`, or the one date when both ends fall on the same day. */
export function formatDateRange(
  t: TFunction,
  startMs: number,
  endMs: number,
  offsetMin: number = deviceOffsetMin(startMs),
): string {
  const a = formatShortDate(t, startMs, offsetMin);
  const b = formatShortDate(t, endMs, offsetMin);
  return a === b ? a : t('dateRange', { start: a, end: b });
}

/** Kilometers for the stats: one decimal below 100 km, whole numbers above. */
export function formatKm(distanceM: number): string {
  const km = distanceM / 1000;
  if (km >= 100) return String(Math.round(km));
  return String(Math.round(km * 10) / 10);
}

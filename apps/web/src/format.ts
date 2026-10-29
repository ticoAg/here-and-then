import type { WebLang } from './lang';

// Number, date and distance formatting for the pages. Dates of a trip are calendar days in the
// trip's own time zone (`YYYY-MM-DD`) and are shown as that day, so everything is formatted in UTC.

const LOCALES: Record<WebLang, string> = { en: 'en', 'zh-Hans': 'zh-Hans', ja: 'ja' };

export function formatNumber(lang: WebLang, n: number, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits }).format(n);
}

/** `850 m` below a kilometre, `14.2 km` from there. */
export function formatDistance(lang: WebLang, meters: number): string {
  if (meters < 1000) return `${formatNumber(lang, Math.round(meters))} m`;
  return `${formatNumber(lang, meters / 1000, meters < 10_000 ? 2 : 1)} km`;
}

const longDate = (lang: WebLang) =>
  new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: 'long', timeZone: 'UTC' });

/** A `YYYY-MM-DD` day as text, or null when it is not a valid date. */
export function formatDay(lang: WebLang, ymd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const date = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : longDate(lang).format(date);
}

/** UTC ms as a date (used for the publish date of a blog that has no trip dates). */
export function formatInstant(lang: WebLang, ms: number): string | null {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : longDate(lang).format(date);
}

/** `start`, or `start – end` when the trip spans more than one day. */
export function formatDayRange(
  lang: WebLang,
  start: string | null,
  end: string | null,
): string | null {
  const from = start ? formatDay(lang, start) : null;
  const to = end && end !== start ? formatDay(lang, end) : null;
  if (from && to) return `${from} – ${to}`;
  return from ?? to;
}

/** `14:16` for a UTC instant and the UTC offset (minutes east) where it happened; empty without an offset. */
export function formatLocalTime(time: number, offsetMin: number | null): string {
  if (offsetMin === null || !Number.isFinite(time)) return '';
  const date = new Date(time + offsetMin * 60_000);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

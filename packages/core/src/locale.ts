/** UI languages of the first release (docs/tech-stack.md, section 3.1). */
export const SUPPORTED_LANGUAGES = ['en', 'zh-Hans', 'ja'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

/**
 * Picks the UI language from the device's language tags in order of preference, for example
 * `['zh-Hant-TW', 'en-US']`. Every Chinese variant maps to `zh-Hans` because it is the only
 * Chinese resource set; anything unsupported falls through to the next tag, then to `fallback`.
 */
export function resolveLanguage(tags: readonly string[], fallback: Language = 'en'): Language {
  for (const tag of tags) {
    const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
    if (primary === 'zh') return 'zh-Hans';
    if (primary === 'ja') return 'ja';
    if (primary === 'en') return 'en';
  }
  return fallback;
}

export type RelativeTime =
  | { unit: 'now' }
  | { unit: 'minute' | 'hour' | 'day'; count: number }
  /** Too long ago for "n days ago": the caller shows a date. */
  | { unit: 'date' };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Buckets the age of a timestamp for "2 minutes ago" style text. Future times count as now. */
export function relativeTime(thenMs: number, nowMs: number): RelativeTime {
  const age = Math.max(0, nowMs - thenMs);
  if (age < MINUTE) return { unit: 'now' };
  if (age < HOUR) return { unit: 'minute', count: Math.floor(age / MINUTE) };
  if (age < DAY) return { unit: 'hour', count: Math.floor(age / HOUR) };
  if (age < 7 * DAY) return { unit: 'day', count: Math.floor(age / DAY) };
  return { unit: 'date' };
}

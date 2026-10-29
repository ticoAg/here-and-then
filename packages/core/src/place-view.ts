import { HEADING_BUCKET_COUNT, HEADING_SECTORS, type HeadingSector } from './heading';
import { relativeTime, type Language, type RelativeTime } from './locale';
import type { PublicPhotoDto } from './public-api';

// What the place page (prototype 21, docs/tech-stack.md 7.4) derives from a `PublicPlaceDto` to
// show it. Pure: the app renders these values, the Worker uses `pickPlaceName` for the title.

// ---- names ---------------------------------------------------------------------------------------

/** Tags tried for a UI language, best first, before falling back to English and then any name. */
const NAME_TAGS: Record<Language, readonly string[]> = {
  'zh-Hans': ['zh-Hans', 'zh', 'zh-CN'],
  ja: ['ja'],
  en: ['en'],
};

/**
 * The display name of a place for a UI language: the cached name in that language, else the
 * English one, else the first name by tag (stable), else `fallback`. Blank names are skipped.
 */
export function pickPlaceName(
  names: Record<string, string> | null | undefined,
  language: Language,
  fallback = '',
): string {
  const usable = (tag: string): string | null => {
    const value = names?.[tag];
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  };
  for (const tag of [...NAME_TAGS[language], 'en']) {
    const name = usable(tag);
    if (name) return name;
  }
  for (const tag of Object.keys(names ?? {}).sort()) {
    const name = usable(tag);
    if (name) return name;
  }
  return fallback;
}

// ---- the heading figure --------------------------------------------------------------------------

/**
 * How long each of the 8 fans of the heading figure is, 0 to 1: the share of the busiest sector
 * (so the busiest is 1 and an empty one 0). All zeros without any heading.
 */
export function headingFanLengths(buckets: readonly number[]): number[] {
  const counts = Array.from({ length: HEADING_BUCKET_COUNT }, (_, i) =>
    Math.max(0, buckets[i] ?? 0),
  );
  const max = Math.max(0, ...counts);
  return counts.map((n) => (max === 0 ? 0 : n / max));
}

export type HeadingCaption =
  /** No photo of the page shows a heading. */
  | { kind: 'none' }
  /** More than half of the photos with a heading point the same way: 多数照片朝西拍. */
  | { kind: 'most'; sector: HeadingSector }
  /** No sector has more than half: the busiest one is only the largest. */
  | { kind: 'spread'; sector: HeadingSector };

/** The one-line caption under the heading figure. */
export function headingCaption(headings: {
  buckets: readonly number[];
  known: number;
  dominant: HeadingSector | null;
}): HeadingCaption {
  if (headings.known <= 0 || headings.dominant === null) return { kind: 'none' };
  const index = HEADING_SECTORS.indexOf(headings.dominant);
  const share = (headings.buckets[index] ?? 0) / headings.known;
  return { kind: share > 0.5 ? 'most' : 'spread', sector: headings.dominant };
}

// ---- photos --------------------------------------------------------------------------------------

/**
 * The date on a photo tile: `10-27` for a photo of the current year, `2025-11-08` for any other.
 * It is the photo's own local day (from the minute time, else the published date); null when the
 * photo has no date.
 */
export function placePhotoDate(
  photo: Pick<PublicPhotoDto, 'takenAt' | 'takenOffsetMin' | 'takenDate'>,
  currentYear: number,
): string | null {
  let day: string | null = photo.takenDate;
  if (photo.takenAt != null && photo.takenOffsetMin != null) {
    const d = new Date(photo.takenAt + photo.takenOffsetMin * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  if (!day) return null;
  return day.startsWith(`${currentYear}-`) ? day.slice(5) : day;
}

/** What 最近一张 shows: how long ago (a photo with a minute time), or just its date. */
export type LatestStamp =
  { kind: 'ago'; ago: Exclude<RelativeTime, { unit: 'date' }> } | { kind: 'date'; date: string };

export function latestStamp(
  photo: Pick<PublicPhotoDto, 'takenAt' | 'takenOffsetMin' | 'takenDate'> | undefined,
  nowMs: number,
): LatestStamp | null {
  if (!photo) return null;
  if (photo.takenAt != null) {
    const ago = relativeTime(photo.takenAt, nowMs);
    if (ago.unit !== 'date') return { kind: 'ago', ago };
  }
  const date = placePhotoDate(photo, -1);
  return date ? { kind: 'date', date } : null;
}

/** `current` followed by the photos of `next` it does not have yet (a page fetched twice adds nothing). */
export function appendNewPhotos<T extends { id: string }>(
  current: readonly T[],
  next: readonly T[],
): T[] {
  const seen = new Set(current.map((p) => p.id));
  return [...current, ...next.filter((p) => !seen.has(p.id))];
}

/** `850 m`, `1.2 km`: the distance of a nearby place, in meters below a kilometer. */
export function formatPlaceDistance(distanceM: number): { unit: 'm' | 'km'; value: string } {
  const meters = Math.max(0, Math.round(distanceM));
  if (meters < 1000) return { unit: 'm', value: String(meters) };
  const km = meters / 1000;
  return { unit: 'km', value: String(Math.round(km * 10) / 10) };
}

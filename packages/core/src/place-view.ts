import { HEADING_BUCKET_COUNT, HEADING_SECTORS, type HeadingSector } from './heading';
import { relativeTime, type RelativeTime } from './locale';
import type { PublicPhotoDto } from './public-api';

// What the place page (prototype 21, docs/tech-stack.md 7.4) derives from a `PublicPlaceDto` to
// show it. Pure: the app renders these values, the Worker uses `pickPlaceName` for the title.

// ---- names ---------------------------------------------------------------------------------------

/** Tried after the languages the viewer asked for, in this order (docs/tech-stack.md 7.4). */
const FALLBACK_TAGS = ['en', 'zh-Hans', 'ja'] as const;

/** The language tags of an `Accept-Language` header, most wanted first (`q=0` and `*` dropped). */
export function acceptedLanguages(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      const weight = q === undefined ? 1 : Number(q);
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((x) => x.tag !== '' && x.tag !== '*' && x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((x) => x.tag);
}

const primaryOf = (tag: string): string => tag.toLowerCase().split(/[-_]/)[0] ?? '';

/**
 * The display name of a place, the one rule every place name in the app and the Worker follows:
 * for each preferred language tag (a UI language, or the tags of `Accept-Language` best first) the
 * name with that exact tag, then one in the same language with another script or region (`zh`
 * finds `zh-Hans`; the first such tag in sorted order); then English, `zh-Hans`, `ja`; then the
 * name with the lexicographically first tag; else `fallback`. Blank names are skipped, tags are
 * compared without case, and the same names always give the same answer.
 */
export function pickPlaceName(
  names: Record<string, string> | null | undefined,
  preferred: string | readonly string[],
  fallback = '',
): string {
  const entries = Object.entries(names ?? {})
    .filter(([, value]) => typeof value === 'string' && value.trim() !== '')
    .map(([tag, value]) => ({ tag: tag.toLowerCase(), language: primaryOf(tag), value }))
    .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const exact = (tag: string) => entries.find((e) => e.tag === tag.toLowerCase())?.value;
  for (const tag of typeof preferred === 'string' ? [preferred] : preferred) {
    const language = primaryOf(tag);
    const found = exact(tag) ?? entries.find((e) => e.language === language)?.value;
    if (found !== undefined) return found;
  }
  for (const tag of FALLBACK_TAGS) {
    const found = exact(tag);
    if (found !== undefined) return found;
  }
  return entries[0]?.value ?? fallback;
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

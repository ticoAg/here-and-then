import { haversineMeters } from './geo';
import type { PublicPhotoDto } from './public-api';
import { headingDifferenceDeg, canCompareSameSpot, isSameSpot } from './same-spot';
import { seasonOf, timeOfDaySlot, type Season, type TimeSlot } from './solar';

// What the public photo screens (23 公开照片详情, 25 同机位对比) derive from a `PublicPhotoDto`
// (docs/tech-stack.md 7.4, decisions 8, 10 and 11). Pure: the DTO only holds public values, so
// every function here can run on the client without learning anything the owner did not publish.

/** How exactly the owner published the capture time. */
export type PublicTimePrecision = 'minute' | 'date' | 'none';

type TimeFields = Pick<PublicPhotoDto, 'takenAt' | 'takenOffsetMin' | 'takenDate'>;

/** `minute` when the time of day is public, `date` for the day only, `none` without a capture time. */
export function publicTimePrecision(p: TimeFields): PublicTimePrecision {
  if (p.takenAt != null) return 'minute';
  return p.takenDate != null ? 'date' : 'none';
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * An instant and UTC offset to read the photo's season from: the published minute with its own
 * offset, else noon UTC of the published local day with no offset, so that the month is the
 * photo's local one. Null when the photo has no public capture time.
 */
function seasonInstant(p: TimeFields): { atMs: number; offsetMin: number | null } | null {
  if (p.takenAt != null) return { atMs: p.takenAt, offsetMin: p.takenOffsetMin };
  const m = p.takenDate ? DATE_PATTERN.exec(p.takenDate) : null;
  if (!m) return null;
  const atMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return Number.isFinite(atMs) ? { atMs, offsetMin: null } : null;
}

/** The meteorological season of the photo (按照片所在半球), from the public date; null without one. */
export function publicSeason(p: TimeFields & Pick<PublicPhotoDto, 'lat'>): Season | null {
  const at = seasonInstant(p);
  return at ? seasonOf(p.lat, at.atMs, at.offsetMin) : null;
}

/**
 * The time-of-day slot of the photo. It needs the minute, so a photo published with date precision
 * has none (decision 11); `SLOT_FILTER_NEEDS_MINUTE_TIME` describes the same rule for the place
 * page, where the server still holds the stored time. A public DTO cannot do better than this.
 */
export function publicSlot(p: Pick<PublicPhotoDto, 'lat' | 'lng' | 'takenAt'>): TimeSlot | null {
  return p.takenAt == null ? null : timeOfDaySlot({ lat: p.lat, lng: p.lng }, p.takenAt);
}

// ---- eligibility -----------------------------------------------------------------------------

/** Why a photo cannot be compared: only exact positions and known headings can (decision 10). */
export type SameSpotUnavailableReason = 'approx' | 'noHeading' | 'both';

export function sameSpotUnavailableReason(
  p: Pick<PublicPhotoDto, 'approx' | 'headingDeg'>,
): SameSpotUnavailableReason | null {
  const noHeading = p.headingDeg == null || !Number.isFinite(p.headingDeg);
  if (p.approx && noHeading) return 'both';
  if (p.approx) return 'approx';
  return noHeading ? 'noHeading' : null;
}

// ---- matches ---------------------------------------------------------------------------------

/** What the strip and the card under the comparison say about one match. */
export type SameSpotMatchInfo = {
  /** Distance to the base photo, whole meters. */
  distanceM: number;
  /** Heading difference to the base photo in whole degrees, 0 to 20. */
  headingDiffDeg: number;
  season: Season | null;
  slot: TimeSlot | null;
};

/** Null when `photo` is not a same-spot match of `base` (see `isSameSpot`). */
export function sameSpotInfo(
  base: PublicPhotoDto,
  photo: PublicPhotoDto,
): SameSpotMatchInfo | null {
  if (!isSameSpot(base, photo)) return null;
  return {
    distanceM: Math.round(haversineMeters(base, photo)),
    headingDiffDeg: Math.round(
      headingDifferenceDeg(base.headingDeg as number, photo.headingDeg as number),
    ),
    season: publicSeason(photo),
    slot: publicSlot(photo),
  };
}

// ---- filters ---------------------------------------------------------------------------------

export const SAME_SPOT_SEASON_FILTERS = ['same', 'all'] as const;
/** 同一季节 (the base photo's season) or 全部. */
export type SameSpotSeasonFilter = (typeof SAME_SPOT_SEASON_FILTERS)[number];

export type SameSpotFilter = {
  season: SameSpotSeasonFilter;
  /** Only photos of this slot; `all` = any, including photos with date precision. */
  slot: TimeSlot | 'all';
};

/** The board opens on 同一季节 with every slot. */
export const DEFAULT_SAME_SPOT_FILTER: SameSpotFilter = { season: 'same', slot: 'all' };

export const RESET_SAME_SPOT_FILTER: SameSpotFilter = { season: 'all', slot: 'all' };

/**
 * Whether a match passes the filter. 同一季节 compares with the base photo's season; when the base
 * has no public date, there is no season to compare and the choice does not restrict. A slot
 * restricts to photos whose minute is public (decision 11), so date-only photos only appear
 * under `all`; a photo whose own date is missing never matches 同一季节.
 */
export function matchesSameSpotFilter(
  base: PublicPhotoDto,
  photo: PublicPhotoDto,
  filter: SameSpotFilter,
): boolean {
  if (filter.season === 'same') {
    const wanted = publicSeason(base);
    if (wanted !== null && publicSeason(photo) !== wanted) return false;
  }
  if (filter.slot !== 'all' && publicSlot(photo) !== filter.slot) return false;
  return true;
}

/** Whether 同一季节 can restrict anything (the base photo has a public date). */
export function seasonFilterApplies(base: PublicPhotoDto): boolean {
  return publicSeason(base) !== null;
}

/** Whether the filter differs from showing everything. */
export function sameSpotFilterActive(base: PublicPhotoDto, filter: SameSpotFilter): boolean {
  return (filter.season === 'same' && seasonFilterApplies(base)) || filter.slot !== 'all';
}

export type SameSpotView =
  /** The base photo cannot be compared. */
  | { kind: 'unavailable' }
  /** Nobody else shot from this spot (50 m, 20°). */
  | { kind: 'none' }
  /** There are matches, but the filter hides all of them. */
  | { kind: 'filtered' }
  | { kind: 'results'; photos: PublicPhotoDto[] };

/** Which of the board's states to show for the loaded matches. The server already applied `isSameSpot`. */
export function sameSpotView(
  base: PublicPhotoDto,
  matches: readonly PublicPhotoDto[],
  filter: SameSpotFilter,
): SameSpotView {
  if (!canCompareSameSpot(base)) return { kind: 'unavailable' };
  if (matches.length === 0) return { kind: 'none' };
  const photos = matches.filter((p) => matchesSameSpotFilter(base, p, filter));
  return photos.length === 0 ? { kind: 'filtered' } : { kind: 'results', photos };
}

// ---- small text helpers ----------------------------------------------------------------------

/**
 * A shared local day for a tile: `MM-DD` in the year `nowYear`, `YYYY-MM-DD` otherwise (so a photo
 * from last October is not mistaken for this one). Anything that is not a `YYYY-MM-DD` day comes
 * back unchanged.
 */
export function shortPublicDate(date: string, nowYear: number): string {
  const m = DATE_PATTERN.exec(date);
  if (!m) return date;
  return Number(m[1]) === nowYear ? `${m[2]}-${m[3]}` : date;
}

/** The letter of an avatar: the first character (code point) of the name, upper-cased; `?` for a blank name. */
export function avatarInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}

/** A stable index below `size` for an id, to pick an avatar colour. */
export function avatarToneIndex(id: string, size: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return size > 0 ? h % size : 0;
}

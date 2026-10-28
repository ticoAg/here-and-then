// Grouping of photos by the day (and month) they were taken, in the photo's own local time.
// Pure functions: the device's timezone is injected, so nothing here reads the environment
// except the default for `deviceOffsetMinAt`.
//
// Decisions for the open questions of the timeline (issue #13):
// - A photo without `takenAt` goes into one last group, key `UNKNOWN_TIME_KEY`.
// - A photo without `takenOffsetMin` is placed by the device's timezone at that instant and the
//   group records that (`offsetAssumedCount`), so the UI can say so.

/** Group key of photos without a capture time. */
export const UNKNOWN_TIME_KEY = 'unknown';

/** The fields of a photo the timeline needs; extra fields of `P` ride along untouched. */
export type TimelinePhoto = {
  id: string;
  /** Unix epoch in milliseconds. */
  takenAt: number | null;
  /** Minutes east of UTC at the place the photo was taken; null if the original does not say. */
  takenOffsetMin: number | null;
  /** Effective position (correction, else original). */
  lat: number | null;
  lng: number | null;
  headingDeg: number | null;
  placeName: string | null;
};

export type TimelineOptions = {
  /** The device's UTC offset in minutes east at an instant (DST aware). Default: the JS runtime's. */
  deviceOffsetMinAt?: (epochMs: number) => number;
};

export function runtimeOffsetMinAt(epochMs: number): number {
  // getTimezoneOffset is minutes WEST of UTC; "|| 0" avoids -0.
  return -new Date(epochMs).getTimezoneOffset() || 0;
}

export type LocalDate = {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  /** 0 (Sunday) to 6. */
  weekday: number;
  /** The UTC offset the date was computed with, minutes east. */
  offsetMin: number;
  /** True if the photo had no offset and the device's was used. */
  offsetAssumed: boolean;
};

/** Local calendar date of a photo; null if it has no capture time. */
export function localDateOf(
  p: Pick<TimelinePhoto, 'takenAt' | 'takenOffsetMin'>,
  opts: TimelineOptions = {},
): LocalDate | null {
  if (p.takenAt == null || !Number.isFinite(p.takenAt)) return null;
  const assumed = p.takenOffsetMin == null;
  const offsetMin = p.takenOffsetMin ?? (opts.deviceOffsetMinAt ?? runtimeOffsetMinAt)(p.takenAt);
  const d = new Date(p.takenAt + offsetMin * 60_000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    offsetMin,
    offsetAssumed: assumed,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export const dayKey = (d: Pick<LocalDate, 'year' | 'month' | 'day'>) =>
  `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`;
export const monthKey = (d: Pick<LocalDate, 'year' | 'month'>) =>
  `${pad(d.year, 4)}-${pad(d.month)}`;

/** "UTC+09:00", "UTC-03:30", "UTC+00:00". */
export function formatUtcOffset(offsetMin: number): string {
  const sign = offsetMin < 0 ? '-' : '+';
  const abs = Math.abs(Math.round(offsetMin));
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Newest first; ties by id so the order is stable. Photos without a time sort last. */
function byNewest(a: TimelinePhoto, b: TimelinePhoto): number {
  const ta = a.takenAt ?? -Infinity;
  const tb = b.takenAt ?? -Infinity;
  if (ta !== tb) return tb > ta ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** A coarse position, about 11 km, when no photo of a group has a place name. */
export type CoarsePlace = { lat: number; lng: number };

export type GroupPlace =
  { kind: 'name'; name: string } | { kind: 'coords'; lat: number; lng: number } | { kind: 'none' };

/**
 * The place to show for a group: the most common `placeName` (ties: the one seen first in
 * `photos` order, which is newest first); else the most common 0.1 degree cell of the photos'
 * positions; else none. No reverse geocoding exists in M1, so names only come from user input.
 */
export function summarizePlace(
  photos: readonly Pick<TimelinePhoto, 'placeName' | 'lat' | 'lng'>[],
): GroupPlace {
  const names = new Map<string, number>();
  for (const p of photos) {
    const name = p.placeName?.trim();
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  }
  const bestName = mostCommon(names);
  if (bestName !== null) return { kind: 'name', name: bestName };

  const cells = new Map<string, { lat: number; lng: number; n: number }>();
  for (const p of photos) {
    if (p.lat == null || p.lng == null) continue;
    const lat = Math.round(p.lat * 10) / 10 || 0;
    const lng = Math.round(p.lng * 10) / 10 || 0;
    const key = `${lat},${lng}`;
    const cell = cells.get(key);
    if (cell) cell.n += 1;
    else cells.set(key, { lat, lng, n: 1 });
  }
  let best: { lat: number; lng: number; n: number } | null = null;
  for (const cell of cells.values()) if (!best || cell.n > best.n) best = cell;
  return best ? { kind: 'coords', lat: best.lat, lng: best.lng } : { kind: 'none' };
}

/** Key with the highest count; the first inserted wins ties. */
function mostCommon(counts: Map<string, number>): string | null {
  let best: string | null = null;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

export type TimelineGroup<P extends TimelinePhoto = TimelinePhoto> = {
  /** `YYYY-MM-DD`, or `UNKNOWN_TIME_KEY`. */
  key: string;
  /** `YYYY-MM`, or `UNKNOWN_TIME_KEY`. */
  monthKey: string;
  date: { year: number; month: number; day: number; weekday: number } | null;
  /** Newest first. */
  photos: P[];
  place: GroupPlace;
  /** Photos with an effective position. */
  locatedCount: number;
  /** Ids of photos without one, for "补充位置". */
  unlocatedIds: string[];
  /** Photos with an effective heading. */
  headingKnownCount: number;
  /**
   * The most common explicit UTC offset of the group's photos, minutes east; null if none has one.
   * This is the timezone the photos were taken in.
   */
  localOffsetMin: number | null;
  /**
   * True when the photos were taken in a timezone other than the device's (at that time), so the
   * UI shows the local timezone, for example `UTC+09:00`.
   */
  differsFromDevice: boolean;
  /** Photos placed by the device's timezone because they carry no offset. */
  offsetAssumedCount: number;
};

/**
 * Groups photos by local capture date, newest day first, with a final group for photos without
 * a capture time. Within a group photos are newest first.
 */
export function groupTimeline<P extends TimelinePhoto>(
  photos: readonly P[],
  opts: TimelineOptions = {},
): TimelineGroup<P>[] {
  const deviceAt = opts.deviceOffsetMinAt ?? runtimeOffsetMinAt;
  const buckets = new Map<string, { date: LocalDate | null; items: P[]; offsets: number[] }>();

  for (const p of [...photos].sort(byNewest)) {
    const date = localDateOf(p, { deviceOffsetMinAt: deviceAt });
    const key = date ? dayKey(date) : UNKNOWN_TIME_KEY;
    let b = buckets.get(key);
    if (!b) {
      b = { date, items: [], offsets: [] };
      buckets.set(key, b);
    }
    b.items.push(p);
    if (date && !date.offsetAssumed) b.offsets.push(date.offsetMin);
  }

  const keys = [...buckets.keys()].sort((a, b) => {
    if (a === UNKNOWN_TIME_KEY) return 1;
    if (b === UNKNOWN_TIME_KEY) return -1;
    return a < b ? 1 : a > b ? -1 : 0;
  });

  return keys.map((key): TimelineGroup<P> => {
    const b = buckets.get(key)!;
    const counts = new Map<string, number>();
    for (const o of b.offsets) counts.set(String(o), (counts.get(String(o)) ?? 0) + 1);
    const common = mostCommon(counts);
    const localOffsetMin = common === null ? null : Number(common);
    const first = b.items[0]!;
    const differsFromDevice =
      localOffsetMin !== null &&
      first.takenAt != null &&
      localOffsetMin !== deviceAt(first.takenAt);

    const unlocatedIds: string[] = [];
    let headingKnownCount = 0;
    let offsetAssumedCount = 0;
    for (const p of b.items) {
      if (p.lat == null || p.lng == null) unlocatedIds.push(p.id);
      if (p.headingDeg != null) headingKnownCount += 1;
      if (b.date && p.takenOffsetMin == null) offsetAssumedCount += 1;
    }

    return {
      key,
      monthKey: b.date ? monthKey(b.date) : UNKNOWN_TIME_KEY,
      date: b.date && {
        year: b.date.year,
        month: b.date.month,
        day: b.date.day,
        weekday: b.date.weekday,
      },
      photos: b.items,
      place: summarizePlace(b.items),
      locatedCount: b.items.length - unlocatedIds.length,
      unlocatedIds,
      headingKnownCount,
      localOffsetMin,
      differsFromDevice,
      offsetAssumedCount,
    };
  });
}

export type MonthSection<P extends Pick<TimelinePhoto, 'takenAt' | 'takenOffsetMin'>> = {
  /** `YYYY-MM`, or `UNKNOWN_TIME_KEY`. */
  key: string;
  year: number | null;
  month: number | null;
  /** In the order given. */
  photos: P[];
};

/**
 * Splits photos (already newest first) into local calendar months for the gallery, newest month
 * first and photos without a time in a last section. Photo order inside a month is kept.
 */
export function groupByMonth<P extends Pick<TimelinePhoto, 'takenAt' | 'takenOffsetMin'>>(
  photos: readonly P[],
  opts: TimelineOptions = {},
): MonthSection<P>[] {
  const map = new Map<string, MonthSection<P>>();
  for (const p of photos) {
    const d = localDateOf(p, opts);
    const key = d ? monthKey(d) : UNKNOWN_TIME_KEY;
    let s = map.get(key);
    if (!s) {
      s = { key, year: d?.year ?? null, month: d?.month ?? null, photos: [] };
      map.set(key, s);
    }
    s.photos.push(p);
  }
  return [...map.values()].sort((a, b) => {
    if (a.key === UNKNOWN_TIME_KEY) return 1;
    if (b.key === UNKNOWN_TIME_KEY) return -1;
    return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
  });
}

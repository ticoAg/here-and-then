/** A WGS-84 box. `west > east` means it crosses the antimeridian. Same shape as `Bbox` of the db package. */
export type GeoBox = { south: number; west: number; north: number; east: number };

/** Whether a point is inside the box (edges included), handling a box across the antimeridian. */
export function boxContains(box: GeoBox, lat: number, lng: number): boolean {
  if (lat < box.south || lat > box.north) return false;
  return box.west <= box.east
    ? lng >= box.west && lng <= box.east
    : lng >= box.west || lng <= box.east;
}

/** The smallest box around the points; null for none. It does not try to be clever about the antimeridian. */
export function boxAround(points: Iterable<{ lat: number; lng: number }>): GeoBox | null {
  let box: GeoBox | null = null;
  for (const p of points) {
    box = box
      ? {
          south: Math.min(box.south, p.lat),
          north: Math.max(box.north, p.lat),
          west: Math.min(box.west, p.lng),
          east: Math.max(box.east, p.lng),
        }
      : { south: p.lat, north: p.lat, west: p.lng, east: p.lng };
  }
  return box;
}

export type ViewportSummary<T> = {
  count: number;
  /** Earliest and latest `takenAt` among the photos that have one; null when none has. */
  earliest: number | null;
  latest: number | null;
  /** Up to `stripSize` photos, newest first; photos without a time come last. */
  strip: T[];
};

/**
 * What the map's bottom panel shows for the current view: how many photos are inside the box,
 * their time span and the newest few. One pass, no sorting of the whole set.
 */
export function summarizeInBox<T extends { lat: number; lng: number; takenAt: number | null }>(
  photos: readonly T[],
  box: GeoBox,
  stripSize: number,
): ViewportSummary<T> {
  let count = 0;
  let earliest: number | null = null;
  let latest: number | null = null;
  const strip: T[] = [];
  // Newest first; a missing time sorts as the oldest.
  const rank = (p: T) => p.takenAt ?? Number.NEGATIVE_INFINITY;
  for (const p of photos) {
    if (!boxContains(box, p.lat, p.lng)) continue;
    count++;
    if (p.takenAt != null) {
      if (earliest == null || p.takenAt < earliest) earliest = p.takenAt;
      if (latest == null || p.takenAt > latest) latest = p.takenAt;
    }
    if (stripSize > 0 && (strip.length < stripSize || rank(p) > rank(strip[strip.length - 1]!))) {
      let i = strip.length;
      while (i > 0 && rank(strip[i - 1]!) < rank(p)) i--;
      strip.splice(i, 0, p);
      if (strip.length > stripSize) strip.pop();
    }
  }
  return { count, earliest, latest, strip };
}

const shifted = (takenAt: number, offsetMin: number | null) =>
  new Date(takenAt + (offsetMin ?? 0) * 60_000);

/** `2023.04` for a timestamp, in the photo's own time zone when the offset is known. */
export function formatYearMonth(takenAt: number, offsetMin: number | null = null): string {
  const d = shifted(takenAt, offsetMin);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** `2023.04.15`, same time zone rule as `formatYearMonth`. */
export function formatYearMonthDay(takenAt: number, offsetMin: number | null = null): string {
  const d = shifted(takenAt, offsetMin);
  return `${formatYearMonth(takenAt, offsetMin)}.${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Lower-case and drop spaces and date separators, so "2023-04" and "2023.04" are comparable. */
const squash = (s: string) => s.toLowerCase().replace(/[\s/\-.年月日]+/g, '');

/** "2023年4月" to "2023.04", "2023-4-5" to "2023.04.05"; text that is not a date stays as is. */
function normalizeDateQuery(q: string): string {
  const m = /^(\d{4})(?:[\s/\-.年]+(\d{1,2}))?(?:[\s/\-.月]+(\d{1,2}))?[日月]?$/.exec(q);
  if (!m) return q;
  const [, y, mo, d] = m;
  return [y, mo?.padStart(2, '0'), d?.padStart(2, '0')].filter(Boolean).join('.');
}

/**
 * Local search for the map's search box: matches a place name (any part, case-insensitive) or
 * the date text. Dates are compared without separators, so "2023.04", "2023-04", "2023/4" and
 * "2023年4月" all find April 2023. The date is the photo's own local date. An empty query
 * matches everything.
 */
export function photoMatchesQuery(
  photo: { placeName: string | null; takenAt: number | null; takenOffsetMin: number | null },
  query: string,
): boolean {
  const q = query.trim();
  if (!q) return true;
  if (photo.placeName && photo.placeName.toLowerCase().includes(q.toLowerCase())) return true;
  if (photo.takenAt == null) return false;
  const wanted = squash(normalizeDateQuery(q));
  if (!wanted) return false;
  return squash(formatYearMonthDay(photo.takenAt, photo.takenOffsetMin)).includes(wanted);
}

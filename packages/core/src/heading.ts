export const HEADING_BUCKET_COUNT = 8;
const BUCKET_SIZE_DEG = 360 / HEADING_BUCKET_COUNT;

/**
 * The eight sectors clockwise from north. Sector `i` is centered on `i * 45°` and covers the
 * half-open range [i * 45° - 22.5°, i * 45° + 22.5°): the lower edge belongs to the sector, the
 * upper edge to the next one. So 22.5° is NE (not N), 67.5° is E, and 337.5° is N (not NW).
 * 0° and 360° are both exactly north.
 */
export const HEADING_SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type HeadingSector = (typeof HEADING_SECTORS)[number];

export type HeadingStats = {
  /**
   * Counts per bucket, clockwise from north: N, NE, E, SE, S, SW, W, NW. Each bucket is centered
   * on its compass point, so N covers [337.5°, 360°) and [0°, 22.5°), NE covers [22.5°, 67.5°).
   */
  buckets: number[];
  /** Photos without a usable heading. They are never placed in a bucket. */
  unknown: number;
};

/** Maps any finite angle in degrees to [0, 360). */
export function normalizeHeading(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Bucket index 0..7 for a heading in degrees. Lower edges are inclusive: 22.5° is in bucket 1. */
export function headingBucket(deg: number): number {
  return (
    Math.floor((normalizeHeading(deg) + BUCKET_SIZE_DEG / 2) / BUCKET_SIZE_DEG) %
    HEADING_BUCKET_COUNT
  );
}

/**
 * The compass sector of a heading, or null when the heading is unknown (null, undefined, NaN,
 * infinite). Same edge rule as `headingBucket`: lower edges inclusive.
 */
export function headingSector(deg: number | null | undefined): HeadingSector | null {
  if (deg == null || !Number.isFinite(deg)) return null;
  return HEADING_SECTORS[headingBucket(deg)] ?? null;
}

/**
 * The degrees a sector covers: `from` inclusive, `to` exclusive, both in [0, 360). For N this is
 * 337.5 to 22.5, so `to < from` means the range wraps through 0°.
 */
export function sectorRange(index: number): { from: number; to: number } {
  return {
    from: normalizeHeading(index * BUCKET_SIZE_DEG - BUCKET_SIZE_DEG / 2),
    to: normalizeHeading(index * BUCKET_SIZE_DEG + BUCKET_SIZE_DEG / 2),
  };
}

/** Counts headings per bucket. null, undefined and non-finite values count as unknown. */
export function headingStats(headings: Iterable<number | null | undefined>): HeadingStats {
  const buckets = new Array<number>(HEADING_BUCKET_COUNT).fill(0);
  let unknown = 0;
  for (const h of headings) {
    if (h == null || !Number.isFinite(h)) {
      unknown++;
    } else {
      const i = headingBucket(h);
      buckets[i] = (buckets[i] ?? 0) + 1;
    }
  }
  return { buckets, unknown };
}

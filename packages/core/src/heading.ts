export const HEADING_BUCKET_COUNT = 8;
const BUCKET_SIZE_DEG = 360 / HEADING_BUCKET_COUNT;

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

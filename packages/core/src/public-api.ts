import type { GeoBox } from './map-view';
import { MAX_EPOCH_MS } from './public-rules';

// DTOs of the public map API (docs/tech-stack.md 7.3). Served by the Worker without a login.

export const PUBLIC_PHOTOS_PATH = '/public/photos';
export const PUBLIC_PHOTOS_DEFAULT_LIMIT = 200;
export const PUBLIC_PHOTOS_MAX_LIMIT = 500;

/** `thumb`: long edge 320 px for map markers and cards. `display`: the published size. */
export const PUBLIC_IMAGE_VARIANTS = ['thumb', 'display'] as const;
export type PublicImageVariant = (typeof PUBLIC_IMAGE_VARIANTS)[number];
export const PUBLIC_THUMB_LONG_EDGE = 320;
export const PUBLIC_DISPLAY_LONG_EDGE = 2048;

export type PublicPhotosQuery = {
  /** The visible area. `west > east` crosses the antimeridian. */
  bbox: GeoBox;
  /** Only photos taken on or after the UTC day of this instant (UTC ms); "只看近一年". */
  since?: number;
  /** Only photos that show a shooting direction; "只看有朝向". */
  headingOnly?: boolean;
  /** At most this many photos (default 200, max 500). */
  limit?: number;
};

export type PublicPhotographer = { id: string; name: string };

export type PublicPhotoDto = {
  id: string;
  lat: number;
  lng: number;
  /** The position is the centre of a ~500 m cell, not the real one. */
  approx: boolean;
  headingDeg: number | null;
  /** UTC ms, truncated to the minute; only when the owner chose minute precision. */
  takenAt: number | null;
  /** The photo's UTC offset in minutes; present exactly when `takenAt` is. */
  takenOffsetMin: number | null;
  /** `YYYY-MM-DD` local day; null when the photo has no capture time. */
  takenDate: string | null;
  photographer: PublicPhotographer;
  /** Only when the owner chose to show device information. */
  device?: { make: string | null; model: string | null; focalLengthMm: number | null };
  /** Pixel size of the `display` variant. */
  width: number;
  height: number;
};

export type PublicPhotosResponse = {
  photos: PublicPhotoDto[];
  /** Public photos in the area (before `limit`). */
  total: number;
  /** Distinct photographers among those `total` photos. */
  photographers: number;
  /** `photos` holds fewer than `total` because of `limit`. */
  truncated: boolean;
};

/** Path (no host) of the image Worker route: `/public/photos/:id/image?variant=thumb|display`. */
export function publicImagePath(id: string, variant: PublicImageVariant): string {
  return `${PUBLIC_PHOTOS_PATH}/${encodeURIComponent(id)}/image?variant=${variant}`;
}

/** Query string for `GET /public/photos`; `bbox` is `west,south,east,north`. */
export function publicPhotosQueryString(q: PublicPhotosQuery): string {
  const parts = [`bbox=${[q.bbox.west, q.bbox.south, q.bbox.east, q.bbox.north].join(',')}`];
  if (q.since !== undefined) parts.push(`since=${Math.trunc(q.since)}`);
  if (q.headingOnly) parts.push('headingOnly=1');
  if (q.limit !== undefined) parts.push(`limit=${Math.trunc(q.limit)}`);
  return parts.join('&');
}

/**
 * Reads and validates the query of `GET /public/photos` from a `URLSearchParams`; null when
 * `bbox` is missing or invalid, or `since` is not an instant a `Date` can hold (above 8.64e15).
 */
export function parsePublicPhotosQuery(params: {
  get(name: string): string | null;
}): PublicPhotosQuery | null {
  const parts = (params.get('bbox') ?? '')
    .split(',')
    .map((s: string) => (s.trim() === '' ? NaN : Number(s)));
  if (parts.length !== 4 || parts.some((n: number) => !Number.isFinite(n))) return null;
  const [west, south, east, north] = parts as [number, number, number, number];
  if (south < -90 || north > 90 || south > north) return null;
  if (west < -180 || west > 180 || east < -180 || east > 180) return null;

  const query: PublicPhotosQuery = { bbox: { west, south, east, north } };
  const since = params.get('since');
  if (since !== null) {
    const n = Number(since);
    if (!Number.isFinite(n) || n < 0 || n > MAX_EPOCH_MS) return null;
    query.since = Math.trunc(n);
  }
  const heading = params.get('headingOnly');
  if (heading === '1' || heading === 'true') query.headingOnly = true;
  const limit = params.get('limit');
  if (limit !== null) {
    const n = Number(limit);
    if (!Number.isFinite(n) || n < 1) return null;
    query.limit = Math.min(PUBLIC_PHOTOS_MAX_LIMIT, Math.trunc(n));
  }
  return query;
}

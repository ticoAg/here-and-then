import { DEFAULT_PUBLIC_OPTIONS, type PrivacyZone, type SyncBlogRow } from '@hereandthen/core';
import {
  extractStops,
  toPublicDoc,
  validateDoc,
  type BlogDoc,
  type BlogStop,
} from '@hereandthen/blog-schema';

// What the server derives from a stored blog so lists and the map can find it without reading its
// document: `pub_visible`, the box around the public stops (`pub_*`), and the public route
// (`blog_stops`). All of it is a prefilter: the public routes build the public document again when
// they serve (docs/tech-stack.md 7.4, decision 6).

/** The route of a public blog is stored up to this many stops (a blog has far fewer). */
export const MAX_ROUTE_STOPS = 300;

export type BlogPublicColumns = {
  pubVisible: boolean;
  pubMinLat: number | null;
  pubMinLng: number | null;
  pubMaxLat: number | null;
  pubMaxLng: number | null;
  pubPublishedAt: number | null;
};

export type DerivedBlog = {
  columns: BlogPublicColumns;
  /** The public route: empty unless the blog is public. */
  stops: BlogStop[];
};

const HIDDEN: BlogPublicColumns = {
  pubVisible: false,
  pubMinLat: null,
  pubMinLng: null,
  pubMaxLat: null,
  pubMaxLng: null,
  pubPublishedAt: null,
};

type PublicFacts = Pick<
  SyncBlogRow,
  | 'storageState'
  | 'deletedAt'
  | 'publicLocation'
  | 'publicHeading'
  | 'publicTime'
  | 'publicDevice'
  | 'publicSize'
  | 'publishedAt'
>;

/**
 * A blog is public when it is `cloudPublic`, not deleted, and went through the publish page (all
 * the public options are set, like a photo's). Anything else is never shown to the public.
 */
export function isPublicBlog(row: PublicFacts): boolean {
  return (
    row.storageState === 'cloudPublic' &&
    row.deletedAt === null &&
    row.publicLocation !== null &&
    row.publicHeading !== null &&
    row.publicTime !== null &&
    row.publicDevice !== null &&
    row.publicSize !== null &&
    row.publishedAt !== null
  );
}

/**
 * The prefilter columns and the public route of a blog for the owner's zones as they are now.
 * The public document is `toPublicDoc` with no photos (photos do not change the route) and the
 * blog's own location and time choices; the stops are `extractStops` of it, so a stop inside a
 * privacy zone is not in the route and not in the box, and a custom place or (with ~500 m
 * precision) a point is at its snapped position.
 */
export function deriveBlog(
  row: PublicFacts,
  doc: BlogDoc,
  zones: readonly PrivacyZone[],
): DerivedBlog {
  if (!isPublicBlog(row)) return { columns: HIDDEN, stops: [] };
  const publicDoc = toPublicDoc(doc, {
    visiblePhotoIds: [],
    zones,
    options: {
      location: row.publicLocation ?? DEFAULT_PUBLIC_OPTIONS.location,
      time: row.publicTime ?? DEFAULT_PUBLIC_OPTIONS.time,
    },
  });
  const stops = extractStops(publicDoc).slice(0, MAX_ROUTE_STOPS);
  const lats = stops.map((s) => s.lat);
  const lngs = stops.map((s) => s.lng);
  return {
    columns: {
      pubVisible: true,
      pubMinLat: stops.length > 0 ? Math.min(...lats) : null,
      pubMinLng: stops.length > 0 ? Math.min(...lngs) : null,
      pubMaxLat: stops.length > 0 ? Math.max(...lats) : null,
      pubMaxLng: stops.length > 0 ? Math.max(...lngs) : null,
      pubPublishedAt: row.publishedAt,
    },
    stops,
  };
}

/** A stored document (JSON column) as a `BlogDoc`; null when it does not validate. */
export function readStoredDoc(json: unknown): BlogDoc | null {
  const result = validateDoc(json);
  return result.ok ? result.doc : null;
}

export const HIDDEN_COLUMNS: BlogPublicColumns = HIDDEN;

import type { HeadingSector } from './heading';
import type { GeoBox } from './map-view';
import { PLACE_RANGES, type PlaceRange } from './place-photos';
import { PUBLIC_PHOTOS_PATH, type PublicPhotoDto, type PublicPhotographer } from './public-api';
import { TIME_SLOTS, type TimeSlot } from './solar';
import type { SyncBlogDoc } from './sync-protocol';

// DTOs, paths and request parsers of the M4 public content API (docs/tech-stack.md 7.4):
// blogs, place pages, photographer profiles, public photo details, same-spot comparison, and the
// signed-in social endpoints (favorites, follows, comments). Same style as `public-api.ts`:
// plain JSON types shared by the app, the Web Worker and the API Worker, and `parse*` functions
// that read untrusted input and return null when it is invalid. The Worker implements the
// endpoints; nothing here touches a database.
//
// Public endpoints need no login; when a bearer token is sent, `viewer` is filled in. The social
// endpoints (`/social/*`) always need one. Everything public is newest first (decision 2).

// ---- paths ---------------------------------------------------------------------------------------

export const PUBLIC_BLOGS_PATH = '/public/blogs';
export const PUBLIC_PLACES_PATH = '/public/places';
export const PUBLIC_USERS_PATH = '/public/users';
export const SOCIAL_FAVORITES_PATH = '/social/favorites';
export const SOCIAL_FOLLOWS_PATH = '/social/follows';
export const SOCIAL_COMMENTS_PATH = '/social/comments';

/** `GET /public/blogs/:id` */
export const publicBlogPath = (id: string) => `${PUBLIC_BLOGS_PATH}/${encodeURIComponent(id)}`;
/** `GET /public/blogs/:id/comments` */
export const publicBlogCommentsPath = (id: string) => `${publicBlogPath(id)}/comments`;
/** `GET /public/users/:id` */
export const publicUserPath = (id: string) => `${PUBLIC_USERS_PATH}/${encodeURIComponent(id)}`;
/** `GET /public/photos/:id` */
export const publicPhotoPath = (id: string) => `${PUBLIC_PHOTOS_PATH}/${encodeURIComponent(id)}`;
/** `GET /public/photos/:id/same-spot` */
export const publicSameSpotPath = (id: string) => `${publicPhotoPath(id)}/same-spot`;
/** `DELETE /social/comments/:id` */
export const socialCommentPath = (id: string) =>
  `${SOCIAL_COMMENTS_PATH}/${encodeURIComponent(id)}`;
/**
 * `GET /public/places/:provider/:providerId`. A provider id like `node/123` has a slash, so it
 * is percent-encoded as one segment (`node%2F123`); servers decode it back (Hono does).
 */
export const publicPlacePath = (provider: PlaceProvider, providerId: string) =>
  `${PUBLIC_PLACES_PATH}/${provider}/${encodeURIComponent(providerId)}`;

// ---- Web share links -----------------------------------------------------------------------------

/** Path of a blog's public Web page (`apps/web`), relative to the Web origin. */
export const webBlogPath = (id: string) => `/b/${encodeURIComponent(id)}`;

/** Path of a place's public Web page (`apps/web`); the provider id is one encoded segment. */
export const webPlacePath = (provider: PlaceProvider, providerId: string) =>
  `/p/${provider}/${encodeURIComponent(providerId)}`;

// ---- places and stops ----------------------------------------------------------------------------

/** `osm` places have a place page; `custom` ones (the author's own) do not. */
export const PLACE_PROVIDERS = ['osm', 'custom'] as const;
export type PlaceProvider = (typeof PLACE_PROVIDERS)[number];

const OSM_ID = /^(node|way|relation)\/[1-9]\d{0,17}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A place reference from untrusted input; null when the provider or the id is not valid. */
export function parsePlaceRef(
  provider: string | undefined,
  providerId: string | undefined,
): { provider: PlaceProvider; providerId: string } | null {
  if (provider === 'osm' && providerId !== undefined && OSM_ID.test(providerId)) {
    return { provider, providerId };
  }
  if (provider === 'custom' && providerId !== undefined && ID.test(providerId)) {
    return { provider, providerId };
  }
  return null;
}

/** The key of a place in `favorites.target`: `osm:node/123`. */
export const placeTarget = (provider: PlaceProvider, providerId: string) =>
  `${provider}:${providerId}`;

export function parsePlaceTarget(
  target: string,
): { provider: PlaceProvider; providerId: string } | null {
  const i = target.indexOf(':');
  return i < 0 ? null : parsePlaceRef(target.slice(0, i), target.slice(i + 1));
}

export type PublicPlaceRefDto = {
  provider: PlaceProvider;
  providerId: string;
  /** Display name: the best of the cached names for the request's `Accept-Language`. */
  name: string;
  /** All cached names by BCP 47 tag, so the client can pick by the interface language. */
  names: Record<string, string>;
  /** OSM type such as `tourism`, `historic`, `natural`; null when unknown. */
  kind: string | null;
  lat: number;
  lng: number;
};

/**
 * A stop of a public blog's route: a POI, or an event centre without a POI (`point`). Stops
 * never contain the GPS track (decision 5). Custom places and points are approximated.
 */
export type PublicStopDto = {
  /** Order in the route, from 0. */
  ord: number;
  /** Day of the trip, from 1. */
  day: number;
  provider: PlaceProvider | 'point';
  providerId: string;
  name: string;
  lat: number;
  lng: number;
  kind: string | null;
  /** The author was there (实地). */
  onSite: boolean;
  /** `provider === 'osm'`: link to `/place/...`. */
  hasPlacePage: boolean;
};

// ---- paging --------------------------------------------------------------------------------------

export type PageQuery = {
  limit?: number;
  /** The `nextCursor` of the previous page. Opaque to clients. */
  cursor?: string;
};

export const PAGE_DEFAULT_LIMIT = 20;
export const PAGE_MAX_LIMIT = 50;
/** Blog lists build each blog from its stored document, so a page holds fewer than other lists. */
export const BLOGS_PAGE_MAX_LIMIT = 20;
export const PHOTO_PAGE_DEFAULT_LIMIT = 60;
export const PHOTO_PAGE_MAX_LIMIT = 200;
export const CURSOR_MAX_LENGTH = 200;

type Params = { get(name: string): string | null };

/** A cursor `t:id` for lists ordered by a time and an id (newest first). */
export const encodePageCursor = (t: number, id: string) => `${Math.trunc(t)}:${id}`;

export function decodePageCursor(cursor: string): { t: number; id: string } | null {
  const i = cursor.indexOf(':');
  if (i <= 0 || cursor.length > CURSOR_MAX_LENGTH) return null;
  const t = Number(cursor.slice(0, i));
  const id = cursor.slice(i + 1);
  return Number.isSafeInteger(t) && ID.test(id) ? { t, id } : null;
}

/** `limit` and `cursor`; null when either is invalid. `maxLimit` is the cap a bigger value is cut to. */
export function parsePageQuery(params: Params, maxLimit = PAGE_MAX_LIMIT): PageQuery | null {
  const query: PageQuery = {};
  const limit = params.get('limit');
  if (limit !== null) {
    const n = Number(limit);
    if (!Number.isFinite(n) || n < 1) return null;
    query.limit = Math.min(maxLimit, Math.trunc(n));
  }
  const cursor = params.get('cursor');
  if (cursor !== null) {
    if (cursor === '' || cursor.length > CURSOR_MAX_LENGTH) return null;
    query.cursor = cursor;
  }
  return query;
}

function parseBbox(value: string | null): GeoBox | null {
  const parts = (value ?? '').split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [west, south, east, north] = parts as [number, number, number, number];
  if (south < -90 || north > 90 || south > north) return null;
  if (west < -180 || west > 180 || east < -180 || east > 180) return null;
  return { west, south, east, north };
}

// ---- blogs ---------------------------------------------------------------------------------------

export type PublicViewerDto = {
  favorited: boolean;
  /** The viewer follows the author. */
  following: boolean;
  isAuthor: boolean;
};

/** A blog in a list, on the map (its `stops` are the route of the 路线 tab) and as a card. */
export type PublicBlogSummaryDto = {
  id: string;
  title: string;
  /** A public photo id for `publicImagePath`; null = no (visible) cover. */
  coverPhotoId: string | null;
  author: PublicPhotographer;
  /** UTC ms. */
  publishedAt: number;
  /** `YYYY-MM-DD` in the trip's own time zone; null when the trip had no time range. */
  startDate: string | null;
  endDate: string | null;
  dayCount: number;
  distanceM: number | null;
  originName: string | null;
  destinationName: string | null;
  /** Public photos the blog shows. */
  photoCount: number;
  /** The first characters of the text, plain, at most `BLOG_EXCERPT_MAX` characters. */
  excerpt: string;
  /** The route: public stops in order, at most `PUBLIC_STOPS_MAX`. */
  stops: PublicStopDto[];
  favoriteCount: number;
  commentCount: number;
};

export const BLOG_EXCERPT_MAX = 140;
export const PUBLIC_STOPS_MAX = 100;
/**
 * Most distinct photos the Worker looks up to serve one blog (its cover and the photos of its
 * document, in order). The editor's `validateDoc` allows no more; this bounds an anonymous
 * request on a stored document that has more.
 */
export const PUBLIC_BLOG_PHOTOS_MAX = 300;

export type PublicBlogsQuery = PageQuery & {
  /** Blogs whose route (the box around its public stops) meets this area. */
  bbox?: GeoBox;
  /** Only this author's blogs (the photographer profile). */
  authorId?: string;
};

/** `GET /public/blogs?bbox=west,south,east,north&authorId=&limit=&cursor=`: bbox or authorId is required. */
export function parsePublicBlogsQuery(params: Params): PublicBlogsQuery | null {
  const page = parsePageQuery(params, BLOGS_PAGE_MAX_LIMIT);
  if (!page) return null;
  const query: PublicBlogsQuery = { ...page };
  const bbox = params.get('bbox');
  if (bbox !== null) {
    const box = parseBbox(bbox);
    if (!box) return null;
    query.bbox = box;
  }
  const authorId = params.get('authorId');
  if (authorId !== null) {
    if (!ID.test(authorId)) return null;
    query.authorId = authorId;
  }
  return query.bbox || query.authorId ? query : null;
}

export function publicBlogsQueryString(q: PublicBlogsQuery): string {
  const parts: string[] = [];
  if (q.bbox)
    parts.push(`bbox=${[q.bbox.west, q.bbox.south, q.bbox.east, q.bbox.north].join(',')}`);
  if (q.authorId) parts.push(`authorId=${encodeURIComponent(q.authorId)}`);
  if (q.limit !== undefined) parts.push(`limit=${Math.trunc(q.limit)}`);
  if (q.cursor) parts.push(`cursor=${encodeURIComponent(q.cursor)}`);
  return parts.join('&');
}

export type PublicBlogsResponse = {
  blogs: PublicBlogSummaryDto[];
  /** Public blogs matching the query (before paging). */
  total: number;
  nextCursor: string | null;
};

/** `GET /public/blogs/:id` */
export type PublicBlogDto = {
  blog: PublicBlogSummaryDto;
  /**
   * The public version of the document (`toPublicDoc` of blog-schema), built when it is served:
   * only photos that are public right now, no stops inside the author's privacy zones, no note
   * ids or exact note positions. Render it with `renderHtml` of blog-schema.
   */
  doc: SyncBlogDoc;
  /** The public photos the document cites (width, height, position, heading, author). */
  photos: PublicPhotoDto[];
  /** Null without a login. */
  viewer: PublicViewerDto | null;
};

// ---- place page ----------------------------------------------------------------------------------

export type PublicPlaceQuery = PageQuery & {
  range: PlaceRange;
  slot: TimeSlot | null;
  /** A first guess for a place the server has not cached; only used when it has no row. */
  hint?: { lat: number; lng: number; name?: string };
};

export const PLACE_HINT_NAME_MAX = 200;

/** `?range=recent30d|season|all&slot=dawn|day|sunset|night&lat=&lng=&name=&limit=&cursor=`. */
export function parsePublicPlaceQuery(params: Params): PublicPlaceQuery | null {
  const page = parsePageQuery(params, PHOTO_PAGE_MAX_LIMIT);
  if (!page) return null;
  const range = params.get('range') ?? 'all';
  const slot = params.get('slot');
  if (!(PLACE_RANGES as readonly string[]).includes(range)) return null;
  if (slot !== null && slot !== '' && !(TIME_SLOTS as readonly string[]).includes(slot))
    return null;
  const query: PublicPlaceQuery = {
    ...page,
    range: range as PlaceRange,
    slot: slot ? (slot as TimeSlot) : null,
  };
  const lat = params.get('lat');
  const lng = params.get('lng');
  if (lat !== null || lng !== null) {
    const la = Number(lat);
    const ln = Number(lng);
    if (lat === null || lng === null || lat === '' || lng === '') return null;
    if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) {
      return null;
    }
    const name = params.get('name');
    query.hint = { lat: la, lng: ln };
    if (name) query.hint.name = name.slice(0, PLACE_HINT_NAME_MAX);
  }
  return query;
}

export function publicPlaceQueryString(q: PublicPlaceQuery): string {
  const parts = [`range=${q.range}`];
  if (q.slot) parts.push(`slot=${q.slot}`);
  if (q.hint) {
    parts.push(`lat=${q.hint.lat}`, `lng=${q.hint.lng}`);
    if (q.hint.name) parts.push(`name=${encodeURIComponent(q.hint.name)}`);
  }
  if (q.limit !== undefined) parts.push(`limit=${Math.trunc(q.limit)}`);
  if (q.cursor) parts.push(`cursor=${encodeURIComponent(q.cursor)}`);
  return parts.join('&');
}

export type PublicRouteRefDto = {
  blogId: string;
  title: string;
  author: PublicPhotographer;
  distanceM: number | null;
  stopCount: number;
  dayCount: number;
  coverPhotoId: string | null;
};

export type PublicNearbyPlaceDto = PublicPlaceRefDto & {
  distanceM: number;
  /** On-site public photos of that place. */
  photoCount: number;
};

export const PLACE_ROUTES_MAX = 10;
export const PLACE_NEARBY_MAX = 10;
export const PLACE_NEARBY_RADIUS_M = 1500;

/** `GET /public/places/:provider/:providerId` */
export type PublicPlaceDto = {
  place: PublicPlaceRefDto & { subtitle: string | null };
  /** The filter that was applied. */
  filter: { range: PlaceRange; slot: TimeSlot | null };
  counts: {
    /** On-site photos passing the filter. */
    photos: number;
    /** Photographers among them. */
    photographers: number;
    /** On-site photos before the filter. */
    allPhotos: number;
  };
  /** On-site photos passing the filter, newest first by capture time. */
  photos: PublicPhotoDto[];
  nextCursor: string | null;
  /** Where the photos passing the filter point (the compass). */
  headings: { buckets: number[]; unknown: number; known: number; dominant: HeadingSector | null };
  /** Public routes with a stop here, newest first, at most `PLACE_ROUTES_MAX`. */
  routes: PublicRouteRefDto[];
  /** Places within `PLACE_NEARBY_RADIUS_M` that have on-site photos, nearest first. */
  nearby: PublicNearbyPlaceDto[];
  favoriteCount: number;
  /** Null without a login. */
  viewer: { favorited: boolean } | null;
};

// ---- photographer profile, photo detail, same spot -----------------------------------------------

/** `GET /public/users/:id`: the photos are paged with `limit` and `cursor`, newest first. */
export type PublicUserDto = {
  user: PublicPhotographer;
  counts: { photos: number; blogs: number; followers: number };
  photos: PublicPhotoDto[];
  nextCursor: string | null;
  /**
   * Their latest public blogs, at most `PAGE_DEFAULT_LIMIT`; more with `GET /public/blogs?authorId=`.
   * Only the first page (no `cursor`) has them; later pages answer `[]`.
   */
  blogs: PublicBlogSummaryDto[];
  /**
   * The ids among `photos` that are on-site photos (实地, decision 7) of a cached place: the pill
   * of the photo grid. Added by #32; absent from an older server.
   */
  onSitePhotoIds?: string[];
  /** Null without a login. */
  viewer: { following: boolean; isSelf: boolean } | null;
};

/** `GET /public/photos/:id` */
export type PublicPhotoDetailDto = {
  photo: PublicPhotoDto;
  /** The nearest cached place the photo is an on-site photo of; null when there is none. */
  place: PublicPlaceRefDto | null;
  /** Whether the photo can be compared (exact location, known heading) and how many match. */
  sameSpot: { comparable: boolean; count: number };
  /** Public blogs that show the photo, newest first, at most `PAGE_DEFAULT_LIMIT`. */
  blogs: { id: string; title: string }[];
  /** Public photos of the photographer: the 拍摄者 row. Added by #32; absent from an older server. */
  photographerPhotoCount?: number;
  /** Null without a login. Added by #32 for the 关注 button; absent from an older server. */
  viewer?: { following: boolean; isSelf: boolean } | null;
};

/** `GET /public/photos/:id/same-spot?limit=&cursor=` */
export type PublicSameSpotResponse = {
  base: PublicPhotoDto;
  /** Other photos from the same spot, newest first. Empty when `base` is not comparable. */
  photos: PublicPhotoDto[];
  total: number;
  nextCursor: string | null;
};

// ---- social (signed in) --------------------------------------------------------------------------

export const FAVORITE_KINDS = ['place', 'blog'] as const;
export type FavoriteKind = (typeof FAVORITE_KINDS)[number];

/** `POST /social/favorites`: sets the state, so repeating it changes nothing. */
export type FavoriteBody = {
  kind: FavoriteKind;
  /** A blog id, or `placeTarget(provider, providerId)` for a place. */
  target: string;
  favorited: boolean;
};
export type FavoriteResponse = {
  kind: FavoriteKind;
  target: string;
  favorited: boolean;
  count: number;
};
/** `GET /social/favorites`: the viewer's favorites, newest first. */
export type FavoritesResponse = { places: PublicPlaceRefDto[]; blogs: PublicBlogSummaryDto[] };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseFavoriteBody(value: unknown): FavoriteBody | null {
  if (!isObject(value)) return null;
  const { kind, target, favorited } = value;
  if (typeof favorited !== 'boolean' || typeof target !== 'string') return null;
  if (kind === 'blog') return ID.test(target) ? { kind, target, favorited } : null;
  if (kind === 'place') return parsePlaceTarget(target) ? { kind, target, favorited } : null;
  return null;
}

/** `POST /social/follows` */
export type FollowBody = { userId: string; following: boolean };
export type FollowResponse = { userId: string; following: boolean; followerCount: number };
/** `GET /social/follows`: the authors the viewer follows. */
export type FollowsResponse = { users: PublicPhotographer[] };

export function parseFollowBody(value: unknown): FollowBody | null {
  if (!isObject(value)) return null;
  const { userId, following } = value;
  if (typeof userId !== 'string' || !ID.test(userId) || typeof following !== 'boolean') return null;
  return { userId, following };
}

/** Comments are plain text. */
export const COMMENT_MAX_LENGTH = 500;

export type PublicCommentDto = {
  id: string;
  blogId: string;
  author: PublicPhotographer;
  body: string;
  /** UTC ms. */
  createdAt: number;
  /** The viewer wrote it or owns the blog; false without a login. */
  canDelete: boolean;
};

/** `GET /public/blogs/:id/comments?limit=&cursor=`, newest first. */
export type PublicCommentsResponse = {
  comments: PublicCommentDto[];
  total: number;
  nextCursor: string | null;
};

/** `POST /social/comments` → `PublicCommentDto`. */
export type CommentBody = { blogId: string; body: string };

/**
 * A comment body: plain text, trimmed, 1 to `COMMENT_MAX_LENGTH` characters (code points), no
 * control characters except line breaks. Null when invalid.
 */
export function parseCommentBody(value: unknown): CommentBody | null {
  if (!isObject(value)) return null;
  const { blogId, body } = value;
  if (typeof blogId !== 'string' || !ID.test(blogId) || typeof body !== 'string') return null;
  const text = body.trim();
  // eslint-disable-next-line no-control-regex
  if (text === '' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  if ([...text].length > COMMENT_MAX_LENGTH) return null;
  return { blogId, body: text };
}

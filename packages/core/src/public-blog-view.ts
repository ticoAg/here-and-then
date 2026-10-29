import type { GeoBox } from './map-view';
import {
  PUBLIC_STOPS_MAX,
  type PlaceProvider,
  type PublicBlogDto,
  type PublicBlogSummaryDto,
  type PublicBlogsQuery,
  type PublicBlogsResponse,
  type PublicCommentDto,
  type PublicCommentsResponse,
  type PublicStopDto,
  type PublicViewerDto,
} from './public-blog-api';
import { normalizeBbox, parsePublicPhotosResponse, viewportMoved } from './public-map';
import type { SyncBlogDoc } from './sync-protocol';

// Pure logic of the public blog screens (22 and the 路线 / 游记 tabs of the public map,
// docs/tech-stack.md 7.4): boxes for the viewport query, the route facts, the planned places a
// copied route hands to 开始旅程, a static drawing of a route, and shape guards for the answers of
// the public blog endpoints. The Worker uses the box helpers too. No I/O.

// --- boxes ------------------------------------------------------------------------------------

/** The longitude ranges a box covers in [-180, 180]: one, or two when it crosses the antimeridian. */
function lngRanges(box: GeoBox): [number, number][] {
  return box.west <= box.east
    ? [[box.west, box.east]]
    : [
        [box.west, 180],
        [-180, box.east],
      ];
}

/** Whether two boxes share any area or edge; `west > east` means a box crosses the antimeridian. */
export function boxesIntersect(a: GeoBox, b: GeoBox): boolean {
  if (a.south > b.north || b.south > a.north) return false;
  for (const [aw, ae] of lngRanges(a)) {
    for (const [bw, be] of lngRanges(b)) {
      if (aw <= be && bw <= ae) return true;
    }
  }
  return false;
}

/**
 * The box around the stops of a route; null without stops. A route that crosses the antimeridian
 * gets a box that is too wide, never one that is too small: it is only a prefilter.
 */
export function stopsBox(stops: readonly { lat: number; lng: number }[]): GeoBox | null {
  const first = stops[0];
  if (!first) return null;
  const box: GeoBox = { south: first.lat, north: first.lat, west: first.lng, east: first.lng };
  for (const s of stops) {
    box.south = Math.min(box.south, s.lat);
    box.north = Math.max(box.north, s.lat);
    box.west = Math.min(box.west, s.lng);
    box.east = Math.max(box.east, s.lng);
  }
  return box;
}

/** Blogs asked for on the map: enough for one screen of cards and routes. */
export const MAP_BLOGS_LIMIT = 30;

/** The query for the viewport of the public map's 路线 and 游记 tabs. */
export function publicBlogsQueryFor(
  viewport: GeoBox,
  limit: number = MAP_BLOGS_LIMIT,
): BlogsViewportQuery {
  return { bbox: normalizeBbox(viewport), limit };
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Stable key of a blogs query for caching and for ignoring old answers; the box is rounded to ~10 m. */
export function publicBlogsQueryKey(q: PublicBlogsQuery): string {
  const box = q.bbox ? [q.bbox.west, q.bbox.south, q.bbox.east, q.bbox.north] : [];
  return ['blogs', box.map(round4).join(','), q.authorId ?? '', q.limit ?? '', q.cursor ?? ''].join(
    '|',
  );
}

// --- route facts ------------------------------------------------------------------------------

/** `14.2` for 14 200 m; one decimal below 100 km, none above. Null for an unknown or negative distance. */
export function formatKilometers(meters: number | null): string | null {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return null;
  const km = meters / 1000;
  return km < 100 ? km.toFixed(1) : String(Math.round(km));
}

/** What the stats row and 路线要点 of screen 22 show, all from the public summary. */
export type BlogFacts = {
  days: number;
  /** Kilometres as text (`14.2`); null when the trip's length is unknown. */
  kilometers: string | null;
  stops: number;
  photos: number;
  /** First and last public stop (names the author's privacy zones did not remove). */
  start: { name: string; date: string | null } | null;
  end: { name: string; date: string | null } | null;
  /** Public stops at places the author was at (实地). */
  onSiteStops: number;
};

export function blogFacts(blog: PublicBlogSummaryDto): BlogFacts {
  const first = blog.stops[0];
  const last = blog.stops[blog.stops.length - 1];
  return {
    days: blog.dayCount,
    kilometers: formatKilometers(blog.distanceM),
    stops: blog.stops.length,
    photos: blog.photoCount,
    start: first ? { name: first.name, date: blog.startDate } : null,
    end: last ? { name: last.name, date: blog.endDate } : null,
    onSiteStops: blog.stops.filter((s) => s.onSite).length,
  };
}

// --- copy the route ---------------------------------------------------------------------------

/**
 * A place to plan, in the shape of `PlannedPlaceDraft` of the app's planned places handoff
 * (kept structural so this package does not depend on the app).
 */
export type PlannedStopDraft = {
  name: string;
  provider: 'osm' | 'custom' | 'point';
  providerId: string;
  lat: number;
  lng: number;
  kind: string | null;
};

/**
 * The places of a public route to plan again (复制路线). `osm` stops keep their provider id, so
 * the trip links the real place; `custom` stops are names with the approximate position the blog
 * shows. `point` stops (the centre of an event that had no place) are skipped: they have no
 * name worth planning and their position is only a spot. A place the route visits twice is
 * listed once, at its first visit. Only names and positions are copied.
 */
export function plannedPlacesFromStops(stops: readonly PublicStopDto[]): PlannedStopDraft[] {
  const seen = new Set<string>();
  const out: PlannedStopDraft[] = [];
  for (const s of stops) {
    if (s.provider === 'point') continue;
    const name = s.name.trim();
    if (name === '') continue;
    const key = `${s.provider}\n${s.providerId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      provider: s.provider,
      providerId: s.providerId,
      lat: s.lat,
      lng: s.lng,
      kind: s.kind,
    });
  }
  return out;
}

// --- a static drawing of a route --------------------------------------------------------------

export type ProjectedPoint = { x: number; y: number };

/**
 * Fits points into `width` x `height` (equirectangular, longitude scaled by cos(latitude), north
 * up) with `padding` around, as `renderRouteSvg` of blog-schema does for the Web page. One point
 * is centred; no points gives an empty list. The result has one entry per point, in order.
 */
export function projectRoute(
  points: readonly { lat: number; lng: number }[],
  width: number,
  height: number,
  padding = 24,
): ProjectedPoint[] {
  if (points.length === 0) return [];
  const meanLat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
  const kx = Math.cos((meanLat * Math.PI) / 180);
  const xs = points.map((p) => p.lng * kx);
  const ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const scale =
    spanX === 0 && spanY === 0
      ? 0
      : Math.min(
          spanX === 0 ? Infinity : (width - 2 * padding) / spanX,
          spanY === 0 ? Infinity : (height - 2 * padding) / spanY,
        );
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  return points.map((_, i) => ({
    x: Math.round((offsetX + ((xs[i] as number) - minX) * scale) * 10) / 10,
    y: Math.round((offsetY + ((ys[i] as number) - minY) * scale) * 10) / 10,
  }));
}

// --- guards for the answers of the endpoints --------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown): number | null => (isNum(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function toAuthor(v: unknown): { id: string; name: string } | null {
  return isObject(v) && typeof v.id === 'string' && typeof v.name === 'string'
    ? { id: v.id, name: v.name }
    : null;
}

function toStop(v: unknown): PublicStopDto | null {
  if (!isObject(v)) return null;
  const provider = v.provider;
  if (provider !== 'osm' && provider !== 'custom' && provider !== 'point') return null;
  if (
    !isNum(v.ord) ||
    !isNum(v.day) ||
    typeof v.providerId !== 'string' ||
    typeof v.name !== 'string' ||
    !isNum(v.lat) ||
    !isNum(v.lng)
  ) {
    return null;
  }
  return {
    ord: v.ord,
    day: v.day,
    provider: provider as PlaceProvider | 'point',
    providerId: v.providerId,
    name: v.name,
    lat: v.lat,
    lng: v.lng,
    kind: strOrNull(v.kind),
    onSite: v.onSite === true,
    hasPlacePage: provider === 'osm' && v.hasPlacePage !== false,
  };
}

/** A blog summary the app can show; null when an essential field is missing. */
export function parsePublicBlogSummary(v: unknown): PublicBlogSummaryDto | null {
  if (!isObject(v) || typeof v.id !== 'string' || typeof v.title !== 'string') return null;
  const author = toAuthor(v.author);
  if (!author || !isNum(v.publishedAt) || !Array.isArray(v.stops)) return null;
  const stops = v.stops.flatMap((s) => {
    const stop = toStop(s);
    return stop ? [stop] : [];
  });
  return {
    id: v.id,
    title: v.title,
    coverPhotoId: strOrNull(v.coverPhotoId),
    author,
    publishedAt: v.publishedAt,
    startDate: strOrNull(v.startDate),
    endDate: strOrNull(v.endDate),
    dayCount: numOrNull(v.dayCount) ?? 1,
    distanceM: numOrNull(v.distanceM),
    originName: strOrNull(v.originName),
    destinationName: strOrNull(v.destinationName),
    photoCount: numOrNull(v.photoCount) ?? 0,
    excerpt: typeof v.excerpt === 'string' ? v.excerpt : '',
    stops: stops.slice(0, PUBLIC_STOPS_MAX),
    favoriteCount: numOrNull(v.favoriteCount) ?? 0,
    commentCount: numOrNull(v.commentCount) ?? 0,
  };
}

/** The body of `GET /public/blogs`, or null when it does not have the shape of the contract. */
export function parsePublicBlogsResponse(body: unknown): PublicBlogsResponse | null {
  if (!isObject(body) || !Array.isArray(body.blogs) || !isNum(body.total)) return null;
  const blogs = body.blogs.flatMap((b) => {
    const blog = parsePublicBlogSummary(b);
    return blog ? [blog] : [];
  });
  return { blogs, total: body.total, nextCursor: strOrNull(body.nextCursor) };
}

function toViewer(v: unknown): PublicViewerDto | null {
  if (!isObject(v)) return null;
  return {
    favorited: v.favorited === true,
    following: v.following === true,
    isAuthor: v.isAuthor === true,
  };
}

/** The body of `GET /public/blogs/:id`, or null when it does not have the shape of the contract. */
export function parsePublicBlogDto(body: unknown): PublicBlogDto | null {
  if (!isObject(body)) return null;
  const blog = parsePublicBlogSummary(body.blog);
  const doc = body.doc;
  if (!blog || !isObject(doc) || doc.type !== 'doc' || !Array.isArray(doc.content)) return null;
  const photos = Array.isArray(body.photos)
    ? (parsePublicPhotosResponse({ photos: body.photos, total: 0, photographers: 0 })?.photos ?? [])
    : [];
  return { blog, doc: doc as SyncBlogDoc, photos, viewer: toViewer(body.viewer) };
}

/** A comment, or null when it is not one. */
export function parsePublicComment(v: unknown): PublicCommentDto | null {
  if (!isObject(v) || typeof v.id !== 'string' || typeof v.blogId !== 'string') return null;
  const author = toAuthor(v.author);
  if (!author || typeof v.body !== 'string' || !isNum(v.createdAt)) return null;
  return {
    id: v.id,
    blogId: v.blogId,
    author,
    body: v.body,
    createdAt: v.createdAt,
    canDelete: v.canDelete === true,
  };
}

/** The body of `GET /public/blogs/:id/comments`. */
export function parsePublicCommentsResponse(body: unknown): PublicCommentsResponse | null {
  if (!isObject(body) || !Array.isArray(body.comments) || !isNum(body.total)) return null;
  const comments = body.comments.flatMap((c) => {
    const comment = parsePublicComment(c);
    return comment ? [comment] : [];
  });
  return { comments, total: body.total, nextCursor: strOrNull(body.nextCursor) };
}

// --- state of the map's 路线 and 游记 tabs -----------------------------------------------------

/** Why a fetch failed; the same words as the photos of the public layer use. */
export type BlogsErrorKind = 'notConfigured' | 'offline' | 'timeout' | 'server' | 'badResponse';

/** A blogs query for a viewport: `publicBlogsQueryFor` gives one. */
export type BlogsViewportQuery = PublicBlogsQuery & { bbox: GeoBox };

/** What the 路线 and 游记 tabs of the public map's bottom panel show. */
export type BlogsState = {
  /** `idle`: the tabs are not open. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The query last asked for; the result belongs to it once `status` is `ready`. */
  request: { key: string; query: BlogsViewportQuery } | null;
  /** Kept while a new request loads so the map does not blink. */
  result: PublicBlogsResponse | null;
  error: BlogsErrorKind | null;
  /** The view left the searched area: show 在此区域搜索. */
  moved: boolean;
  selectedId: string | null;
};

export const INITIAL_BLOGS_STATE: BlogsState = {
  status: 'idle',
  request: null,
  result: null,
  error: null,
  moved: false,
  selectedId: null,
};

export type BlogsAction =
  | { type: 'request'; key: string; query: BlogsViewportQuery }
  | { type: 'loaded'; key: string; response: PublicBlogsResponse }
  | { type: 'failed'; key: string; error: BlogsErrorKind }
  | { type: 'viewport'; bounds: GeoBox }
  | { type: 'select'; id: string | null }
  | { type: 'reset' };

/**
 * State of the 路线 and 游记 tabs. Like the photos' reducer, answers of requests that are no
 * longer the current one are ignored, and the selected blog is dropped when the new result does
 * not contain it.
 */
export function blogsReducer(state: BlogsState, action: BlogsAction): BlogsState {
  switch (action.type) {
    case 'request':
      return {
        ...state,
        status: 'loading',
        request: { key: action.key, query: action.query },
        error: null,
        moved: false,
      };
    case 'loaded': {
      if (state.request?.key !== action.key) return state;
      const selected = action.response.blogs.some((b) => b.id === state.selectedId);
      return {
        ...state,
        status: 'ready',
        result: action.response,
        error: null,
        selectedId: selected ? state.selectedId : null,
      };
    }
    case 'failed':
      if (state.request?.key !== action.key) return state;
      return { ...state, status: 'error', result: null, error: action.error, selectedId: null };
    case 'viewport': {
      if (!state.request || state.status === 'idle') return state;
      const moved = viewportMoved(
        state.request.query.bbox,
        action.bounds,
        state.result?.nextCursor != null,
      );
      return moved === state.moved ? state : { ...state, moved };
    }
    case 'select':
      return state.selectedId === action.id ? state : { ...state, selectedId: action.id };
    case 'reset':
      return state.status === 'idle' && state.request === null && state.selectedId === null
        ? state
        : INITIAL_BLOGS_STATE;
  }
}

/** The blogs the 路线 tab draws: those with at least two public stops make a line. */
export function routesOf(blogs: readonly PublicBlogSummaryDto[]): PublicBlogSummaryDto[] {
  return blogs.filter((b) => b.stops.length >= 2);
}

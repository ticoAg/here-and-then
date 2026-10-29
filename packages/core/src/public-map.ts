import { headingSector, type HeadingSector } from './heading';
import type { GeoBox } from './map-view';
import {
  PUBLIC_PHOTOS_DEFAULT_LIMIT,
  type PublicPhotoDto,
  type PublicPhotosQuery,
  type PublicPhotosResponse,
} from './public-api';

// Pure logic of the public layer of the map tab (prototype 11, docs/tech-stack.md 7.3):
// filters to query, "moved away" detection for 在此区域搜索, card text, a small response cache and
// the reducer of the bottom panel. The app wires these to `GET /public/photos`; no I/O here.

// --- filters and query ------------------------------------------------------------------------

/** The three switches under the public layer of 图层与筛选. */
export type PublicMapFilters = {
  /** 只看近一年 */
  recentOnly: boolean;
  /** 只看有朝向 */
  headingOnly: boolean;
  /** 叠加我的照片: also draw my own located photos. On by default, like the prototype. */
  overlayMine: boolean;
};

export const DEFAULT_PUBLIC_MAP_FILTERS: PublicMapFilters = {
  recentOnly: false,
  headingOnly: false,
  overlayMine: true,
};

/** Whether any switch differs from its default; the menu button then shows its dot. */
export function publicFiltersActive(f: PublicMapFilters): boolean {
  return (
    f.recentOnly !== DEFAULT_PUBLIC_MAP_FILTERS.recentOnly ||
    f.headingOnly !== DEFAULT_PUBLIC_MAP_FILTERS.headingOnly ||
    f.overlayMine !== DEFAULT_PUBLIC_MAP_FILTERS.overlayMine
  );
}

export const PUBLIC_RECENT_DAYS = 365;
const DAY_MS = 86_400_000;

/**
 * `since` for 只看近一年: the start of the UTC day 365 days before `now`. The server compares
 * UTC days anyway, and a value that only changes at midnight keeps cache keys stable.
 */
export function recentSince(now: number): number {
  return Math.floor((now - PUBLIC_RECENT_DAYS * DAY_MS) / DAY_MS) * DAY_MS;
}

const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/**
 * A map viewport box as the API accepts it: latitudes clamped to ±90, longitudes wrapped into
 * [-180, 180] (the map reports values past ±180 when the world repeats), and a box at least
 * 360° wide becomes the whole longitude range.
 */
export function normalizeBbox(box: GeoBox): GeoBox {
  const south = Math.max(-90, Math.min(90, Math.min(box.south, box.north)));
  const north = Math.max(-90, Math.min(90, Math.max(box.south, box.north)));
  const span = box.west <= box.east ? box.east - box.west : box.east + 360 - box.west;
  if (span >= 360) return { south, north, west: -180, east: 180 };
  // +180 stays +180 as an east edge; as a west edge it is the same meridian as -180.
  return {
    south,
    north,
    west: wrapLng(box.west),
    east: box.east === 180 ? 180 : wrapLng(box.east),
  };
}

/** The query for the viewport and the switches. `now` is only read for 只看近一年. */
export function publicQueryFor(
  viewport: GeoBox,
  filters: Partial<Pick<PublicMapFilters, 'recentOnly' | 'headingOnly'>>,
  now: number,
  limit: number = PUBLIC_PHOTOS_DEFAULT_LIMIT,
): PublicPhotosQuery {
  const query: PublicPhotosQuery = { bbox: normalizeBbox(viewport), limit };
  if (filters.recentOnly) query.since = recentSince(now);
  if (filters.headingOnly) query.headingOnly = true;
  return query;
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Stable key of a query for caching: the box is rounded to about 10 m. */
export function publicQueryKey(q: PublicPhotosQuery): string {
  const { west, south, east, north } = q.bbox;
  return [
    [west, south, east, north].map(round4).join(','),
    q.since ?? '',
    q.headingOnly ? 1 : 0,
    q.limit ?? '',
  ].join('|');
}

// --- "在此区域搜索" -----------------------------------------------------------------------------

/** The longitude ranges a box covers in [-180, 180]: one, or two when it crosses the antimeridian. */
function lngRanges(box: GeoBox): [number, number][] {
  return box.west <= box.east
    ? [[box.west, box.east]]
    : [
        [box.west, 180],
        [-180, box.east],
      ];
}

/**
 * The share (0..1) of `view` that lies inside `searched`: how much of what the user sees was
 * covered by the last search. A zero-area view counts as covered.
 */
export function viewportCoverage(searched: GeoBox, view: GeoBox): number {
  const v = normalizeBbox(view);
  const s = normalizeBbox(searched);
  const height = v.north - v.south;
  const latOverlap = Math.max(0, Math.min(v.north, s.north) - Math.max(v.south, s.south));
  let viewWidth = 0;
  let overlapWidth = 0;
  for (const [vw, ve] of lngRanges(v)) {
    viewWidth += ve - vw;
    for (const [sw, se] of lngRanges(s)) {
      overlapWidth += Math.max(0, Math.min(ve, se) - Math.max(vw, sw));
    }
  }
  const area = height * viewWidth;
  if (area <= 0) return 1;
  return (latOverlap * overlapWidth) / area;
}

/** Below this share of the view inside the searched area, 在此区域搜索 appears. */
export const PUBLIC_MOVED_COVERAGE = 0.75;
/** After a truncated result, zooming in to less than this share of the searched area also counts. */
export const PUBLIC_ZOOMED_IN_RATIO = 0.5;

const boxArea = (b: GeoBox) => {
  const n = normalizeBbox(b);
  const width = lngRanges(n).reduce((sum, [w, e]) => sum + (e - w), 0);
  return (n.north - n.south) * width;
};

/**
 * Whether the view moved far enough from the searched area to offer 在此区域搜索: most of the
 * view is outside it (panned or zoomed out), or the result was truncated and the user zoomed in,
 * where a new search shows more photos.
 */
export function viewportMoved(searched: GeoBox, view: GeoBox, truncated = false): boolean {
  if (viewportCoverage(searched, view) < PUBLIC_MOVED_COVERAGE) return true;
  if (!truncated) return false;
  const before = boxArea(searched);
  return before > 0 && boxArea(view) < before * PUBLIC_ZOOMED_IN_RATIO;
}

// --- response ---------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown) => (isNum(v) ? v : null);

/** Keeps a photo the app can draw; null for anything without an id, a position or a photographer. */
function toPhoto(v: unknown): PublicPhotoDto | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !isNum(v.lat) || !isNum(v.lng)) return null;
  const who = v.photographer;
  if (!isRecord(who) || typeof who.id !== 'string' || typeof who.name !== 'string') return null;
  const device = isRecord(v.device)
    ? {
        make: typeof v.device.make === 'string' ? v.device.make : null,
        model: typeof v.device.model === 'string' ? v.device.model : null,
        focalLengthMm: numOrNull(v.device.focalLengthMm),
      }
    : undefined;
  return {
    id: v.id,
    lat: v.lat,
    lng: v.lng,
    approx: v.approx === true,
    headingDeg: numOrNull(v.headingDeg),
    takenAt: numOrNull(v.takenAt),
    takenOffsetMin: numOrNull(v.takenOffsetMin),
    takenDate: typeof v.takenDate === 'string' ? v.takenDate : null,
    photographer: { id: who.id, name: who.name },
    ...(device ? { device } : {}),
    width: numOrNull(v.width) ?? 0,
    height: numOrNull(v.height) ?? 0,
  };
}

/** The body of `GET /public/photos`, or null when it does not have the shape of the contract. */
export function parsePublicPhotosResponse(body: unknown): PublicPhotosResponse | null {
  if (!isRecord(body) || !Array.isArray(body.photos)) return null;
  if (!isNum(body.total) || !isNum(body.photographers)) return null;
  const photos = body.photos.flatMap((p) => {
    const photo = toPhoto(p);
    return photo ? [photo] : [];
  });
  return {
    photos,
    total: body.total,
    photographers: body.photographers,
    truncated: body.truncated === true,
  };
}

// --- cards ------------------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * When a public photo was taken, for its card: `2026-10-05 14:32` in the photo's own time zone
 * when the owner shared minute precision (`takenAt` with `takenOffsetMin`), otherwise the shared
 * local day `2026-10-05`; null when the photo has no capture time.
 */
export function formatPublicTaken(
  p: Pick<PublicPhotoDto, 'takenAt' | 'takenOffsetMin' | 'takenDate'>,
): string | null {
  if (p.takenAt != null && p.takenOffsetMin != null) {
    const d = new Date(p.takenAt + p.takenOffsetMin * 60_000);
    return (
      `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ` +
      `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
    );
  }
  return p.takenDate;
}

/** The 8-sector name of a public photo's heading, or null when it is unknown. */
export function publicHeadingSector(p: Pick<PublicPhotoDto, 'headingDeg'>): HeadingSector | null {
  return headingSector(p.headingDeg);
}

/** Key to order cards: the shared day (`YYYY-MM-DD`), or the local day derived from the minute. */
function dayKey(p: PublicPhotoDto): string {
  return formatPublicTaken(p)?.slice(0, 10) ?? '';
}

/** Newest first; photos without a date last; ties keep the server's order. */
export function sortPublicPhotos(photos: readonly PublicPhotoDto[]): PublicPhotoDto[] {
  return photos
    .map((p, i) => ({ p, i, k: dayKey(p) }))
    .sort((a, b) => (a.k === b.k ? a.i - b.i : a.k < b.k ? 1 : -1))
    .map((x) => x.p);
}

// --- cache ------------------------------------------------------------------------------------

/**
 * A small least-recently-used cache whose entries also expire, so a withdrawn photo does not
 * stay on the map for long. Time is passed in to keep it testable.
 */
export class ResponseCache<V> {
  private readonly entries = new Map<string, { value: V; at: number }>();
  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string, now: number): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (now - hit.at > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Re-insert so the Map's order is the recency order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, now: number): void {
    this.entries.delete(key);
    this.entries.set(key, { value, at: now });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

// --- bottom panel state -----------------------------------------------------------------------

export type ExploreTab = 'photos' | 'routes' | 'blogs';

/** Why a fetch failed; the panel words each one. */
export type ExploreErrorKind = 'notConfigured' | 'offline' | 'timeout' | 'server' | 'badResponse';

export type ExploreState = {
  tab: ExploreTab;
  /** `idle`: the public layer is not open (or has nothing to show yet). */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The query last asked for; the result belongs to it once `status` is `ready`. */
  request: { key: string; query: PublicPhotosQuery } | null;
  /** The photos to show. Kept while a new request loads so the map does not blink. */
  result: PublicPhotosResponse | null;
  error: ExploreErrorKind | null;
  /** The view left the searched area: show 在此区域搜索. */
  moved: boolean;
  selectedId: string | null;
};

export const INITIAL_EXPLORE_STATE: ExploreState = {
  tab: 'photos',
  status: 'idle',
  request: null,
  result: null,
  error: null,
  moved: false,
  selectedId: null,
};

export type ExploreAction =
  | { type: 'request'; key: string; query: PublicPhotosQuery }
  | { type: 'loaded'; key: string; response: PublicPhotosResponse }
  | { type: 'failed'; key: string; error: ExploreErrorKind }
  | { type: 'viewport'; bounds: GeoBox }
  | { type: 'tab'; tab: ExploreTab }
  | { type: 'select'; id: string | null }
  | { type: 'reset' };

/**
 * State of the public layer's panel. Answers of requests that are no longer the current one are
 * ignored (`key` differs), so a slow old response cannot overwrite a newer one.
 */
export function exploreReducer(state: ExploreState, action: ExploreAction): ExploreState {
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
      const selected = action.response.photos.some((p) => p.id === state.selectedId);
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
        state.result?.truncated ?? false,
      );
      return moved === state.moved ? state : { ...state, moved };
    }
    case 'tab':
      return state.tab === action.tab ? state : { ...state, tab: action.tab };
    case 'select':
      return state.selectedId === action.id ? state : { ...state, selectedId: action.id };
    case 'reset':
      return state.status === 'idle' && state.request === null && state.selectedId === null
        ? state
        : { ...INITIAL_EXPLORE_STATE, tab: state.tab };
  }
}

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUBLIC_MAP_FILTERS,
  INITIAL_EXPLORE_STATE,
  ResponseCache,
  exploreReducer,
  formatPublicTaken,
  normalizeBbox,
  parsePublicPhotosResponse,
  publicFiltersActive,
  publicHeadingSector,
  publicQueryFor,
  publicQueryKey,
  recentSince,
  sortPublicPhotos,
  viewportCoverage,
  viewportMoved,
  type ExploreState,
  type PublicPhotoDto,
  type PublicPhotosResponse,
} from '../src';

const DAY = 86_400_000;
const box = { west: 120, south: 30, east: 121, north: 31 };

const photo = (id: string, over: Partial<PublicPhotoDto> = {}): PublicPhotoDto => ({
  id,
  lat: 30.5,
  lng: 120.5,
  approx: false,
  headingDeg: null,
  takenAt: null,
  takenOffsetMin: null,
  takenDate: null,
  photographer: { id: 'u1', name: 'Lin' },
  width: 1000,
  height: 800,
  ...over,
});

const response = (photos: PublicPhotoDto[], over: Partial<PublicPhotosResponse> = {}) => ({
  photos,
  total: photos.length,
  photographers: 1,
  truncated: false,
  ...over,
});

describe('filters', () => {
  it('shows the dot for any non-default switch', () => {
    expect(publicFiltersActive(DEFAULT_PUBLIC_MAP_FILTERS)).toBe(false);
    expect(publicFiltersActive({ ...DEFAULT_PUBLIC_MAP_FILTERS, recentOnly: true })).toBe(true);
    expect(publicFiltersActive({ ...DEFAULT_PUBLIC_MAP_FILTERS, headingOnly: true })).toBe(true);
    expect(publicFiltersActive({ ...DEFAULT_PUBLIC_MAP_FILTERS, overlayMine: false })).toBe(true);
  });

  it('puts since at the start of the UTC day 365 days back', () => {
    const now = Date.UTC(2026, 9, 29, 15, 30);
    expect(recentSince(now)).toBe(Date.UTC(2025, 9, 29));
    expect(recentSince(now) % DAY).toBe(0);
    // Same value all day, so cache keys do not change from minute to minute.
    expect(recentSince(now + 3 * 3_600_000)).toBe(recentSince(now));
  });
});

describe('publicQueryFor', () => {
  const now = Date.UTC(2026, 9, 29);
  it('maps the switches to since and headingOnly', () => {
    expect(publicQueryFor(box, DEFAULT_PUBLIC_MAP_FILTERS, now)).toEqual({ bbox: box, limit: 200 });
    expect(publicQueryFor(box, { recentOnly: true, headingOnly: true }, now, 100)).toEqual({
      bbox: box,
      since: Date.UTC(2025, 9, 29),
      headingOnly: true,
      limit: 100,
    });
  });

  it('wraps a world-sized viewport into what the server accepts', () => {
    const q = publicQueryFor({ west: -250, south: -95, east: 260, north: 91 }, {}, now);
    expect(q.bbox).toEqual({ west: -180, south: -90, east: 180, north: 90 });
  });
});

describe('normalizeBbox', () => {
  it('wraps longitudes past the antimeridian into a crossing box', () => {
    expect(normalizeBbox({ west: 170, south: 0, east: 190, north: 10 })).toEqual({
      west: 170,
      south: 0,
      east: -170,
      north: 10,
    });
    expect(normalizeBbox({ west: -200, south: 0, east: -170, north: 10 })).toEqual({
      west: 160,
      south: 0,
      east: -170,
      north: 10,
    });
  });

  it('keeps an east edge on +180', () => {
    expect(normalizeBbox({ west: 170, south: 0, east: 180, north: 10 }).east).toBe(180);
  });
});

describe('publicQueryKey', () => {
  it('is the same for the same query and ignores noise below ~10 m', () => {
    const a = publicQueryFor(box, { headingOnly: true }, 0);
    const b = publicQueryFor({ ...box, west: box.west + 0.000001 }, { headingOnly: true }, 0);
    expect(publicQueryKey(a)).toBe(publicQueryKey(b));
  });

  it('differs by filter and by box', () => {
    const base = publicQueryFor(box, {}, 0);
    expect(publicQueryKey(base)).not.toBe(
      publicQueryKey(publicQueryFor(box, { headingOnly: true }, 0)),
    );
    expect(publicQueryKey(base)).not.toBe(
      publicQueryKey(publicQueryFor(box, { recentOnly: true }, DAY * 800)),
    );
    expect(publicQueryKey(base)).not.toBe(
      publicQueryKey(publicQueryFor({ ...box, east: 121.5 }, {}, 0)),
    );
  });
});

describe('viewportCoverage and viewportMoved', () => {
  it('is 1 for the same or an inner view and 0 for a disjoint one', () => {
    expect(viewportCoverage(box, box)).toBe(1);
    expect(viewportCoverage(box, { west: 120.2, south: 30.2, east: 120.8, north: 30.8 })).toBe(1);
    expect(viewportCoverage(box, { west: 130, south: 30, east: 131, north: 31 })).toBe(0);
  });

  it('measures the share of the view that is covered', () => {
    expect(viewportCoverage(box, { west: 120.5, south: 30, east: 121.5, north: 31 })).toBeCloseTo(
      0.5,
    );
  });

  it('handles boxes across the antimeridian', () => {
    const searched = { west: 170, south: 0, east: -170, north: 10 };
    expect(viewportCoverage(searched, { west: 175, south: 0, east: -175, north: 10 })).toBe(1);
    expect(viewportCoverage(searched, { west: -175, south: 0, east: -165, north: 10 })).toBeCloseTo(
      0.5,
    );
  });

  it('does not count a small pan, counts a large pan and zooming out', () => {
    expect(viewportMoved(box, { west: 120.1, south: 30.1, east: 121.1, north: 31.1 })).toBe(false);
    expect(viewportMoved(box, { west: 120.6, south: 30, east: 121.6, north: 31 })).toBe(true);
    expect(viewportMoved(box, { west: 119, south: 29, east: 122, north: 32 })).toBe(true);
  });

  it('counts zooming in only after a truncated result', () => {
    const zoomedIn = { west: 120.3, south: 30.3, east: 120.7, north: 30.7 };
    expect(viewportMoved(box, zoomedIn, false)).toBe(false);
    expect(viewportMoved(box, zoomedIn, true)).toBe(true);
  });
});

describe('parsePublicPhotosResponse', () => {
  const wire = {
    id: 'p1',
    lat: 30.2,
    lng: 120.1,
    approx: true,
    headingDeg: 252,
    takenAt: null,
    takenOffsetMin: null,
    takenDate: '2026-10-05',
    photographer: { id: 'u1', name: 'Lin' },
    width: 2048,
    height: 1365,
  };

  it('accepts the contract shape', () => {
    const body = { photos: [wire], total: 1284, photographers: 316, truncated: true };
    expect(parsePublicPhotosResponse(body)).toEqual(body);
  });

  it('fills missing nullable fields and keeps the optional device', () => {
    const rest: Record<string, unknown> = { ...wire };
    delete rest.headingDeg;
    delete rest.takenDate;
    const parsed = parsePublicPhotosResponse({
      photos: [{ ...rest, device: { make: 'Apple', focalLengthMm: 26 } }],
      total: 1,
      photographers: 1,
    });
    expect(parsed?.truncated).toBe(false);
    expect(parsed?.photos[0]).toMatchObject({
      headingDeg: null,
      takenDate: null,
      device: { make: 'Apple', model: null, focalLengthMm: 26 },
    });
  });

  it('drops photos without a position or photographer, and rejects other bodies', () => {
    const parsed = parsePublicPhotosResponse({
      photos: [wire, { ...wire, id: 'p2', lat: 'x' }, { ...wire, id: 'p3', photographer: null }],
      total: 3,
      photographers: 1,
      truncated: false,
    });
    expect(parsed?.photos.map((p) => p.id)).toEqual(['p1']);
    expect(parsePublicPhotosResponse(null)).toBeNull();
    expect(parsePublicPhotosResponse({ photos: [], total: 'many', photographers: 0 })).toBeNull();
    expect(parsePublicPhotosResponse({ total: 0, photographers: 0 })).toBeNull();
  });
});

describe('card text', () => {
  it('shows the photo-local time when the minute is shared', () => {
    // 2026-10-05 06:32 UTC at UTC+8.
    const takenAt = Date.UTC(2026, 9, 5, 6, 32);
    expect(formatPublicTaken({ takenAt, takenOffsetMin: 480, takenDate: '2026-10-05' })).toBe(
      '2026-10-05 14:32',
    );
    // The local day can differ from the UTC day.
    expect(
      formatPublicTaken({
        takenAt: Date.UTC(2026, 9, 5, 20, 5),
        takenOffsetMin: 480,
        takenDate: '2026-10-06',
      }),
    ).toBe('2026-10-06 04:05');
  });

  it('falls back to the shared day, then to nothing', () => {
    expect(
      formatPublicTaken({ takenAt: null, takenOffsetMin: null, takenDate: '2025-11-14' }),
    ).toBe('2025-11-14');
    expect(formatPublicTaken({ takenAt: null, takenOffsetMin: null, takenDate: null })).toBeNull();
  });

  it('names the 8 sectors and treats null as unknown', () => {
    expect(publicHeadingSector({ headingDeg: 252 })).toBe('W');
    expect(publicHeadingSector({ headingDeg: 22.5 })).toBe('NE');
    expect(publicHeadingSector({ headingDeg: 359 })).toBe('N');
    expect(publicHeadingSector({ headingDeg: null })).toBeNull();
  });

  it('sorts newest first, undated last, ties in server order', () => {
    const sorted = sortPublicPhotos([
      photo('a', { takenDate: '2025-01-01' }),
      photo('b'),
      photo('c', { takenDate: '2026-10-05' }),
      photo('d', { takenDate: '2025-01-01' }),
      photo('e', {
        takenAt: Date.UTC(2026, 9, 5, 20),
        takenOffsetMin: 480,
        takenDate: '2026-10-06',
      }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(['e', 'c', 'a', 'd', 'b']);
  });
});

describe('ResponseCache', () => {
  it('returns entries until they expire', () => {
    const cache = new ResponseCache<string>(5, 1000);
    cache.set('k', 'v', 0);
    expect(cache.get('k', 999)).toBe('v');
    expect(cache.get('k', 1001)).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('drops the least recently used entry over the limit', () => {
    const cache = new ResponseCache<number>(2, 1000);
    cache.set('a', 1, 0);
    cache.set('b', 2, 0);
    cache.get('a', 1); // a is now more recent than b
    cache.set('c', 3, 2);
    expect(cache.get('b', 3)).toBeUndefined();
    expect(cache.get('a', 3)).toBe(1);
    expect(cache.get('c', 3)).toBe(3);
  });
});

describe('exploreReducer', () => {
  const query = publicQueryFor(box, {}, 0);
  const key = publicQueryKey(query);
  const loading = exploreReducer(INITIAL_EXPLORE_STATE, { type: 'request', key, query });

  it('goes idle -> loading -> ready', () => {
    expect(loading.status).toBe('loading');
    const res = response([photo('a')]);
    const ready = exploreReducer(loading, { type: 'loaded', key, response: res });
    expect(ready).toMatchObject({ status: 'ready', result: res, error: null });
  });

  it('ignores the answer of a request that is no longer current', () => {
    const next = exploreReducer(loading, { type: 'request', key: 'other', query });
    expect(exploreReducer(next, { type: 'loaded', key, response: response([]) })).toBe(next);
    expect(exploreReducer(next, { type: 'failed', key, error: 'offline' })).toBe(next);
  });

  it('keeps the previous result while loading and clears it on failure', () => {
    const ready = exploreReducer(loading, {
      type: 'loaded',
      key,
      response: response([photo('a')]),
    });
    const again = exploreReducer(ready, { type: 'request', key: 'k2', query });
    expect(again.status).toBe('loading');
    expect(again.result?.photos).toHaveLength(1);
    const failed = exploreReducer(again, { type: 'failed', key: 'k2', error: 'timeout' });
    expect(failed).toMatchObject({ status: 'error', result: null, error: 'timeout' });
  });

  it('drops a selection that is not in the new result', () => {
    let s: ExploreState = exploreReducer(loading, {
      type: 'loaded',
      key,
      response: response([photo('a'), photo('b')]),
    });
    s = exploreReducer(s, { type: 'select', id: 'b' });
    expect(s.selectedId).toBe('b');
    s = exploreReducer(s, { type: 'request', key: 'k2', query });
    expect(s.selectedId).toBe('b');
    s = exploreReducer(s, { type: 'loaded', key: 'k2', response: response([photo('a')]) });
    expect(s.selectedId).toBeNull();
  });

  it('sets moved when the view leaves the searched area, and a new request clears it', () => {
    const ready = exploreReducer(loading, { type: 'loaded', key, response: response([]) });
    expect(exploreReducer(ready, { type: 'viewport', bounds: box })).toBe(ready);
    const moved = exploreReducer(ready, {
      type: 'viewport',
      bounds: { west: 125, south: 30, east: 126, north: 31 },
    });
    expect(moved.moved).toBe(true);
    expect(exploreReducer(moved, { type: 'request', key: 'k2', query }).moved).toBe(false);
  });

  it('ignores the viewport before anything was requested', () => {
    expect(exploreReducer(INITIAL_EXPLORE_STATE, { type: 'viewport', bounds: box })).toBe(
      INITIAL_EXPLORE_STATE,
    );
  });

  it('does not change the state when there is nothing to reset', () => {
    expect(exploreReducer(INITIAL_EXPLORE_STATE, { type: 'reset' })).toBe(INITIAL_EXPLORE_STATE);
  });

  it('keeps the tab across a reset', () => {
    const s = exploreReducer(loading, { type: 'tab', tab: 'routes' });
    expect(exploreReducer(s, { type: 'reset' })).toEqual({
      ...INITIAL_EXPLORE_STATE,
      tab: 'routes',
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  INITIAL_BLOGS_STATE,
  blogFacts,
  blogsReducer,
  boxesIntersect,
  formatKilometers,
  parsePublicBlogDto,
  parsePublicBlogSummary,
  parsePublicBlogsResponse,
  parsePublicCommentsResponse,
  plannedPlacesFromStops,
  projectRoute,
  publicBlogsQueryFor,
  routesOf,
  publicBlogsQueryKey,
  stopsBox,
  type PublicBlogSummaryDto,
  type PublicStopDto,
} from '../src';

const stop = (ord: number, patch: Partial<PublicStopDto> = {}): PublicStopDto => ({
  ord,
  day: 1,
  provider: 'osm',
  providerId: `node/${ord + 1}`,
  name: `Stop ${ord + 1}`,
  lat: 30 + ord,
  lng: 100 + ord,
  kind: 'tourism',
  onSite: false,
  hasPlacePage: true,
  ...patch,
});

const summary = (patch: Partial<PublicBlogSummaryDto> = {}): PublicBlogSummaryDto => ({
  id: 'b1',
  title: 'Three days',
  coverPhotoId: null,
  author: { id: 'u1', name: 'Lin' },
  publishedAt: 10,
  startDate: '2026-10-05',
  endDate: '2026-10-07',
  dayCount: 3,
  distanceM: 14_200,
  originName: null,
  destinationName: null,
  photoCount: 12,
  excerpt: 'Hello',
  stops: [stop(0, { onSite: true }), stop(1), stop(2)],
  favoriteCount: 4,
  commentCount: 2,
  ...patch,
});

describe('boxesIntersect', () => {
  const box = (west: number, south: number, east: number, north: number) => ({
    west,
    south,
    east,
    north,
  });

  it('is true for overlapping and touching boxes, false for apart ones', () => {
    expect(boxesIntersect(box(0, 0, 10, 10), box(5, 5, 15, 15))).toBe(true);
    expect(boxesIntersect(box(0, 0, 10, 10), box(10, 10, 20, 20))).toBe(true);
    expect(boxesIntersect(box(0, 0, 10, 10), box(11, 0, 20, 10))).toBe(false);
    expect(boxesIntersect(box(0, 0, 10, 10), box(0, 11, 10, 20))).toBe(false);
  });

  it('handles a viewport across the antimeridian', () => {
    const view = box(170, -10, -170, 10);
    expect(boxesIntersect(view, box(175, 0, 178, 5))).toBe(true);
    expect(boxesIntersect(view, box(-175, 0, -172, 5))).toBe(true);
    expect(boxesIntersect(view, box(0, 0, 10, 5))).toBe(false);
    expect(boxesIntersect(box(0, 0, 10, 5), view)).toBe(false);
    expect(boxesIntersect(view, box(160, 0, -175, 5))).toBe(true);
  });
});

describe('stopsBox', () => {
  it('is null without stops and the extent otherwise', () => {
    expect(stopsBox([])).toBeNull();
    expect(stopsBox([stop(0), stop(2), stop(1)])).toEqual({
      south: 30,
      north: 32,
      west: 100,
      east: 102,
    });
  });
});

describe('public blogs query', () => {
  it('normalizes the viewport and keys equal boxes alike', () => {
    const q = publicBlogsQueryFor({ west: 190, south: -95, east: 200, north: 10 }, 20);
    expect(q).toEqual({ bbox: { west: -170, south: -90, east: -160, north: 10 }, limit: 20 });
    const a = publicBlogsQueryKey(publicBlogsQueryFor({ west: 1, south: 2, east: 3, north: 4 }));
    const b = publicBlogsQueryKey(
      publicBlogsQueryFor({ west: 1.000001, south: 2, east: 3, north: 4 }),
    );
    const c = publicBlogsQueryKey(publicBlogsQueryFor({ west: 1.1, south: 2, east: 3, north: 4 }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('formatKilometers and blogFacts', () => {
  it('formats distances', () => {
    expect(formatKilometers(14_200)).toBe('14.2');
    expect(formatKilometers(0)).toBe('0.0');
    expect(formatKilometers(250_400)).toBe('250');
    expect(formatKilometers(null)).toBeNull();
    expect(formatKilometers(-1)).toBeNull();
  });

  it('reads the stats and the route points from the summary', () => {
    expect(blogFacts(summary())).toEqual({
      days: 3,
      kilometers: '14.2',
      stops: 3,
      photos: 12,
      start: { name: 'Stop 1', date: '2026-10-05' },
      end: { name: 'Stop 3', date: '2026-10-07' },
      onSiteStops: 1,
    });
    expect(blogFacts(summary({ stops: [], distanceM: null }))).toMatchObject({
      start: null,
      end: null,
      kilometers: null,
      stops: 0,
    });
  });
});

describe('plannedPlacesFromStops', () => {
  it('keeps places and custom places, skips points and repeats', () => {
    const stops = [
      stop(0),
      stop(1, { provider: 'point', providerId: '', name: 'Somewhere', hasPlacePage: false }),
      stop(2, { provider: 'custom', providerId: 'my-spot', name: 'My spot', hasPlacePage: false }),
      stop(3, { providerId: 'node/1', name: 'Stop 1 again' }),
      stop(4, { name: '  ' }),
    ];
    expect(plannedPlacesFromStops(stops)).toEqual([
      { name: 'Stop 1', provider: 'osm', providerId: 'node/1', lat: 30, lng: 100, kind: 'tourism' },
      {
        name: 'My spot',
        provider: 'custom',
        providerId: 'my-spot',
        lat: 32,
        lng: 102,
        kind: 'tourism',
      },
    ]);
  });

  it('copies nothing from a route made of points', () => {
    expect(plannedPlacesFromStops([stop(0, { provider: 'point', providerId: '' })])).toEqual([]);
  });

  it('copies only names and positions', () => {
    const [draft] = plannedPlacesFromStops([stop(0, { onSite: true, day: 2 })]);
    expect(Object.keys(draft ?? {}).sort()).toEqual([
      'kind',
      'lat',
      'lng',
      'name',
      'provider',
      'providerId',
    ]);
  });
});

describe('projectRoute', () => {
  it('fits the points into the box with north up', () => {
    const at = projectRoute(
      [
        { lat: 0, lng: 0 },
        { lat: 1, lng: 0 },
      ],
      100,
      100,
      10,
    );
    expect(at).toHaveLength(2);
    // The northern point is higher on the screen (smaller y).
    expect(at[1]!.y).toBeLessThan(at[0]!.y);
    for (const p of at) {
      expect(p.x).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeLessThanOrEqual(90);
    }
  });

  it('centres a single point and draws nothing for none', () => {
    expect(projectRoute([{ lat: 5, lng: 5 }], 200, 100)).toEqual([{ x: 100, y: 50 }]);
    expect(projectRoute([], 200, 100)).toEqual([]);
  });

  it('never gives NaN for points on top of each other', () => {
    const at = projectRoute(
      [
        { lat: 5, lng: 5 },
        { lat: 5, lng: 5 },
      ],
      200,
      100,
    );
    expect(at.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });
});

describe('response guards', () => {
  it('keeps the blogs it can draw and drops the rest', () => {
    const parsed = parsePublicBlogsResponse({
      blogs: [
        summary(),
        { id: 'x' },
        summary({ id: 'b2', stops: [stop(0), { ord: 'a' }] as never }),
      ],
      total: 3,
      nextCursor: null,
    });
    expect(parsed?.blogs.map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(parsed?.blogs[1]?.stops).toHaveLength(1);
    expect(parsePublicBlogsResponse({ blogs: 'no', total: 1 })).toBeNull();
    expect(parsePublicBlogsResponse(null)).toBeNull();
  });

  it('reads a blog with its document, photos and viewer', () => {
    const dto = parsePublicBlogDto({
      blog: summary(),
      doc: { type: 'doc', content: [] },
      photos: [
        {
          id: 'p1',
          lat: 1,
          lng: 2,
          approx: false,
          headingDeg: null,
          takenAt: null,
          takenOffsetMin: null,
          takenDate: '2026-10-05',
          photographer: { id: 'u1', name: 'Lin' },
          width: 10,
          height: 10,
        },
        { id: 'broken' },
      ],
      viewer: { favorited: true, following: false, isAuthor: false },
    });
    expect(dto?.photos.map((p) => p.id)).toEqual(['p1']);
    expect(dto?.viewer).toEqual({ favorited: true, following: false, isAuthor: false });
    expect(parsePublicBlogDto({ blog: summary(), doc: { type: 'doc', content: [] } })?.viewer).toBe(
      null,
    );
    expect(parsePublicBlogDto({ blog: summary(), doc: 'x' })).toBeNull();
    expect(parsePublicBlogSummary({ ...summary(), author: null })).toBeNull();
  });

  it('reads comments', () => {
    const parsed = parsePublicCommentsResponse({
      comments: [
        {
          id: 'c1',
          blogId: 'b1',
          author: { id: 'u2', name: 'Kai' },
          body: 'Nice',
          createdAt: 5,
          canDelete: true,
        },
        { id: 'c2' },
      ],
      total: 2,
      nextCursor: '5:c1',
    });
    expect(parsed?.comments).toHaveLength(1);
    expect(parsed?.nextCursor).toBe('5:c1');
  });
});

describe('blogsReducer', () => {
  const view = { west: 120, south: 30, east: 120.4, north: 30.4 };
  const query = publicBlogsQueryFor(view);
  const key = publicBlogsQueryKey(query);
  const response = (...ids: string[]) => ({
    blogs: ids.map((id) => summary({ id })),
    total: ids.length,
    nextCursor: null as string | null,
  });
  const ready = () =>
    blogsReducer(blogsReducer(INITIAL_BLOGS_STATE, { type: 'request', key, query }), {
      type: 'loaded',
      key,
      response: response('a', 'b'),
    });

  it('loads, and ignores the answer of an old request', () => {
    const loading = blogsReducer(INITIAL_BLOGS_STATE, { type: 'request', key, query });
    expect(loading.status).toBe('loading');
    expect(blogsReducer(loading, { type: 'loaded', key: 'old', response: response('x') })).toBe(
      loading,
    );
    expect(blogsReducer(loading, { type: 'failed', key: 'old', error: 'offline' })).toBe(loading);
    const done = blogsReducer(loading, { type: 'loaded', key, response: response('a') });
    expect(done).toMatchObject({ status: 'ready', error: null });
    expect(done.result?.blogs.map((b) => b.id)).toEqual(['a']);
  });

  it('keeps the selection only while the blog is still in the result', () => {
    const selected = blogsReducer(ready(), { type: 'select', id: 'b' });
    expect(selected.selectedId).toBe('b');
    const again = blogsReducer(selected, { type: 'request', key: 'k2', query });
    expect(
      blogsReducer(again, { type: 'loaded', key: 'k2', response: response('b', 'c') }).selectedId,
    ).toBe('b');
    expect(
      blogsReducer(again, { type: 'loaded', key: 'k2', response: response('c') }).selectedId,
    ).toBeNull();
  });

  it('reports a failure and clears the result', () => {
    const failed = blogsReducer(ready(), { type: 'request', key: 'k2', query });
    const out = blogsReducer(failed, { type: 'failed', key: 'k2', error: 'timeout' });
    expect(out).toMatchObject({ status: 'error', error: 'timeout', result: null });
  });

  it('offers the search again only after the view left the searched area', () => {
    const state = ready();
    const near = blogsReducer(state, { type: 'viewport', bounds: { ...view, east: 120.41 } });
    expect(near.moved).toBe(false);
    const far = blogsReducer(state, {
      type: 'viewport',
      bounds: { west: 130, south: 40, east: 131, north: 41 },
    });
    expect(far.moved).toBe(true);
    // A new request clears it.
    expect(blogsReducer(far, { type: 'request', key: 'k3', query }).moved).toBe(false);
    // Nothing to compare with before the first request.
    expect(blogsReducer(INITIAL_BLOGS_STATE, { type: 'viewport', bounds: view })).toBe(
      INITIAL_BLOGS_STATE,
    );
  });

  it('zooming in after a truncated result counts as moved', () => {
    const state = ready();
    const truncated = {
      ...state,
      result: { ...(state.result as NonNullable<typeof state.result>), nextCursor: '1:a' },
    };
    const zoomed = { west: 120.1, south: 30.1, east: 120.15, north: 30.15 };
    expect(blogsReducer(truncated, { type: 'viewport', bounds: zoomed }).moved).toBe(true);
    expect(blogsReducer(state, { type: 'viewport', bounds: zoomed }).moved).toBe(false);
  });

  it('resets', () => {
    expect(blogsReducer(ready(), { type: 'reset' })).toBe(INITIAL_BLOGS_STATE);
  });
});

describe('routesOf', () => {
  it('keeps the blogs that have a line to draw', () => {
    const list = [
      summary({ id: 'a', stops: [] }),
      summary({ id: 'b', stops: [stop(0)] }),
      summary({ id: 'c' }),
    ];
    expect(routesOf(list).map((b) => b.id)).toEqual(['c']);
  });
});

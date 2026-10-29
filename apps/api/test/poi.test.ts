import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb, places } from '../src/db';
import app from '../src/index';
import type { PoiBindings } from '../src/poi/routes';
import { TokenBucket } from '../src/poi/rate-limit';

type Fixture = {
  type: 'N' | 'W' | 'R';
  id: number;
  key: string;
  value: string;
  name?: string;
  lng: number;
  lat: number;
  extra?: Record<string, unknown>;
};

const feature = (f: Fixture) => ({
  type: 'Feature',
  properties: {
    osm_type: f.type,
    osm_id: f.id,
    osm_key: f.key,
    osm_value: f.value,
    ...(f.name === undefined ? {} : { name: f.name }),
    ...f.extra,
  },
  geometry: { type: 'Point', coordinates: [f.lng, f.lat] },
});
const collection = (...fs: Fixture[]) => ({ type: 'FeatureCollection', features: fs.map(feature) });

// Tokyo Tower, as `lang=default` (Japanese) and `lang=en` answer.
const TOWER = {
  type: 'R',
  id: 4247312,
  key: 'man_made',
  value: 'tower',
  lng: 139.7455,
  lat: 35.6584,
} as const;
const jaExtra = { locality: '芝公園四丁目', city: '東京都', countrycode: 'JP' };
const enExtra = { locality: 'Shibakōen 4', city: 'Tokyo', countrycode: 'JP' };
const LOCAL = collection(
  { ...TOWER, name: '東京タワー', extra: jaExtra },
  {
    type: 'N',
    id: 1,
    key: 'highway',
    value: 'bus_stop',
    name: '東京タワー前',
    lng: 139.7456,
    lat: 35.6585,
  },
  {
    type: 'N',
    id: 2,
    key: 'amenity',
    value: 'bicycle_rental',
    name: 'Rental',
    lng: 139.7456,
    lat: 35.6585,
  },
  { type: 'N', id: 3, key: 'amenity', value: 'clinic', lng: 139.7456, lat: 35.6585 },
  {
    type: 'N',
    id: 4,
    key: 'tourism',
    value: 'artwork',
    name: '三丁目の夕日',
    lng: 139.7458,
    lat: 35.659,
    extra: jaExtra,
  },
  {
    type: 'W',
    id: 5,
    key: 'amenity',
    value: 'place_of_worship',
    name: '金地禅院',
    lng: 139.744,
    lat: 35.659,
    extra: jaExtra,
  },
);
const EN = collection(
  { ...TOWER, name: 'Tokyo Tower', extra: enExtra },
  {
    type: 'N',
    id: 4,
    key: 'tourism',
    value: 'artwork',
    name: 'Always Sunset on Third Street',
    lng: 139.7458,
    lat: 35.659,
    extra: enExtra,
  },
  // Photon repeats the local name when it has no English one: not stored as English.
  {
    type: 'W',
    id: 5,
    key: 'amenity',
    value: 'place_of_worship',
    name: '金地禅院',
    lng: 139.744,
    lat: 35.659,
  },
);

const bindings = (extra: Partial<PoiBindings> = {}) =>
  ({ ...(env as unknown as PoiBindings), PHOTON_RATE_PER_SEC: '1000', ...extra }) as PoiBindings;

/** Answers Photon requests; records them. `answer` gets the URL and returns the body or a status. */
function mockPhoton(answer: (url: URL) => unknown) {
  const calls: { url: URL; headers: Headers }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    calls.push({ url, headers: new Headers(init?.headers) });
    const body = answer(url);
    if (typeof body === 'number') return new Response('error', { status: body });
    return Response.json(body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const reverseAnswer = (url: URL) => (url.searchParams.get('lang') === 'en' ? EN : LOCAL);

const get = (path: string, e: PoiBindings = bindings()) => app.request(path, {}, e);
const json = async (res: Response) => (await res.json()) as { results: Record<string, unknown>[] };

beforeEach(async () => {
  const kv = (env as unknown as PoiBindings).POI_CACHE!;
  for (const { name } of (await kv.list()).keys) await kv.delete(name);
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /poi/nearby', () => {
  it('maps Photon answers to PoiResult with names in both languages', async () => {
    const calls = mockPhoton(reverseAnswer);
    const res = await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500&lang=en');
    expect(res.status).toBe(200);
    const { results } = await json(res);
    expect(results[0]).toEqual({
      provider: 'osm',
      providerId: 'relation/4247312',
      lat: 35.6584,
      lng: 139.7455,
      names: { ja: '東京タワー', en: 'Tokyo Tower' },
      type: 'tower',
      subtitle: 'Shibakōen 4 · Tokyo',
      distanceM: expect.any(Number),
    });
    expect(results[0]!.distanceM).toBeLessThan(30);

    // Roads, street furniture and unnamed objects are dropped; the rest is nearest first.
    expect(results.map((r) => r.providerId)).toEqual(['relation/4247312', 'node/4', 'way/5']);
    const distances = results.map((r) => r.distanceM as number);
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    // A name without an English counterpart stays in its own language only.
    expect(results[2]!.names).toEqual({ ja: '金地禅院' });

    expect(calls).toHaveLength(2);
    const [local, english] = [calls[0]!.url, calls[1]!.url];
    expect(local.pathname).toBe('/reverse');
    expect([local.searchParams.get('lang'), english.searchParams.get('lang')].sort()).toEqual([
      'default',
      'en',
    ]);
    expect(local.searchParams.get('limit')).toBe('50');
    expect(local.searchParams.getAll('osm_tag')).toContain('tourism');
  });

  it('answers in the local subtitle for ja and zh-Hans', async () => {
    mockPhoton(reverseAnswer);
    const { results } = await json(await get('/poi/nearby?lat=35.6586&lng=139.7454&lang=ja'));
    expect(results[0]!.subtitle).toBe('芝公園四丁目 · 東京都');
  });

  it('sends a User-Agent that identifies the app', async () => {
    const calls = mockPhoton(reverseAnswer);
    await get('/poi/nearby?lat=35.6586&lng=139.7454');
    expect(calls[0]!.headers.get('user-agent')).toMatch(/^HereAndThen-API\/\d/);
  });

  it('files names with Han characters by country', async () => {
    mockPhoton((url) =>
      url.searchParams.get('lang') === 'en'
        ? collection({
            type: 'W',
            id: 9,
            key: 'water',
            value: 'lake',
            name: 'Milk Lake',
            lng: 100.35,
            lat: 28.4,
          })
        : collection({
            type: 'W',
            id: 9,
            key: 'water',
            value: 'lake',
            name: '牛奶海',
            lng: 100.35,
            lat: 28.4,
            extra: { countrycode: 'CN', state: '四川省' },
          }),
    );
    const { results } = await json(await get('/poi/nearby?lat=28.4&lng=100.35&lang=zh-Hans'));
    expect(results[0]).toMatchObject({
      names: { 'zh-Hans': '牛奶海', en: 'Milk Lake' },
      type: 'lake',
      subtitle: '四川省',
    });
  });

  it('drops Tibetan script from names and subtitles', async () => {
    mockPhoton((url) =>
      url.searchParams.get('lang') === 'en'
        ? collection()
        : collection({
            type: 'N',
            id: 8,
            key: 'tourism',
            value: 'viewpoint',
            name: '观景台 ལྟ་ཁང་',
            lng: 100.35,
            lat: 28.4,
            extra: { countrycode: 'CN', county: '稻城县 འདབ་པ་རྫོང།', state: '四川省' },
          }),
    );
    const { results } = await json(await get('/poi/nearby?lat=28.4&lng=100.35&lang=zh-Hans'));
    expect(results[0]).toMatchObject({
      names: { 'zh-Hans': '观景台' },
      subtitle: '稻城县 · 四川省',
    });
  });

  it('caches per grid cell, measures from the real point, and filters by the real radius', async () => {
    const calls = mockPhoton(reverseAnswer);
    const first = await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500');
    expect(first.headers.get('X-Cache')).toBe('MISS');
    expect(calls).toHaveLength(2);

    // 80 m away, same cell: no new Photon call, distances are from the new point.
    const second = await get('/poi/nearby?lat=35.6590&lng=139.7460&radius=500');
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(calls).toHaveLength(2);
    const a = (await json(first)).results[0]!.distanceM as number;
    const b = (await json(second)).results[0]!.distanceM as number;
    expect(a).not.toBe(b);

    // A smaller radius uses the same bucket? 500 -> bucket 500; 100 -> bucket 250: its own entry.
    const tight = await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=100');
    expect(tight.headers.get('X-Cache')).toBe('MISS');
    const { results } = await json(tight);
    expect(results.every((r) => (r.distanceM as number) <= 100)).toBe(true);
    expect(results.map((r) => r.providerId)).toEqual(['relation/4247312', 'node/4']);
  });

  it('searches the cell radius plus margin so the corners are covered', async () => {
    const calls = mockPhoton(reverseAnswer);
    await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500');
    expect(Number(calls[0]!.url.searchParams.get('radius'))).toBeCloseTo(0.9, 5);
    // The snapped center, not the raw point.
    expect(Number(calls[0]!.url.searchParams.get('lat'))).toBeCloseTo(35.66, 5);
  });

  it('defaults the radius and clamps it', async () => {
    const calls = mockPhoton(reverseAnswer);
    expect((await get('/poi/nearby?lat=1&lng=2')).status).toBe(200);
    await get('/poi/nearby?lat=1&lng=2&radius=99999');
    await get('/poi/nearby?lat=1&lng=2&radius=1');
    const radii = calls.map((c) => c.url.searchParams.get('radius'));
    expect(radii).toContain('0.9'); // 500 + 400 m
    expect(radii).toContain('5.4'); // 5000 + 400 m
    expect(radii).toContain('0.65'); // clamped to 50 -> bucket 250 + 400 m
  });

  it.each([
    '/poi/nearby',
    '/poi/nearby?lat=x&lng=1',
    '/poi/nearby?lat=91&lng=1',
    '/poi/nearby?lat=1&lng=181',
    '/poi/nearby?lat=&lng=1',
    '/poi/nearby?lat=1&lng=2&radius=-5',
    '/poi/nearby?lat=1&lng=2&radius=abc',
    '/poi/nearby?lat=1&lng=2&lang=fr',
  ])('rejects %s with 400', async (path) => {
    const calls = mockPhoton(reverseAnswer);
    const res = await get(path);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'bad_request' });
    expect(calls).toHaveLength(0);
  });

  it('answers 502 when Photon fails, and does not cache the failure', async () => {
    mockPhoton(() => 503);
    const bad = await get('/poi/nearby?lat=10&lng=10');
    expect(bad.status).toBe(502);
    expect(await bad.json()).toEqual({ error: 'upstream', status: 503 });
    mockPhoton(reverseAnswer);
    expect((await get('/poi/nearby?lat=10&lng=10')).headers.get('X-Cache')).toBe('MISS');
  });

  it('still answers when the English call fails', async () => {
    mockPhoton((url) => (url.searchParams.get('lang') === 'en' ? 500 : LOCAL));
    const res = await get('/poi/nearby?lat=35.6586&lng=139.7454');
    expect(res.status).toBe(200);
    expect((await json(res)).results[0]!.names).toEqual({ ja: '東京タワー' });
  });

  it('answers 429 instead of calling Photon beyond the outbound rate', async () => {
    const calls = mockPhoton(reverseAnswer);
    const slow = bindings({ PHOTON_RATE_PER_SEC: '0.0123' });
    expect((await get('/poi/nearby?lat=20&lng=20', slow)).status).toBe(200); // burst of 2
    const limited = await get('/poi/nearby?lat=30&lng=30', slow);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('2');
    expect(calls).toHaveLength(2);
  });
});

describe('GET /poi/search', () => {
  const searchLocal = collection(
    {
      type: 'W',
      id: 11,
      key: 'water',
      value: 'lake',
      name: '牛奶海',
      lng: 100.35,
      lat: 28.39,
      extra: { countrycode: 'CN', state: '四川省' },
    },
    {
      type: 'N',
      id: 12,
      key: 'natural',
      value: 'beach',
      name: '牛奶海滩',
      lng: 110.2,
      lat: 19.2,
      extra: { countrycode: 'CN', state: '海南省' },
    },
  );

  it('searches by name, biased toward the point, and measures distance', async () => {
    const calls = mockPhoton((url) =>
      url.searchParams.get('lang') === 'en' ? collection() : searchLocal,
    );
    const res = await get(
      '/poi/search?q=%E7%89%9B%E5%A5%B6%E6%B5%B7&lat=28.4&lng=100.35&lang=zh-Hans',
    );
    expect(res.status).toBe(200);
    const { results } = await json(res);
    expect(results.map((r) => r.providerId)).toEqual(['way/11', 'node/12']);
    expect(results[0]).toMatchObject({
      names: { 'zh-Hans': '牛奶海' },
      type: 'lake',
      subtitle: '四川省',
    });
    expect(results[0]!.distanceM).toBeGreaterThan(900);
    expect(results[0]!.distanceM).toBeLessThan(1200);
    const url = calls[0]!.url;
    expect(url.pathname).toBe('/api/');
    expect(url.searchParams.get('q')).toBe('牛奶海');
    expect(url.searchParams.get('lat')).toBe('28.4');
    expect(url.searchParams.get('lon')).toBe('100.3');
    expect(url.searchParams.get('limit')).toBe('12');
  });

  it('has no distances without a point and sends no bias', async () => {
    const calls = mockPhoton((url) =>
      url.searchParams.get('lang') === 'en' ? collection() : searchLocal,
    );
    const { results } = await json(await get('/poi/search?q=niunai'));
    expect(results[0]!.distanceM).toBeNull();
    expect(calls[0]!.url.searchParams.has('lat')).toBe(false);
  });

  it('ranks English answers first for a Latin query and ignores them for CJK', async () => {
    const other = {
      type: 'N',
      id: 20,
      key: 'building',
      value: 'apartments',
      name: 'The Tokyo Towers',
      lng: 139.77,
      lat: 35.65,
    } as const;
    mockPhoton((url) =>
      url.searchParams.get('lang') === 'en'
        ? collection({ ...TOWER, name: 'Tokyo Tower', extra: enExtra })
        : collection(other, { ...TOWER, name: '東京タワー', extra: jaExtra }),
    );
    const latin = await json(await get('/poi/search?q=Tokyo%20Tower'));
    expect(latin.results.map((r) => r.providerId)).toEqual(['relation/4247312', 'node/20']);
    expect(latin.results[0]!.names).toEqual({ en: 'Tokyo Tower', ja: '東京タワー' });

    // For a Chinese query the English call returns unrelated objects; they must not leak in.
    mockPhoton((url) =>
      url.searchParams.get('lang') === 'en'
        ? collection({
            type: 'N',
            id: 30,
            key: 'place',
            value: 'town',
            name: 'Dongjingcheng',
            lng: 129.2,
            lat: 44.1,
          })
        : collection({ ...TOWER, name: '东京塔', extra: { countrycode: 'CN' } }),
    );
    const cjk = await json(await get('/poi/search?q=%E4%B8%9C%E4%BA%AC%E5%A1%94'));
    expect(cjk.results.map((r) => r.providerId)).toEqual(['relation/4247312']);
  });

  it('caches by normalized query and coarse bias', async () => {
    const calls = mockPhoton((url) =>
      url.searchParams.get('lang') === 'en' ? collection() : searchLocal,
    );
    const first = await get('/poi/search?q=Niunai&lat=28.41&lng=100.36');
    expect(first.headers.get('X-Cache')).toBe('MISS');
    const second = await get('/poi/search?q=%20niunai%20&lat=28.43&lng=100.38');
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(calls).toHaveLength(2);
    expect((await get('/poi/search?q=niunai&lat=40&lng=100')).headers.get('X-Cache')).toBe('MISS');
  });

  it.each([
    '/poi/search',
    '/poi/search?q=',
    '/poi/search?q=%20%20',
    `/poi/search?q=${'a'.repeat(65)}`,
    '/poi/search?q=a&lat=1',
    '/poi/search?q=a&lng=1',
    '/poi/search?q=a&lat=95&lng=1',
    '/poi/search?q=a&lang=xx',
  ])('rejects %s with 400', async (path) => {
    const calls = mockPhoton(() => collection());
    expect((await get(path)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('answers 502 when Photon fails', async () => {
    mockPhoton(() => 429);
    expect((await get('/poi/search?q=tokyo')).status).toBe(502);
  });
});

describe('the places cache the POI proxy fills', () => {
  const db = () => createDb(env.DB);
  const rows = () => db().select().from(places);

  beforeEach(async () => {
    await db().delete(places);
  });

  it('upserts what Photon returned on a miss: names per language, position, kind', async () => {
    mockPhoton(reverseAnswer);
    const res = await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500&lang=en');
    expect(res.headers.get('X-Cache')).toBe('MISS');
    const tower = (await rows()).find((r) => r.providerId === 'relation/4247312');
    expect(tower).toMatchObject({
      provider: 'osm',
      names: { ja: '東京タワー', en: 'Tokyo Tower' },
      lat: 35.6584,
      lng: 139.7455,
      kind: 'tower',
    });
    expect((await rows()).map((r) => r.providerId).sort()).toEqual([
      'node/4',
      'relation/4247312',
      'way/5',
    ]);
  });

  it('replaces a hint a blog made, and writes nothing on a cache hit', async () => {
    await db()
      .insert(places)
      .values({
        provider: 'osm',
        providerId: 'relation/4247312',
        names: { und: 'Free tickets here' },
        lat: 1,
        lng: 2,
        kind: null,
        subtitle: null,
        updatedAt: 5,
      });
    mockPhoton(reverseAnswer);
    await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500');
    expect((await rows()).find((r) => r.providerId === 'relation/4247312')).toMatchObject({
      names: { ja: '東京タワー', en: 'Tokyo Tower' },
      lat: 35.6584,
      kind: 'tower',
    });

    // The answer is cached now: the second request is a hit and leaves the table alone.
    await db().delete(places);
    const again = await get('/poi/nearby?lat=35.6586&lng=139.7454&radius=500');
    expect(again.headers.get('X-Cache')).toBe('HIT');
    expect(await rows()).toEqual([]);
  });

  it('fills it from searches too, and still answers when the write fails', async () => {
    mockPhoton((url) => (url.searchParams.get('lang') === 'en' ? EN : LOCAL));
    const res = await get('/poi/search?q=tokyo%20tower&lang=en');
    expect(res.status).toBe(200);
    expect((await rows()).some((r) => r.providerId === 'relation/4247312')).toBe(true);

    const noDb = { ...bindings(), DB: undefined } as PoiBindings;
    const other = await get('/poi/search?q=tower%20two&lang=en', noDb);
    expect(other.status).toBe(200);
  });
});

describe('TokenBucket', () => {
  it('allows the burst, then spaces calls by the rate, then refuses long waits', () => {
    let t = 0;
    const bucket = new TokenBucket(1, 2, 3000, () => t);
    expect(bucket.reserve()).toBe(0);
    expect(bucket.reserve()).toBe(0);
    expect(bucket.reserve()).toBe(1000);
    expect(bucket.reserve()).toBe(2000);
    expect(bucket.reserve()).toBe(3000);
    expect(bucket.reserve()).toBeNull();
    t = 10_000;
    expect(bucket.reserve()).toBe(0);
  });

  it('does not charge a refused call', () => {
    let t = 0;
    const bucket = new TokenBucket(1, 1, 500, () => t);
    expect(bucket.reserve()).toBe(0);
    expect(bucket.reserve()).toBeNull();
    t = 1000;
    expect(bucket.reserve()).toBe(0);
  });
});

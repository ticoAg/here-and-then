import { env, exports } from 'cloudflare:workers';
import {
  encodePageCursor,
  publicPlacePath,
  timeOfDaySlot,
  type PublicPlaceDto,
  type TimeSlot,
} from '@hereandthen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  blogStops,
  blogs,
  createDb,
  favorites,
  places,
  type NewBlog,
  type NewCloudPhoto,
} from '../src/db';
import { getPlacePage } from '../src/public/places';
import { bearer, createTestUser } from './helpers';
import { addPhoto, addZone, clearPhotosAndZones, TAKEN_AT } from './public-fixtures';

// Tokyo Tower: the position of the fixture photos (`basePhoto`).
const LAT = 35.6586;
const LNG = 139.7454;
const ID = 'node/1';
/** One thousandth of a degree of latitude is about 111 m. */
const MILLI = 0.001;

const DAY_MS = 86_400_000;

async function get(
  path: string,
  headers: HeadersInit = {},
): Promise<{ res: Response; text: string; body: PublicPlaceDto | null }> {
  const res = await exports.default.fetch(new Request(`http://example.com${path}`, { headers }));
  const text = await res.text();
  return { res, text, body: res.ok ? (JSON.parse(text) as PublicPlaceDto) : null };
}

const page = (query = '', id = ID, headers: HeadersInit = {}) =>
  get(`${publicPlacePath('osm', id)}${query ? `?${query}` : ''}`, headers);

async function addPlace(
  providerId = ID,
  patch: Partial<typeof places.$inferInsert> = {},
): Promise<void> {
  await createDb(env.DB)
    .insert(places)
    .values({
      provider: 'osm',
      providerId,
      names: { en: 'Tokyo Tower', 'zh-Hans': '东京塔', ja: '東京タワー' },
      lat: LAT,
      lng: LNG,
      kind: 'tourism',
      subtitle: 'Minato',
      updatedAt: 1,
      ...patch,
    });
}

const summary = {
  startAt: null,
  endAt: null,
  offsetMin: null,
  distanceM: null,
  originName: null,
  destinationName: null,
};

async function addBlog(
  ownerId: string,
  id: string,
  options: {
    blog?: Partial<NewBlog>;
    stops?: { providerId: string; day?: number }[];
  } = {},
): Promise<void> {
  const db = createDb(env.DB);
  await db.insert(blogs).values({
    id,
    ownerId,
    title: `Blog ${id}`,
    tripSummary: summary,
    doc: { type: 'doc', content: [] },
    storageState: 'cloudPublic',
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    publicSize: 'long2048',
    publishedAt: 10,
    updatedAt: 10,
    pubVisible: true,
    pubPublishedAt: 10,
    serverSeq: 0,
    ...options.blog,
  });
  const stops = options.stops ?? [{ providerId: ID }];
  await db.insert(blogStops).values(
    stops.map((s, ord) => ({
      blogId: id,
      ord,
      day: s.day ?? 1,
      provider: 'osm' as const,
      providerId: s.providerId,
      name: `Stop ${ord}`,
      lat: LAT,
      lng: LNG,
    })),
  );
}

/** Photos of the fixture user at the place, at `ids` (all exact, date precision, direction shown). */
async function addPhotos(
  ownerId: string,
  ids: string[],
  patch: (i: number) => Partial<NewCloudPhoto> = () => ({}),
): Promise<void> {
  for (const [i, id] of ids.entries()) await addPhoto(env, ownerId, id, patch(i));
}

const ids = (body: PublicPlaceDto | null) => body?.photos.map((p) => p.id);

beforeEach(async () => {
  await clearPhotosAndZones(env);
  const db = createDb(env.DB);
  await db.delete(blogs);
  await db.delete(places);
  await db.delete(favorites);
});

describe('GET /public/places/:provider/:providerId: the place', () => {
  it('needs no login and answers with the cached place, counts and an empty page', async () => {
    await addPlace();
    const { res, body } = await page();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toMatch(/^public, max-age=\d+/);
    expect(body).toMatchObject({
      place: {
        provider: 'osm',
        providerId: ID,
        name: 'Tokyo Tower',
        kind: 'tourism',
        subtitle: 'Minato',
        lat: LAT,
        lng: LNG,
      },
      filter: { range: 'all', slot: null },
      counts: { photos: 0, photographers: 0, allPhotos: 0 },
      photos: [],
      nextCursor: null,
      headings: { known: 0, unknown: 0, dominant: null },
      routes: [],
      nearby: [],
      favoriteCount: 0,
      viewer: null,
    });
    expect(body?.place.names).toEqual({
      en: 'Tokyo Tower',
      'zh-Hans': '东京塔',
      ja: '東京タワー',
    });
  });

  it('names the place for the Accept-Language of the request', async () => {
    await addPlace();
    const name = async (language: string) =>
      (await page('', ID, { 'Accept-Language': language })).body?.place.name;
    expect(await name('zh-CN,zh;q=0.9')).toBe('东京塔');
    expect(await name('ja')).toBe('東京タワー');
    expect(await name('fr')).toBe('Tokyo Tower');
  });

  it('answers 404 for custom places, malformed references and places it does not know', async () => {
    await addPlace();
    for (const path of [
      '/public/places/custom/abc',
      '/public/places/osm/node%2Fabc',
      '/public/places/osm/foo',
      '/public/places/nominatim/node%2F1',
      `${publicPlacePath('osm', 'node/99')}`,
    ]) {
      const { res } = await get(path);
      expect(res.status, path).toBe(404);
    }
    // A custom place stays unknown even with hints.
    expect((await get('/public/places/custom/abc?lat=1&lng=2')).res.status).toBe(404);
  });

  it('rejects a bad query with 400', async () => {
    await addPlace();
    for (const query of [
      'range=week',
      'slot=noon',
      'limit=0',
      'lat=1',
      'lat=100&lng=0',
      'cursor=garbage',
      `cursor=${encodeURIComponent('12:bad id')}`,
    ]) {
      expect((await page(query)).res.status, query).toBe(400);
    }
  });

  it('renders an uncached place from the hints and lets the cached row win over them', async () => {
    const { userId } = await createTestUser(env);
    await addPhotos(userId, ['p1']);
    const hinted = `lat=${LAT}&lng=${LNG}&name=${encodeURIComponent('Hinted Tower')}`;
    const unknown = await page(hinted);
    expect(unknown.res.status).toBe(200);
    expect(unknown.body?.place).toMatchObject({
      providerId: ID,
      name: 'Hinted Tower',
      names: {},
      kind: null,
      subtitle: null,
      lat: LAT,
      lng: LNG,
    });
    expect(ids(unknown.body)).toEqual(['p1']);
    // A hint without a name leaves the name empty.
    expect((await page(`lat=${LAT}&lng=${LNG}`)).body?.place.name).toBe('');
    // Nothing was stored from the hint.
    expect(await createDb(env.DB).select().from(places).all()).toEqual([]);

    // A cached place ignores a hint that points somewhere else.
    await addPlace();
    const cached = await page('lat=10&lng=10&name=Elsewhere');
    expect(cached.body?.place).toMatchObject({ name: 'Tokyo Tower', lat: LAT, lng: LNG });
    expect(ids(cached.body)).toEqual(['p1']);
  });
});

describe('GET /public/places/:provider/:providerId: on-site photos', () => {
  it('shows exact, original-GPS, timed photos within 150 m and nothing else', async () => {
    await addPlace();
    const { userId } = await createTestUser(env, { name: 'Aki' });
    const { userId: other } = await createTestUser(env, { name: 'Bo' });

    // On site.
    await addPhoto(env, userId, 'near', { lat: LAT + MILLI, lng: LNG });
    await addPhoto(env, other, 'center');
    // Not on site.
    await addPhoto(env, userId, 'far', { lat: LAT + 2 * MILLI });
    await addPhoto(env, userId, 'approx', { publicLocation: 'approx500m' });
    await addPhoto(env, userId, 'corrected', { correctedLat: LAT, correctedLng: LNG });
    await addPhoto(env, userId, 'corrected-away', {
      correctedLat: LAT + 0.01,
      correctedLng: LNG,
    });
    await addPhoto(env, userId, 'no-time', { takenAt: null, takenOffsetMin: null });
    await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
    await addPhoto(env, userId, 'deleted', { deletedAt: 5 });
    await addPhoto(env, userId, 'pending', { replicaState: 'pendingUpload' });
    await addPhoto(env, userId, 'unconfirmed', { publicLocation: null, publicTime: null });

    const { body } = await page();
    expect(new Set(ids(body))).toEqual(new Set(['near', 'center']));
    expect(body?.counts).toEqual({ photos: 2, photographers: 2, allPhotos: 2 });
    expect(body?.photos.find((p) => p.id === 'near')).toMatchObject({
      lat: LAT + MILLI,
      lng: LNG,
      approx: false,
      photographer: { id: userId, name: 'Aki' },
    });
  });

  it("applies the owner's privacy zones as they are now, even to a stale public row", async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhotos(userId, ['ok', 'zoned']);
    // The zone was added after the photo's `pub_*` columns were computed: they still say visible.
    await addZone(env, userId, { lat: LAT, lng: LNG, radiusM: 50 });
    // `ok` is also inside the zone now; give it a different owner to keep it public.
    const { userId: other } = await createTestUser(env);
    await addPhoto(env, other, 'ok-other');
    const { body, text } = await page();
    expect(ids(body)).toEqual(['ok-other']);
    expect(text).not.toContain('"zoned"');

    // A zone that is soft-deleted no longer hides anything.
    await env.DB.exec('UPDATE privacy_zones SET deleted_at = 9');
    expect(new Set(ids((await page()).body))).toEqual(new Set(['ok', 'zoned', 'ok-other']));
  });

  it('does not trust stale pub columns: the stored options decide', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    // The owner switched to the 500 m option, the pub_* row (exact position) is stale.
    await addPhoto(
      env,
      userId,
      'stale-approx',
      { publicLocation: 'approx500m' },
      {
        pub: { pubApprox: false, pubLat: LAT, pubLng: LNG },
      },
    );
    // The photo was withdrawn, the pub_* row still says visible.
    await addPhoto(
      env,
      userId,
      'stale-private',
      { storageState: 'cloudPrivate' },
      {
        pub: { pubVisible: true, pubLat: LAT, pubLng: LNG, pubTakenDate: '2026-10-28' },
      },
    );
    // The user corrected the position; the stale row still holds the original.
    await addPhoto(
      env,
      userId,
      'stale-corrected',
      { correctedLat: LAT, correctedLng: LNG },
      {
        pub: { pubLat: LAT, pubLng: LNG },
      },
    );
    const { body } = await page();
    expect(body?.photos).toEqual([]);
    expect(body?.counts.allPhotos).toBe(0);
  });

  it('sends only public values: no device unless chosen, no minute time for date precision', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'date-only');
    await addPhoto(env, userId, 'minute-device', {
      publicTime: 'minute',
      publicDevice: true,
    });
    const { body, text } = await page();
    const dateOnly = body?.photos.find((p) => p.id === 'date-only');
    const minute = body?.photos.find((p) => p.id === 'minute-device');
    expect(dateOnly).toMatchObject({
      takenAt: null,
      takenOffsetMin: null,
      takenDate: '2026-10-28',
    });
    expect(dateOnly).not.toHaveProperty('device');
    expect(minute).toMatchObject({
      takenAt: Math.floor(TAKEN_AT / 60_000) * 60_000,
      takenOffsetMin: 540,
      device: { make: 'Google', model: 'Pixel 9' },
    });
    // The second the photo was taken, the owner's email, the replica key and the raw columns.
    for (const forbidden of [
      String(TAKEN_AT),
      'blobKey',
      'correctedLat',
      'example.test',
      'ownerId',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    // The device of the date-only photo is not anywhere else in the answer either.
    expect(text.match(/Pixel 9/g)?.length).toBe(1);
  });

  it('leaves the heading out for photos that hide it and counts it as unknown', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'shown', { headingDeg: 270 });
    await addPhoto(env, userId, 'hidden', { headingDeg: 90, publicHeading: false });
    await addPhoto(env, userId, 'none', { headingDeg: null });
    const { body } = await page();
    expect(Object.fromEntries(body?.photos.map((p) => [p.id, p.headingDeg]) ?? [])).toEqual({
      shown: 270,
      hidden: null,
      none: null,
    });
    expect(body?.headings).toMatchObject({ known: 1, unknown: 2, dominant: 'W' });
  });

  it('orders newest first by the public time and pages with a cursor', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    // Five days, plus two photos on the newest day (tie broken by id).
    await addPhotos(userId, ['d1', 'd2', 'd3', 'd4', 'd5'], (i) => ({
      takenAt: TAKEN_AT - (4 - i) * DAY_MS,
    }));
    await addPhoto(env, userId, 'a-same-day-as-d5', { takenAt: TAKEN_AT - 3600_000 });
    const full = await page();
    expect(ids(full.body)).toEqual(['a-same-day-as-d5', 'd5', 'd4', 'd3', 'd2', 'd1']);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const { body } = await page(query);
      expect(body?.photos.length).toBeLessThanOrEqual(2);
      // Counts and the compass describe the whole filtered set, not the page.
      expect(body?.counts.photos).toBe(6);
      seen.push(...(ids(body) ?? []));
      cursor = body?.nextCursor ?? null;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(['a-same-day-as-d5', 'd5', 'd4', 'd3', 'd2', 'd1']);

    // A cursor past the end gives an empty page without a next one.
    const end = await page(`cursor=${encodeURIComponent(encodePageCursor(0, 'zzz'))}`);
    expect(end.body).toMatchObject({ photos: [], nextCursor: null });
  });
});

describe('GET /public/places/:provider/:providerId: slot filter (decision 11)', () => {
  const NIGHT = Date.UTC(2026, 9, 28, 15, 0);
  const DAWN = Date.UTC(2026, 9, 27, 21, 15);
  const SUNSET = Date.UTC(2026, 9, 28, 8, 0);

  it('uses times whose slots are what the tests assume', () => {
    const slot = (at: number): TimeSlot => timeOfDaySlot({ lat: LAT, lng: LNG }, at);
    expect([slot(DAWN), slot(TAKEN_AT), slot(SUNSET), slot(NIGHT)]).toEqual([
      'dawn',
      'day',
      'sunset',
      'night',
    ]);
  });

  it('keeps date-only photos out of slot filters but in "any time"', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'dawn', { publicTime: 'minute', takenAt: DAWN });
    await addPhoto(env, userId, 'day', { publicTime: 'minute', takenAt: TAKEN_AT });
    await addPhoto(env, userId, 'sunset', { publicTime: 'minute', takenAt: SUNSET });
    await addPhoto(env, userId, 'night', { publicTime: 'minute', takenAt: NIGHT });
    // Same instants, but the owner published only the date.
    await addPhoto(env, userId, 'day-date-only', { takenAt: TAKEN_AT });
    await addPhoto(env, userId, 'night-date-only', { takenAt: NIGHT });

    const any = await page();
    expect(any.body?.counts).toEqual({ photos: 6, photographers: 1, allPhotos: 6 });

    for (const slot of ['dawn', 'day', 'sunset', 'night'] as const) {
      const { body } = await page(`slot=${slot}`);
      expect(ids(body), slot).toEqual([slot]);
      expect(body?.filter.slot).toBe(slot);
      // allPhotos is before the filter.
      expect(body?.counts).toEqual({ photos: 1, photographers: 1, allPhotos: 6 });
    }
  });

  it('computes the heading distribution over the filtered photos only', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'sunset-w', {
      publicTime: 'minute',
      takenAt: SUNSET,
      headingDeg: 270,
    });
    await addPhoto(env, userId, 'dawn-e', { publicTime: 'minute', takenAt: DAWN, headingDeg: 90 });
    await addPhoto(env, userId, 'dawn-e2', {
      publicTime: 'minute',
      takenAt: DAWN + 60_000,
      headingDeg: 85,
    });
    const all = (await page()).body?.headings;
    expect(all).toMatchObject({ known: 3, dominant: 'E' });
    expect(all?.buckets).toEqual([0, 0, 2, 0, 0, 0, 1, 0]);
    const sunset = (await page('slot=sunset')).body?.headings;
    expect(sunset).toMatchObject({ known: 1, dominant: 'W' });
    expect(sunset?.buckets).toEqual([0, 0, 0, 0, 0, 0, 1, 0]);
  });
});

describe('getPlacePage: ranges', () => {
  // "Now" is 2026-10-29 in Tokyo, autumn in the northern hemisphere.
  const NOW = Date.UTC(2026, 9, 29, 3, 0);

  it('filters by the last 30 days, the same season in any year, or everything', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    const at = (days: number) => NOW - days * DAY_MS;
    await addPhoto(env, userId, 'recent', { takenAt: at(2) });
    await addPhoto(env, userId, 'edge', { takenAt: at(29) });
    await addPhoto(env, userId, 'autumn-last-year', { takenAt: Date.UTC(2025, 10, 5, 3, 0) });
    await addPhoto(env, userId, 'autumn-2023', { takenAt: Date.UTC(2023, 9, 1, 3, 0) });
    await addPhoto(env, userId, 'spring', { takenAt: Date.UTC(2026, 3, 10, 3, 0) });
    await addPhoto(env, userId, 'future', { takenAt: at(-1) });
    await addPhoto(env, userId, 'summer', { takenAt: Date.UTC(2026, 6, 20, 3, 0) });

    const run = async (range: 'recent30d' | 'season' | 'all') =>
      ids(
        await getPlacePage(createDbFor(), {
          ref: { provider: 'osm', providerId: ID },
          query: { range, slot: null },
          cursor: null,
          language: 'en',
          viewerId: null,
          nowMs: NOW,
        }),
      );
    expect(await run('recent30d')).toEqual(['recent', 'edge']);
    expect(new Set(await run('season'))).toEqual(
      new Set(['recent', 'edge', 'autumn-last-year', 'autumn-2023', 'future']),
    );
    expect(await run('all')).toHaveLength(7);
  });

  it('does not let recent30d or season reveal the minute of a date-only photo', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    // Taken 2026-10-01 14:37:12 local (+0) with date precision: only the day is public.
    await addPhoto(env, userId, 'dated', {
      takenAt: Date.UTC(2026, 9, 1, 14, 37, 12),
      takenOffsetMin: 0,
    });
    const run = async (range: 'recent30d' | 'season', nowMs: number) =>
      ids(
        await getPlacePage(createDbFor(), {
          ref: { provider: 'osm', providerId: ID },
          query: { range, slot: null },
          cursor: null,
          language: 'en',
          viewerId: null,
          nowMs,
        }),
      );
    // Around 14:37:12 and at the ends of 2026-10-31 and of 2026-11-01 the answer is one per day,
    // not one that flips at 14:37:12 + 30 days.
    for (const [day, expected] of [
      [31, ['dated']],
      [32, []],
    ] as const) {
      for (const minute of [0, 9 * 60 + 13, 14 * 60 + 36, 14 * 60 + 38, 24 * 60 - 1]) {
        const nowMs = Date.UTC(2026, 9, day, 0, minute);
        expect(await run('recent30d', nowMs), new Date(nowMs).toISOString()).toEqual(expected);
      }
    }
    // The season is the month of the published day, at any minute of the last day of a season.
    for (const nowMs of [Date.UTC(2026, 10, 30, 0, 0), Date.UTC(2026, 10, 30, 23, 59)]) {
      expect(await run('season', nowMs)).toEqual(['dated']);
    }
    expect(await run('season', Date.UTC(2026, 11, 1, 0, 0))).toEqual([]);
  });

  it('counts seasons by the hemisphere of the place', async () => {
    // Sydney: October is spring there, so an April photo is not in season but a September one is.
    const sydney = { lat: -33.8568, lng: 151.2153 };
    await addPlace('node/2', { ...sydney, names: { en: 'Opera House' } });
    const { userId } = await createTestUser(env);
    const photo = (id: string, takenAt: number) =>
      addPhoto(env, userId, id, { ...sydney, takenAt, takenOffsetMin: 600 });
    await photo('spring-2025', Date.UTC(2025, 8, 20, 1, 0));
    await photo('autumn', Date.UTC(2026, 3, 10, 1, 0));
    const result = await getPlacePage(createDbFor(), {
      ref: { provider: 'osm', providerId: 'node/2' },
      query: { range: 'season', slot: null },
      cursor: null,
      language: 'en',
      viewerId: null,
      nowMs: NOW,
    });
    expect(ids(result)).toEqual(['spring-2025']);
    expect(result?.counts.allPhotos).toBe(2);
  });
});

const createDbFor = () => createDb(env.DB);

describe('GET /public/places/:provider/:providerId: routes passing here', () => {
  it('lists public blogs with a stop here, newest first, with their summary', async () => {
    await addPlace();
    const { userId } = await createTestUser(env, { name: 'Lin' });
    const { userId: kite } = await createTestUser(env, { name: 'Kite' });
    await addBlog(userId, 'old', {
      blog: {
        title: 'West Lake day',
        pubPublishedAt: 100,
        tripSummary: { ...summary, distanceM: 14_200 },
      },
      stops: [{ providerId: 'node/9' }, { providerId: ID }, { providerId: 'node/8', day: 2 }],
    });
    await addBlog(kite, 'new', {
      blog: { title: 'Morning run', pubPublishedAt: 200 },
      // Passes twice: still one route.
      stops: [{ providerId: ID }, { providerId: 'node/8' }, { providerId: ID }],
    });
    await addBlog(userId, 'elsewhere', { stops: [{ providerId: 'node/9' }] });

    const { body } = await page();
    expect(body?.routes).toEqual([
      {
        blogId: 'new',
        title: 'Morning run',
        author: { id: kite, name: 'Kite' },
        distanceM: null,
        stopCount: 3,
        dayCount: 1,
        coverPhotoId: null,
      },
      {
        blogId: 'old',
        title: 'West Lake day',
        author: { id: userId, name: 'Lin' },
        distanceM: 14_200,
        stopCount: 3,
        dayCount: 2,
        coverPhotoId: null,
      },
    ]);
  });

  it('leaves out blogs that are not public, deleted, or whose author zoned the place', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    const { userId: zoned } = await createTestUser(env);
    await addBlog(userId, 'public');
    await addBlog(userId, 'prefilter-off', { blog: { pubVisible: false } });
    // `pub_visible` is stale: the stored state says private / deleted.
    await addBlog(userId, 'stale-private', { blog: { storageState: 'cloudPrivate' } });
    await addBlog(userId, 'stale-deleted', { blog: { deletedAt: 5 } });
    await addBlog(zoned, 'zoned');
    await addZone(env, zoned, { lat: LAT, lng: LNG, radiusM: 100 });
    const { body } = await page();
    expect(body?.routes.map((r) => r.blogId)).toEqual(['public']);
  });

  it('caps the list at ten and sends a cover only while the photo is public', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'cover-ok');
    await addPhoto(env, userId, 'cover-private', { storageState: 'cloudPrivate' });
    await addBlog(userId, 'with-cover', {
      blog: { coverPhotoId: 'cover-ok', pubPublishedAt: 500 },
    });
    await addBlog(userId, 'with-hidden-cover', {
      blog: { coverPhotoId: 'cover-private', pubPublishedAt: 400 },
    });
    for (let i = 0; i < 12; i++) await addBlog(userId, `b${i}`, { blog: { pubPublishedAt: i } });
    const { body } = await page();
    expect(body?.routes).toHaveLength(10);
    expect(body?.routes[0]).toMatchObject({ blogId: 'with-cover', coverPhotoId: 'cover-ok' });
    expect(body?.routes[1]).toMatchObject({ blogId: 'with-hidden-cover', coverPhotoId: null });
  });
});

describe('GET /public/places/:provider/:providerId: nearby places', () => {
  it('lists cached places within 1500 m that have on-site photos, nearest first', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    const spot = (id: string, dLat: number, patch: Partial<typeof places.$inferInsert> = {}) =>
      addPlace(id, { lat: LAT + dLat, names: { en: id }, ...patch });
    await spot('node/11', 0.005); // ~555 m
    await spot('node/12', 0.002); // ~222 m
    await spot('node/13', 0.0035); // no photos
    await spot('node/14', 0.02); // ~2.2 km
    await spot('node/15', -0.004); // only an approximate photo
    // A custom place has no page, so it is never listed even with photos around it.
    await createDb(env.DB)
      .insert(places)
      .values({
        provider: 'custom',
        providerId: 'mine',
        names: { en: 'Custom' },
        lat: LAT + 0.01,
        lng: LNG,
        updatedAt: 1,
      });
    await addPhoto(env, userId, 'c1', { lat: LAT + 0.01 });
    const photoAt = (id: string, dLat: number, patch: Partial<NewCloudPhoto> = {}) =>
      addPhoto(env, userId, id, { lat: LAT + dLat, ...patch });
    await photoAt('n1', 0.005);
    await photoAt('n2', 0.005);
    await photoAt('r1', 0.002);
    await photoAt('f1', 0.02);
    await photoAt('h1', -0.004, { publicLocation: 'approx500m' });

    const { body } = await page();
    expect(body?.nearby.map((n) => [n.providerId, n.photoCount])).toEqual([
      ['node/12', 1],
      ['node/11', 2],
    ]);
    expect(body?.nearby[0]).toMatchObject({
      provider: 'osm',
      name: 'node/12',
      lat: LAT + 0.002,
      lng: LNG,
    });
    expect(body?.nearby[0]?.distanceM).toBeGreaterThan(215);
    expect(body?.nearby[0]?.distanceM).toBeLessThan(230);
  });

  it('reads the nearest places of a dense box, and never lists a bad id', async () => {
    await addPlace();
    const { userId } = await createTestUser(env);
    // 350 places south of the page, ~550 m away (more than the 300 rows that are read), added
    // before the one 33 m north of it that has a photo: the nearest must not be cut off.
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 350)
       INSERT INTO places (provider, provider_id, names, lat, lng, kind, subtitle, updated_at)
       SELECT 'osm', 'node/' || (1000 + i), '{"en":"Crowd"}', ?1 - 0.005 - i * 0.000001, ?2, NULL, NULL, 1 FROM n`,
    )
      .bind(LAT, LNG)
      .run();
    await addPlace('node/5', { lat: LAT + 0.0003, names: { en: 'Close' } });
    await addPhoto(env, userId, 'close', { lat: LAT + 0.0003 });
    // A row with a bad id (nothing writes one now) is not listed even with a photo on it.
    await addPlace('garbage id', { lat: LAT + 0.0004, names: { en: 'Garbage' } });
    await addPlace('node/007', { lat: LAT + 0.0005, names: { en: 'Leading zero' } });
    await addPhoto(env, userId, 'junk1', { lat: LAT + 0.0004 });
    await addPhoto(env, userId, 'junk2', { lat: LAT + 0.0005 });

    const { body } = await page();
    expect(body?.nearby.map((n) => n.providerId)).toEqual(['node/5']);
  });

  it('does not count photos that are corrected, undated or private', async () => {
    await addPlace();
    await addPlace('node/2', { lat: LAT + 0.003 });
    const { userId } = await createTestUser(env);
    const at = { lat: LAT + 0.003 };
    await addPhoto(env, userId, 'x1', { ...at, correctedLat: LAT + 0.003, correctedLng: LNG });
    await addPhoto(env, userId, 'x2', { ...at, takenAt: null, takenOffsetMin: null });
    await addPhoto(env, userId, 'x3', { ...at, storageState: 'cloudPrivate' });
    expect((await page()).body?.nearby).toEqual([]);
    await addPhoto(env, userId, 'x4', at);
    expect((await page()).body?.nearby.map((n) => n.photoCount)).toEqual([1]);
  });
});

describe('GET /public/places/:provider/:providerId: favorites', () => {
  it('counts favorites of the place and says whether the viewer has one', async () => {
    await addPlace();
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const db = createDb(env.DB);
    await db.insert(favorites).values([
      { userId: a.userId, kind: 'place', target: `osm:${ID}`, createdAt: 1 },
      { userId: b.userId, kind: 'place', target: `osm:${ID}`, createdAt: 2 },
      // Other targets and kinds do not count.
      { userId: a.userId, kind: 'place', target: 'osm:node/2', createdAt: 3 },
      { userId: a.userId, kind: 'blog', target: ID, createdAt: 4 },
    ]);
    const c = await createTestUser(env);

    const anonymous = await page();
    expect(anonymous.body).toMatchObject({ favoriteCount: 2, viewer: null });

    const mine = await page('', ID, bearer(a.token));
    expect(mine.body).toMatchObject({ favoriteCount: 2, viewer: { favorited: true } });
    expect(mine.res.headers.get('Cache-Control')).toMatch(/private/);

    const notMine = await page('', ID, bearer(c.token));
    expect(notMine.body).toMatchObject({ favoriteCount: 2, viewer: { favorited: false } });

    // A bad token is an anonymous viewer, never a 401.
    const bad = await page('', ID, bearer('nope'));
    expect(bad.res.status).toBe(200);
    expect(bad.body?.viewer).toBeNull();
  });
});

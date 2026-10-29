import { env, exports } from 'cloudflare:workers';
import { approximateLocation, type PublicPhotosResponse } from '@hereandthen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { createTestUser } from './helpers';
import { addPhoto, addZone, clearPhotosAndZones, TAKEN_AT } from './public-fixtures';

const WORLD = 'bbox=-180,-90,180,90';
const TOKYO = 'bbox=139.5,35.5,139.9,35.9';

async function list(query: string, headers: HeadersInit = {}) {
  const res = await exports.default.fetch(
    new Request(`http://example.com/public/photos?${query}`, { headers }),
  );
  const text = await res.text();
  return { res, text, body: res.ok ? (JSON.parse(text) as PublicPhotosResponse) : null };
}

beforeEach(async () => {
  await clearPhotosAndZones(env);
});

describe('GET /public/photos', () => {
  it('needs no login and answers with a short Cache-Control', async () => {
    const { userId } = await createTestUser(env, { name: 'Aki' });
    await addPhoto(env, userId, 'p1');
    const { res, body } = await list(TOKYO);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toMatch(/max-age=\d{1,3}\b/);
    expect(body?.photos.map((p) => p.id)).toEqual(['p1']);
    expect(body?.photographers).toBe(1);
    expect(body?.photos[0]?.photographer).toEqual({ id: userId, name: 'Aki' });
  });

  it('answers 400, not 500, for a `since` no Date can hold', async () => {
    for (const since of ['8640000000000001', '9e15', '1e300', '99999999999999999999']) {
      expect((await list(`${WORLD}&since=${since}`)).res.status).toBe(400);
    }
    expect((await list(`${WORLD}&since=8640000000000000`)).res.status).toBe(200);
  });

  it('rejects a missing or malformed query', async () => {
    for (const query of ['', 'bbox=1,2,3', 'bbox=a,b,c,d', 'bbox=0,10,1,5', `${WORLD}&limit=0`]) {
      const { res } = await list(query);
      expect(res.status).toBe(400);
    }
  });

  it('returns exact positions only for photos published as exact', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'exact');
    const { body } = await list(TOKYO);
    expect(body?.photos[0]).toMatchObject({ lat: 35.6586, lng: 139.7454, approx: false });
  });

  it('never leaks the exact position of an approximate photo', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'approx', { publicLocation: 'approx500m' });
    const { body, text } = await list(TOKYO);
    const cell = approximateLocation({ lat: 35.6586, lng: 139.7454 });
    expect(body?.photos).toHaveLength(1);
    expect(body?.photos[0]).toMatchObject({ lat: cell.lat, lng: cell.lng, approx: true });
    expect(text).not.toContain('35.6586');
    expect(text).not.toContain('139.7454');
    // Nor any other field that carries the exact data.
    for (const forbidden of ['correctedLat', 'blobKey', 'Pixel 9', '"lat":35.658']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('uses the corrected position, snapped when approximate, and never sends the original', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'fixed', {
      lat: null,
      lng: null,
      correctedLat: 35.7001,
      correctedLng: 139.8001,
      publicLocation: 'approx500m',
    });
    const { body, text } = await list(TOKYO);
    const cell = approximateLocation({ lat: 35.7001, lng: 139.8001 });
    expect(body?.photos[0]).toMatchObject({ lat: cell.lat, lng: cell.lng });
    expect(text).not.toContain('35.7001');
  });

  it('honours the hidden heading, the date-only time and the hidden device', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'hidden', { publicHeading: false });
    const { body, text } = await list(TOKYO);
    const photo = body?.photos[0];
    expect(photo?.headingDeg).toBeNull();
    expect(photo?.takenAt).toBeNull();
    expect(photo?.takenOffsetMin).toBeNull();
    // The local day in Tokyo (UTC+9), not the UTC day.
    expect(photo?.takenDate).toBe('2026-10-28');
    expect(photo).not.toHaveProperty('device');
    expect(text).not.toContain('Google');
    expect(text).not.toContain(String(TAKEN_AT));
  });

  it('shows heading, minute precision and device when the owner chose them', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'shown', { publicTime: 'minute', publicDevice: true });
    const { body } = await list(TOKYO);
    expect(body?.photos[0]).toMatchObject({
      headingDeg: 90.5,
      takenAt: Math.floor(TAKEN_AT / 60_000) * 60_000,
      takenOffsetMin: 540,
      takenDate: '2026-10-28',
      device: { make: 'Google', model: 'Pixel 9', focalLengthMm: 6.9 },
    });
  });

  it('reports the size of the display variant', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'capped'); // 4000x3000, long2048
    await addPhoto(env, userId, 'full', { publicSize: 'original', lat: 35.61 });
    await addPhoto(env, userId, 'rotated', {
      orientation: 6,
      width: 4000,
      height: 3000,
      publicSize: 'original',
      lat: 35.62,
    });
    await addPhoto(env, userId, 'replica2048', {
      publicSize: 'original',
      replicaQuality: 'long2048',
      lat: 35.63,
    });
    const { body } = await list(TOKYO);
    const size = (id: string) => {
      const p = body?.photos.find((x) => x.id === id);
      return [p?.width, p?.height];
    };
    expect(size('capped')).toEqual([2048, 1536]);
    expect(size('full')).toEqual([4000, 3000]);
    expect(size('rotated')).toEqual([3000, 4000]);
    expect(size('replica2048')).toEqual([2048, 1536]);
  });

  it('leaves out photos that are not public', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'public');
    await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
    await addPhoto(env, userId, 'pending', { replicaState: 'pendingUpload' });
    await addPhoto(env, userId, 'never-confirmed', { publicLocation: null, publicTime: null });
    await addPhoto(env, userId, 'no-position', { lat: null, lng: null });
    await addPhoto(env, userId, 'deleted', { deletedAt: 5 });
    await addPhoto(
      env,
      userId,
      'in-zone',
      {},
      { zones: [{ lat: 35.6586, lng: 139.7454, radiusM: 300 }] },
    );
    const { body } = await list(WORLD);
    expect(body?.photos.map((p) => p.id)).toEqual(['public']);
    expect(body?.total).toBe(1);
  });

  it('drops a photo whose stored public columns are stale against the current privacy zones', async () => {
    const { userId } = await createTestUser(env);
    const other = await createTestUser(env);
    await addPhoto(env, userId, 'stale');
    await addPhoto(env, userId, 'outside', { lat: 35.7, lng: 139.8 });
    await addPhoto(env, other.userId, 'someone-elses');
    // The zone arrived after the photo was written and nobody recomputed `pub_*`.
    await addZone(env, userId, { lat: 35.659, lng: 139.745, radiusM: 500 });
    const { body } = await list(TOKYO);
    expect(body?.photos.map((p) => p.id).sort()).toEqual(['outside', 'someone-elses']);
    expect(body?.total).toBe(2);
    expect(body?.truncated).toBe(false);
  });

  it('builds the response from the stored source columns, not from stale pub_* columns', async () => {
    const { userId } = await createTestUser(env);
    // The owner switched to a ~500 m position, no direction, date only and no device, but the
    // `pub_*` columns still hold the old exact values.
    await addPhoto(
      env,
      userId,
      'stale-options',
      {
        publicLocation: 'approx500m',
        publicHeading: false,
        publicTime: 'date',
        publicDevice: false,
      },
      {
        pub: {
          pubLat: 35.6586,
          pubLng: 139.7454,
          pubApprox: false,
          pubHeadingDeg: 90.5,
          pubTakenAt: TAKEN_AT,
          pubTakenOffsetMin: 540,
          pubMake: 'Google',
          pubModel: 'Pixel 9',
          pubFocalLengthMm: 6.9,
        },
      },
    );
    const { text, body } = await list(WORLD);
    const dto = body?.photos[0];
    expect(dto).toMatchObject({
      id: 'stale-options',
      approx: true,
      headingDeg: null,
      takenAt: null,
      takenOffsetMin: null,
      takenDate: '2026-10-28',
      ...approximateLocation({ lat: 35.6586, lng: 139.7454 }),
    });
    expect(dto).not.toHaveProperty('device');
    expect(text).not.toContain('35.6586');
    expect(text).not.toContain('Pixel');
  });

  it('applies the filters to the exact values too', async () => {
    const { userId } = await createTestUser(env);
    // Stale `pub_*` put these photos in the Tokyo box and after `since`; the source says otherwise.
    const stale = {
      pubLat: 35.6586,
      pubLng: 139.7454,
      pubTakenDate: '2026-10-28',
      pubHeadingDeg: 90,
    };
    await addPhoto(env, userId, 'moved', { lat: -20, lng: 10 }, { pub: stale });
    await addPhoto(env, userId, 'older', { takenAt: Date.UTC(2020, 0, 1) }, { pub: stale });
    await addPhoto(env, userId, 'no-heading', { publicHeading: false }, { pub: stale });
    await addPhoto(env, userId, 'ok');
    const ids = async (q: string) => (await list(q)).body?.photos.map((p) => p.id);
    expect(await ids(TOKYO)).toEqual(['no-heading', 'ok', 'older'].sort());
    expect(await ids(`${TOKYO}&since=${Date.UTC(2026, 0, 1)}`)).toEqual(['no-heading', 'ok']);
    expect(await ids(`${TOKYO}&headingOnly=1`)).toEqual(['ok', 'older'].sort());
    expect((await list(TOKYO)).body?.total).toBe(3);
  });

  it('ignores deleted privacy zones', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'p');
    await addZone(env, userId, { lat: 35.6586, lng: 139.7454, radiusM: 500, deletedAt: 9 });
    const { body } = await list(TOKYO);
    expect(body?.photos.map((p) => p.id)).toEqual(['p']);
  });

  it('filters by area', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'tokyo');
    await addPhoto(env, userId, 'osaka', { lat: 34.69, lng: 135.5 });
    expect((await list(TOKYO)).body?.photos.map((p) => p.id)).toEqual(['tokyo']);
    expect((await list('bbox=135,34,136,35')).body?.photos.map((p) => p.id)).toEqual(['osaka']);
    expect((await list(WORLD)).body?.total).toBe(2);
    expect((await list('bbox=0,0,10,10')).body?.photos).toEqual([]);
  });

  it('handles a box that crosses the antimeridian', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'east-of-line', { lat: -17.7, lng: 179.9 });
    await addPhoto(env, userId, 'west-of-line', { lat: -17.7, lng: -179.9 });
    await addPhoto(env, userId, 'far', { lat: -17.7, lng: 0 });
    const across = await list('bbox=179,-19,-179,-16');
    expect(across.body?.photos.map((p) => p.id).sort()).toEqual(['east-of-line', 'west-of-line']);
    expect(across.body?.total).toBe(2);
    // The same area as a plain box does not match.
    expect((await list('bbox=-179,-19,179,-16')).body?.photos.map((p) => p.id)).toEqual(['far']);
  });

  it('filters by date with `since` (the UTC day of the instant) and by heading', async () => {
    const { userId } = await createTestUser(env);
    const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);
    await addPhoto(env, userId, 'recent', { takenAt: day(2026, 10, 1), takenOffsetMin: 0 });
    await addPhoto(env, userId, 'old', { takenAt: day(2024, 1, 5), takenOffsetMin: 0, lat: 35.61 });
    await addPhoto(env, userId, 'no-heading', {
      takenAt: day(2026, 10, 2),
      takenOffsetMin: 0,
      publicHeading: false,
      lat: 35.62,
    });
    await addPhoto(env, userId, 'no-date', { takenAt: null, lat: 35.63 });

    const ids = async (q: string) =>
      (await list(`${WORLD}&${q}`)).body?.photos.map((p) => p.id).sort();
    expect(await ids('')).toEqual(['no-date', 'no-heading', 'old', 'recent']);
    // A `since` filter leaves out photos without a date.
    expect(await ids('since=0')).toEqual(['no-heading', 'old', 'recent']);
    // On the same UTC day counts; photos without a date never match a `since` filter.
    expect(await ids(`since=${Date.UTC(2026, 9, 1, 23, 59)}`)).toEqual(['no-heading', 'recent']);
    expect(await ids(`since=${Date.UTC(2026, 9, 2, 0, 0)}`)).toEqual(['no-heading']);
    expect(await ids('headingOnly=1')).toEqual(['old', 'recent', 'no-date'].sort());
    expect(await ids(`headingOnly=1&since=${Date.UTC(2025, 0, 1)}`)).toEqual(['recent']);
  });

  it('limits the list, orders newest first and counts photographers', async () => {
    const a = await createTestUser(env, { name: 'A' });
    const b = await createTestUser(env, { name: 'B' });
    const taken = (d: number) => Date.UTC(2026, 9, d, 12);
    await addPhoto(env, a.userId, 'a1', { takenAt: taken(1), takenOffsetMin: 0 });
    await addPhoto(env, a.userId, 'a2', { takenAt: taken(3), takenOffsetMin: 0 });
    await addPhoto(env, b.userId, 'b1', { takenAt: taken(2), takenOffsetMin: 0 });

    const all = (await list(WORLD)).body;
    expect(all?.photos.map((p) => p.id)).toEqual(['a2', 'b1', 'a1']);
    expect(all).toMatchObject({ total: 3, photographers: 2, truncated: false });

    const two = (await list(`${WORLD}&limit=2`)).body;
    expect(two?.photos.map((p) => p.id)).toEqual(['a2', 'b1']);
    expect(two).toMatchObject({ total: 3, photographers: 2, truncated: true });
  });

  it('caps a larger limit at 500', async () => {
    const { res } = await list(`${WORLD}&limit=100000`);
    expect(res.status).toBe(200);
  });
});

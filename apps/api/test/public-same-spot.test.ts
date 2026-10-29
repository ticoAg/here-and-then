import { env } from 'cloudflare:workers';
import {
  isSameSpot,
  SAME_SPOT_RADIUS_M,
  type PublicPhotoDto,
  type PublicSameSpotResponse,
} from '@hereandthen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { createTestUser } from './helpers';
import { addPhoto, addZone, TAKEN_AT } from './public-fixtures';
import { clearAll, getJson, metersEast } from './public-photo-fixtures';

const BASE = { lat: 35.6586, lng: 139.7454 };
const DAY = 86_400_000;

const sameSpot = (id: string, query = '') =>
  getJson<PublicSameSpotResponse>(`/public/photos/${id}/same-spot${query}`);
const ids = (photos: PublicPhotoDto[]) => photos.map((p) => p.id);

/** A photo `m` meters east of the base, taken `daysAgo` days before it. */
const near = (m: number, daysAgo = 0, patch: Record<string, unknown> = {}) => ({
  lng: BASE.lng + metersEast(m),
  takenAt: TAKEN_AT - daysAgo * DAY,
  ...patch,
});

beforeEach(async () => {
  await clearAll(env);
});

describe('GET /public/photos/:id/same-spot', () => {
  it('finds photos within 50 m and 20 degrees, newest first, never the base photo', async () => {
    const { userId } = await createTestUser(env, { name: 'Aki' });
    const other = await createTestUser(env, { name: 'Mo' });
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'last-year', near(10, 365, { headingDeg: 100 }));
    await addPhoto(env, other.userId, 'last-week', near(30, 7, { headingDeg: 80 }));
    await addPhoto(env, other.userId, 'ancient', near(49, 1000, { headingDeg: 110 }));

    const { res, body } = await sameSpot('base');
    expect(res.status).toBe(200);
    expect(body.base).toMatchObject({ id: 'base', headingDeg: 90.5 });
    expect(ids(body.photos)).toEqual(['last-week', 'last-year', 'ancient']);
    expect(body.total).toBe(3);
    expect(body.nextCursor).toBeNull();
    expect(body.photos[0]?.photographer).toEqual({ id: other.userId, name: 'Mo' });
    // The server applies the same rule the app shows.
    for (const photo of body.photos) expect(isSameSpot(body.base, photo)).toBe(true);
  });

  it('leaves out photos that are too far, turned too far, or in the wrong box corner', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'too-far', near(SAME_SPOT_RADIUS_M + 20));
    await addPhoto(env, userId, 'turned', near(5, 1, { headingDeg: 90.5 + 25 }));
    await addPhoto(env, userId, 'opposite', near(5, 2, { headingDeg: 270 }));
    await addPhoto(env, userId, 'across-north', near(5, 3, { headingDeg: 90.5 - 15 }));
    expect(ids((await sameSpot('base')).body.photos)).toEqual(['across-north']);
  });

  it('matches headings across north', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base', { headingDeg: 355 });
    await addPhoto(env, userId, 'p10', near(5, 1, { headingDeg: 10 }));
    await addPhoto(env, userId, 'p30', near(5, 2, { headingDeg: 30 }));
    expect(ids((await sameSpot('base')).body.photos)).toEqual(['p10']);
  });

  it('excludes photos whose heading the author hides, whatever is stored', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'hidden-heading', near(5, 1, { publicHeading: false }));
    await addPhoto(env, userId, 'no-heading-at-all', near(5, 2, { headingDeg: null }));
    await addPhoto(env, userId, 'shown', near(5, 3));
    expect(ids((await sameSpot('base')).body.photos)).toEqual(['shown']);
  });

  it('excludes approximate photos, even when their stored position is a match', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'fuzzy', near(5, 1, { publicLocation: 'approx500m' }));
    const { body, text } = await sameSpot('base');
    expect(body.photos).toEqual([]);
    expect(body.total).toBe(0);
    expect(text).not.toContain('fuzzy');
  });

  it('compares public positions: a corrected GPS counts, the original one does not', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    // Original GPS is a match, but the author moved the photo far away.
    await addPhoto(env, userId, 'moved-away', {
      ...near(5, 1),
      correctedLat: 35.7,
      correctedLng: 139.8,
    });
    // Original GPS is far, but the corrected position is right here.
    await addPhoto(env, userId, 'moved-here', {
      lat: 36,
      lng: 140,
      takenAt: TAKEN_AT - 2 * DAY,
      correctedLat: BASE.lat,
      correctedLng: BASE.lng + metersEast(8),
    });
    const { body, text } = await sameSpot('base');
    expect(ids(body.photos)).toEqual(['moved-here']);
    expect(text).not.toContain('35.7"');
    expect(text).not.toContain('"lat":36');
  });

  it('leaves out private, deleted, unconfirmed and zoned photos, also with stale pub_* columns', async () => {
    const { userId } = await createTestUser(env);
    const neighbour = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'private', near(5, 1, { storageState: 'cloudPrivate' }));
    await addPhoto(env, userId, 'stale-private', near(5, 2, { storageState: 'cloudPrivate' }), {
      pub: { pubVisible: true, pubLat: BASE.lat, pubLng: BASE.lng, pubHeadingDeg: 90 },
    });
    await addPhoto(env, userId, 'deleted', near(5, 3, { deletedAt: 4 }), {
      pub: { pubVisible: true },
    });
    // The neighbour's zone was added after their photo was stored.
    await addPhoto(env, neighbour.userId, 'zoned', near(5, 4));
    await addZone(env, neighbour.userId, { ...BASE, radiusM: 300 });
    await addPhoto(env, userId, 'public', near(5, 5));
    expect(ids((await sameSpot('base')).body.photos)).toEqual(['public']);
  });

  it('includes photos without a capture date after the dated ones', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'undated', near(5, 0, { takenAt: null, takenOffsetMin: null }));
    await addPhoto(env, userId, 'dated', near(5, 100));
    expect(ids((await sameSpot('base')).body.photos)).toEqual(['dated', 'undated']);
  });

  it('serves photos published as date only: no time of day is derived on the server', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    await addPhoto(env, userId, 'day-only', near(5, 1));
    await addPhoto(env, userId, 'minute', near(5, 2, { publicTime: 'minute' }));
    const { body } = await sameSpot('base');
    expect(body.photos.map((p) => [p.id, p.takenAt === null])).toEqual([
      ['day-only', true],
      ['minute', false],
    ]);
  });

  describe('paging', () => {
    async function seed() {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'base');
      for (let i = 1; i <= 5; i++) await addPhoto(env, userId, `m${i}`, near(5, i * 30));
      // Two photos on the same day: the id decides.
      await addPhoto(env, userId, 'twin-b', near(6, 10));
      await addPhoto(env, userId, 'twin-a', near(7, 10));
    }

    it('pages with limit and an opaque cursor, without repeats, and reports the total', async () => {
      await seed();
      const first = (await sameSpot('base', '?limit=3')).body;
      expect(ids(first.photos)).toEqual(['twin-a', 'twin-b', 'm1']);
      expect(first.total).toBe(7);
      expect(first.nextCursor).toEqual(expect.any(String));
      const second = (
        await sameSpot('base', `?limit=3&cursor=${encodeURIComponent(first.nextCursor!)}`)
      ).body;
      expect(ids(second.photos)).toEqual(['m2', 'm3', 'm4']);
      const third = (
        await sameSpot('base', `?limit=3&cursor=${encodeURIComponent(second.nextCursor!)}`)
      ).body;
      expect(ids(third.photos)).toEqual(['m5']);
      expect(third.nextCursor).toBeNull();
      expect(third.total).toBe(7);
    });

    it('has no next page when the last page is exactly full', async () => {
      await seed();
      const all = (await sameSpot('base', '?limit=7')).body;
      expect(all.photos).toHaveLength(7);
      expect(all.nextCursor).toBeNull();
    });

    it('answers 400 for a bad limit or cursor', async () => {
      await seed();
      for (const query of [
        '?limit=0',
        '?limit=x',
        '?cursor=',
        '?cursor=garbage',
        '?cursor=1:a/b',
      ]) {
        expect((await sameSpot('base', query)).res.status, query).toBe(400);
      }
    });

    it('caps a huge limit instead of failing', async () => {
      await seed();
      expect((await sameSpot('base', '?limit=100000')).res.status).toBe(200);
    });
  });

  describe('the base photo', () => {
    it('answers 404 with no detail when it is not public', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
      await addPhoto(env, userId, 'in-zone');
      await addZone(env, userId, { ...BASE, radiusM: 100 });
      for (const id of ['private', 'in-zone', 'missing']) {
        const { res, text } = await sameSpot(id);
        expect(res.status, id).toBe(404);
        expect(text).toBe('{"error":"not_found"}');
      }
    });

    it('answers an empty list when the base heading is hidden or the position is approximate', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'blind', { publicHeading: false });
      await addPhoto(env, userId, 'fuzzy', { publicLocation: 'approx500m' });
      await addPhoto(env, userId, 'twin', near(5, 1));
      for (const id of ['blind', 'fuzzy']) {
        const { res, body, text } = await sameSpot(id);
        expect(res.status).toBe(200);
        expect(body.photos).toEqual([]);
        expect(body.total).toBe(0);
        expect(body.base.id).toBe(id);
        expect(text).not.toContain('twin');
      }
    });

    it('does not send the hidden heading of the base photo', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'blind', { publicHeading: false });
      const { body, text } = await sameSpot('blind');
      expect(body.base.headingDeg).toBeNull();
      expect(text).not.toContain('90.5');
    });
  });

  it('is cacheable briefly and needs no login', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'base');
    const { res } = await sameSpot('base');
    expect(res.headers.get('Cache-Control')).toMatch(/public, max-age=\d{1,3}\b/);
  });
});

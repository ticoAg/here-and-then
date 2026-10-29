import { env } from 'cloudflare:workers';
import {
  approximateLocation,
  type FavoritesResponse,
  type PublicPhotoDetailDto,
  type PublicPlaceDto,
} from '@hereandthen/core';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { blogs, createDb, favorites } from '../src/db';

import { bearer, createTestUser } from './helpers';
import {
  addBlog,
  addFollow,
  addPlace,
  clearAll,
  docWithPhotos,
  getJson,
  metersEast,
  metersNorth,
} from './public-photo-fixtures';
import { addPhoto, addZone, TAKEN_AT } from './public-fixtures';

const detail = (id: string, headers: HeadersInit = {}) =>
  getJson<PublicPhotoDetailDto>(`/public/photos/${id}`, headers);

/** Photo fixtures are at the Tokyo Tower: this is a POI `m` meters east of it. */
const BASE = { lat: 35.6586, lng: 139.7454 };
const poiEast = (m: number) => ({ lat: BASE.lat, lng: BASE.lng + metersEast(m) });

beforeEach(async () => {
  await clearAll(env);
});

describe('GET /public/photos/:id', () => {
  it('answers a public photo without a login, with the photographer and no e-mail', async () => {
    const { userId, email } = await createTestUser(env, { name: 'Aki' });
    await addPhoto(env, userId, 'p1');
    const { res, body, text } = await detail('p1');
    expect(res.status).toBe(200);
    expect(body.photo).toMatchObject({
      id: 'p1',
      lat: 35.6586,
      lng: 139.7454,
      approx: false,
      headingDeg: 90.5,
      photographer: { id: userId, name: 'Aki' },
      // The default publish option is the 2048 px display size.
      width: 2048,
      height: 1536,
    });
    expect(body.viewer).toBeNull();
    expect(body.photographerPhotoCount).toBe(1);
    expect(text).not.toContain(email);
    // Never cached by a shared cache: the answer carries the viewer.
    expect(res.headers.get('Cache-Control')).toContain('no-store');
  });

  describe('404 with no detail', () => {
    const NOT_FOUND = '{"error":"not_found"}';

    it('for a photo that does not exist or an odd id', async () => {
      for (const id of ['nope', 'a'.repeat(200)]) {
        const { res, text } = await detail(id);
        expect(res.status).toBe(404);
        expect(text).toBe(NOT_FOUND);
      }
    });

    it('for photos that are not public, deleted, or have no replica yet', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
      await addPhoto(env, userId, 'deleted', { deletedAt: 5 });
      await addPhoto(env, userId, 'pending', { replicaState: 'pendingUpload' });
      await addPhoto(env, userId, 'unconfirmed', { publicLocation: null });
      await addPhoto(env, userId, 'no-blob', { blobKey: null });
      for (const id of ['private', 'deleted', 'pending', 'unconfirmed', 'no-blob']) {
        const { res, text } = await detail(id);
        expect(res.status, id).toBe(404);
        expect(text).toBe(NOT_FOUND);
      }
    });

    it('for a photo inside a privacy zone, also when the pub_* columns are stale', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'in-zone');
      // The zone arrives after the photo was stored: `pub_visible` is still true.
      await addZone(env, userId, { ...BASE, radiusM: 200 });
      const { res, text } = await detail('in-zone');
      expect(res.status).toBe(404);
      expect(text).toBe(NOT_FOUND);
    });

    it('for a photo whose corrected position is inside a zone', async () => {
      const { userId } = await createTestUser(env);
      await addZone(env, userId, { lat: 35.7, lng: 139.8, radiusM: 200 });
      await addPhoto(env, userId, 'moved-home', { correctedLat: 35.7, correctedLng: 139.8 });
      expect((await detail('moved-home')).res.status).toBe(404);
    });

    it('for a withdrawn photo whose pub_* columns were not refreshed yet', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(
        env,
        userId,
        'stale',
        { storageState: 'cloudPrivate' },
        { pub: { pubVisible: true } },
      );
      expect((await detail('stale')).res.status).toBe(404);
    });
  });

  describe('serve-time public fields', () => {
    it('shows the day only for date precision and the minute, truncated, for minute precision', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'day', { publicTime: 'date' });
      await addPhoto(env, userId, 'minute', { publicTime: 'minute' });
      const day = (await detail('day')).body.photo;
      expect(day.takenAt).toBeNull();
      expect(day.takenOffsetMin).toBeNull();
      expect(day.takenDate).toBe('2026-10-28');
      const minute = (await detail('minute')).body.photo;
      expect(minute.takenAt).toBe(Math.floor(TAKEN_AT / 60_000) * 60_000);
      expect(minute.takenOffsetMin).toBe(540);
    });

    it('hides the heading unless the author shows it', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'hidden', { publicHeading: false });
      const { body, text } = await detail('hidden');
      expect(body.photo.headingDeg).toBeNull();
      expect(text).not.toContain('90.5');
    });

    it('sends the device only when the author shows it', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'quiet');
      await addPhoto(env, userId, 'loud', { publicDevice: true });
      const quiet = await detail('quiet');
      expect(quiet.body.photo.device).toBeUndefined();
      for (const secret of ['Pixel 9', 'Google', '6.9']) expect(quiet.text).not.toContain(secret);
      expect((await detail('loud')).body.photo.device).toEqual({
        make: 'Google',
        model: 'Pixel 9',
        focalLengthMm: 6.9,
      });
    });

    it('never leaks the exact position of an approximate photo', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'fuzzy', { publicLocation: 'approx500m' });
      const { body, text } = await detail('fuzzy');
      const cell = approximateLocation(BASE);
      expect(body.photo).toMatchObject({ lat: cell.lat, lng: cell.lng, approx: true });
      expect(text).not.toContain('35.6586');
      expect(text).not.toContain('139.7454');
      expect(body.sameSpot).toEqual({ comparable: false, count: 0 });
    });

    it('serves the corrected position, never the original GPS', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'fixed', { correctedLat: 35.7001, correctedLng: 139.8001 });
      const { body, text } = await detail('fixed');
      expect(body.photo).toMatchObject({ lat: 35.7001, lng: 139.8001 });
      expect(text).not.toContain('35.6586');
      expect(text).not.toContain('139.7454');
    });
  });

  describe('viewer', () => {
    it('is null without a login and for an unknown token', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      expect((await detail('p1')).body.viewer).toBeNull();
      expect((await detail('p1', bearer('not-a-session'))).body.viewer).toBeNull();
    });

    it('tells whether the signed-in viewer follows the photographer', async () => {
      const author = await createTestUser(env);
      const fan = await createTestUser(env);
      const stranger = await createTestUser(env);
      await addPhoto(env, author.userId, 'p1');
      await addFollow(env, fan.userId, author.userId);
      expect((await detail('p1', bearer(fan.token))).body.viewer).toEqual({
        following: true,
        isSelf: false,
      });
      expect((await detail('p1', bearer(stranger.token))).body.viewer).toEqual({
        following: false,
        isSelf: false,
      });
      expect((await detail('p1', bearer(author.token))).body.viewer).toEqual({
        following: false,
        isSelf: true,
      });
    });
  });

  describe('on-site place', () => {
    it('is the nearest cached place within the on-site radius, named for the request language', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addPlace(env, { providerId: 'node/far', ...poiEast(140), names: { en: 'Far' } });
      await addPlace(env, { providerId: 'node/near', ...poiEast(40) });
      await addPlace(env, { providerId: 'node/out', ...poiEast(400), names: { en: 'Out' } });

      const en = (await detail('p1')).body.place;
      expect(en).toMatchObject({ provider: 'osm', providerId: 'node/near', name: 'Broken Bridge' });
      const zh = (await detail('p1', { 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' })).body.place;
      expect(zh?.name).toBe('断桥');
      expect(zh?.names).toEqual({ en: 'Broken Bridge', 'zh-Hans': '断桥' });
      const ja = (await detail('p1', { 'Accept-Language': 'ja' })).body.place;
      expect(ja?.name).toBe('Broken Bridge');
    });

    it('names a place the same way as the place page and the favorites list', async () => {
      const { userId, token } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addPlace(env, {
        providerId: 'node/777',
        ...poiEast(40),
        names: { und: 'Hint', fr: 'Lac', de: 'Westsee', ja: '西湖JA', 'zh-Hans': '西湖' },
      });
      await createDb(env.DB)
        .insert(favorites)
        .values({ userId, kind: 'place', target: 'osm:node/777', createdAt: 1 });
      // Accept-Language matches first (in the order asked), then en, zh-Hans, ja, then the
      // first tag: the same answer from the three endpoints.
      const expected: [string, string][] = [
        ['de', 'Westsee'],
        ['it, fr;q=0.5, de;q=0.9', 'Westsee'],
        ['zh-TW', '西湖'],
        ['ja-JP,en', '西湖JA'],
        ['it', '西湖'],
        ['', '西湖'],
      ];
      for (const [header, name] of expected) {
        const headers: Record<string, string> = header ? { 'Accept-Language': header } : {};
        expect((await detail('p1', headers)).body.place?.name, `photo ${header}`).toBe(name);
        const page = await getJson<PublicPlaceDto>('/public/places/osm/node%2F777', headers);
        expect(page.body.place.name, `place ${header}`).toBe(name);
        const list = await getJson<FavoritesResponse>('/social/favorites', {
          ...headers,
          ...bearer(token),
        });
        expect(list.body.places[0]?.name, `favorites ${header}`).toBe(name);
      }
    });

    it('is null when no cached place is that close, or only custom and unnamed ones are', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addPlace(env, { providerId: 'node/out', ...poiEast(160) });
      await addPlace(env, { providerId: 'mine', provider: 'custom', ...poiEast(10) });
      await addPlace(env, { providerId: 'node/blank', ...poiEast(10), names: {} });
      expect((await detail('p1')).body.place).toBeNull();
    });

    it('is null for an approximate position, a corrected position, or an unknown capture time', async () => {
      const { userId } = await createTestUser(env);
      await addPlace(env, { providerId: 'node/near', ...poiEast(20) });
      await addPhoto(env, userId, 'approx', { publicLocation: 'approx500m' });
      await addPhoto(env, userId, 'corrected', {
        correctedLat: BASE.lat,
        correctedLng: BASE.lng + metersEast(5),
      });
      await addPhoto(env, userId, 'no-time', { takenAt: null, takenOffsetMin: null });
      await addPhoto(env, userId, 'ok');
      for (const id of ['approx', 'corrected', 'no-time']) {
        expect((await detail(id)).body.place, id).toBeNull();
      }
      expect((await detail('ok')).body.place?.providerId).toBe('node/near');
    });

    it('uses the position of the original GPS, not a place that is only near the pub_* box', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      // Within the lat/lng box of the radius but farther than it along the diagonal.
      await addPlace(env, {
        providerId: 'node/diagonal',
        lat: BASE.lat + metersNorth(120),
        lng: BASE.lng + metersEast(120),
      });
      expect((await detail('p1')).body.place).toBeNull();
    });
  });

  describe('same-spot', () => {
    it('is comparable with an exact position and a shown heading, and counts the matches', async () => {
      const { userId } = await createTestUser(env);
      const other = await createTestUser(env);
      await addPhoto(env, userId, 'base');
      await addPhoto(env, other.userId, 'twin', {
        lng: BASE.lng + metersEast(10),
        headingDeg: 100,
        takenAt: TAKEN_AT - 86_400_000 * 400,
      });
      await addPhoto(env, other.userId, 'far', { lng: BASE.lng + metersEast(80) });
      expect((await detail('base')).body.sameSpot).toEqual({ comparable: true, count: 1 });
    });

    it('is not comparable when the heading is hidden, and says so with a count of 0', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'blind', { publicHeading: false });
      await addPhoto(env, userId, 'twin', { lng: BASE.lng + metersEast(5) });
      expect((await detail('blind')).body.sameSpot).toEqual({ comparable: false, count: 0 });
    });
  });

  describe('blogs that show the photo', () => {
    it('lists the public blogs of the photographer that cite it, newest first', async () => {
      const { userId } = await createTestUser(env);
      const other = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addPhoto(env, userId, 'p2');
      await addBlog(env, userId, 'old', { photoIds: ['p1'], publishedAt: 100 });
      await addBlog(env, userId, 'new', { photoIds: ['p2', 'p1'], publishedAt: 300 });
      await addBlog(env, userId, 'other-photo', { photoIds: ['p2'], publishedAt: 200 });
      await addBlog(env, userId, 'private', {
        photoIds: ['p1'],
        storageState: 'cloudPrivate',
        publishedAt: 400,
      });
      await addBlog(env, userId, 'deleted', {
        photoIds: ['p1'],
        deletedAt: 9,
        publishedAt: 500,
        pubVisible: true,
      });
      // A blog of someone else cannot show this photo.
      await addBlog(env, other.userId, 'thief', { photoIds: ['p1'], publishedAt: 600 });
      const { blogs } = (await detail('p1')).body;
      expect(blogs).toEqual([
        { id: 'new', title: 'Blog new' },
        { id: 'old', title: 'Blog old' },
      ]);
    });

    it('does not count a blog that only mentions the id in its text', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addBlog(env, userId, 'text-only', { photoIds: [] });
      await createDb(env.DB)
        .update(blogs)
        .set({ doc: docWithPhotos([], 'See photo p1 for the view.') })
        .where(eq(blogs.id, 'text-only'));
      expect((await detail('p1')).body.blogs).toEqual([]);
    });
  });
});

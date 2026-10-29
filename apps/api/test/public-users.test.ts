import { env } from 'cloudflare:workers';
import {
  approximateLocation,
  PAGE_DEFAULT_LIMIT,
  type PublicPhotoDto,
  type PublicUserDto,
} from '@hereandthen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { comments, createDb, favorites } from '../src/db';
import { bearer, createTestUser } from './helpers';
import { addPhoto, addZone, TAKEN_AT } from './public-fixtures';
import {
  addBlog,
  addFollow,
  addPlace,
  clearAll,
  getJson,
  metersEast,
} from './public-photo-fixtures';

const BASE = { lat: 35.6586, lng: 139.7454 };
const DAY = 86_400_000;

const profile = (id: string, query = '', headers: HeadersInit = {}) =>
  getJson<PublicUserDto>(`/public/users/${id}${query}`, headers);
const ids = (photos: PublicPhotoDto[]) => photos.map((p) => p.id);
const daysAgo = (n: number) => ({ takenAt: TAKEN_AT - n * DAY });

beforeEach(async () => {
  await clearAll(env);
});

describe('GET /public/users/:id', () => {
  it('answers the name, counts, photos and blogs without a login, and never the e-mail', async () => {
    const { userId, email } = await createTestUser(env, { name: 'Lin' });
    const fan = await createTestUser(env);
    await addPhoto(env, userId, 'p1');
    await addBlog(env, userId, 'b1', { photoIds: ['p1'] });
    await addFollow(env, fan.userId, userId);

    const { res, body, text } = await profile(userId);
    expect(res.status).toBe(200);
    expect(body.user).toEqual({ id: userId, name: 'Lin' });
    expect(body.counts).toEqual({ photos: 1, blogs: 1, followers: 1 });
    expect(ids(body.photos)).toEqual(['p1']);
    expect(body.nextCursor).toBeNull();
    expect(body.blogs.map((b) => b.id)).toEqual(['b1']);
    expect(body.viewer).toBeNull();
    for (const secret of [email, 'email', fan.email, 'blobKey', 'Pixel 9']) {
      expect(text).not.toContain(secret);
    }
    expect(res.headers.get('Cache-Control')).toContain('no-store');
  });

  describe('unknown and empty users', () => {
    it('answers 404 for an id that belongs to nobody', async () => {
      for (const id of ['nobody', 'x'.repeat(200)]) {
        const { res, text } = await profile(id);
        expect(res.status).toBe(404);
        expect(text).toBe('{"error":"not_found"}');
      }
    });

    it('answers a valid empty profile for a user without anything public', async () => {
      const { userId } = await createTestUser(env, { name: 'Quiet' });
      await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
      await addBlog(env, userId, 'draft', { storageState: 'cloudPrivate' });
      const { res, body } = await profile(userId);
      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        user: { id: userId, name: 'Quiet' },
        counts: { photos: 0, blogs: 0, followers: 0 },
        photos: [],
        blogs: [],
        nextCursor: null,
      });
    });
  });

  describe('photos', () => {
    it('lists only the photos that are public now, newest first, by their public values', async () => {
      const { userId } = await createTestUser(env);
      const neighbour = await createTestUser(env);
      await addPhoto(env, userId, 'old', daysAgo(30));
      await addPhoto(env, userId, 'new', daysAgo(1));
      await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate', ...daysAgo(2) });
      await addPhoto(
        env,
        userId,
        'deleted',
        { deletedAt: 5, ...daysAgo(3) },
        { pub: { pubVisible: true } },
      );
      await addPhoto(env, userId, 'zoned', { lat: 35.7, lng: 139.8, ...daysAgo(4) });
      await addZone(env, userId, { lat: 35.7, lng: 139.8, radiusM: 100 });
      await addPhoto(env, neighbour.userId, 'someone-else', daysAgo(0));

      const { body } = await profile(userId);
      expect(ids(body.photos)).toEqual(['new', 'old']);
      // The stale `zoned` row is dropped by the serve-time check and not counted either.
      expect(body.counts.photos).toBe(2);
    });

    it('applies the author options: approximate location, hidden heading and device, day only', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'fuzzy', { publicLocation: 'approx500m', publicHeading: false });
      const { body, text } = await profile(userId);
      const cell = approximateLocation(BASE);
      expect(body.photos[0]).toMatchObject({
        lat: cell.lat,
        lng: cell.lng,
        approx: true,
        headingDeg: null,
        takenAt: null,
        takenDate: '2026-10-28',
      });
      expect(body.photos[0]?.device).toBeUndefined();
      for (const leak of ['35.6586', '139.7454', '90.5', 'Pixel', 'Google']) {
        expect(text).not.toContain(leak);
      }
    });

    it('marks the on-site photos for the 实地 pill', async () => {
      const { userId } = await createTestUser(env);
      await addPlace(env, { providerId: 'node/1', ...BASE });
      await addPhoto(env, userId, 'here');
      await addPhoto(env, userId, 'fuzzy', { publicLocation: 'approx500m', ...daysAgo(1) });
      await addPhoto(env, userId, 'elsewhere', { lat: 35.7, lng: 139.8, ...daysAgo(2) });
      await addPhoto(env, userId, 'fixed', {
        correctedLat: BASE.lat,
        correctedLng: BASE.lng + metersEast(5),
        ...daysAgo(3),
      });
      const { body } = await profile(userId);
      expect(ids(body.photos)).toEqual(['here', 'fuzzy', 'elsewhere', 'fixed']);
      expect(body.onSitePhotoIds).toEqual(['here']);
    });

    describe('paging', () => {
      async function seed() {
        const { userId } = await createTestUser(env);
        for (let i = 1; i <= 5; i++) await addPhoto(env, userId, `p${i}`, daysAgo(i));
        await addPhoto(env, userId, 'same-day-b', daysAgo(3));
        await addPhoto(env, userId, 'same-day-a', daysAgo(3));
        await addPhoto(env, userId, 'undated-1', { takenAt: null, takenOffsetMin: null });
        await addPhoto(env, userId, 'undated-2', { takenAt: null, takenOffsetMin: null });
        return userId;
      }

      it('walks every photo once with the cursor, undated ones last', async () => {
        const userId = await seed();
        const seen: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
          const q: string = `?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
          const { body } = await profile(userId, q);
          seen.push(...ids(body.photos));
          expect(body.counts.photos).toBe(9);
          cursor = body.nextCursor;
          pages += 1;
        } while (cursor && pages < 10);
        expect(pages).toBe(3);
        expect(seen).toEqual([
          'p1',
          'p2',
          'p3',
          'same-day-a',
          'same-day-b',
          'p4',
          'p5',
          'undated-1',
          'undated-2',
        ]);
      });

      it('has no cursor when the last page is exactly full', async () => {
        const userId = await seed();
        const { body } = await profile(userId, '?limit=9');
        expect(body.photos).toHaveLength(9);
        expect(body.nextCursor).toBeNull();
      });

      it('answers the blogs on the first page only', async () => {
        const userId = await seed();
        await addBlog(env, userId, 'b1');
        const first = (await profile(userId, '?limit=2')).body;
        expect(first.blogs.map((b) => b.id)).toEqual(['b1']);
        const next = (
          await profile(userId, `?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
        ).body;
        expect(next.blogs).toEqual([]);
        expect(next.counts.blogs).toBe(1);
      });

      it('answers 400 for a bad limit or cursor', async () => {
        const userId = await seed();
        for (const q of ['?limit=0', '?limit=abc', '?cursor=', '?cursor=nonsense']) {
          expect((await profile(userId, q)).res.status, q).toBe(400);
        }
      });
    });
  });

  describe('viewer', () => {
    it('tells the signed-in viewer whether they follow, or that it is themselves', async () => {
      const author = await createTestUser(env);
      const fan = await createTestUser(env);
      const stranger = await createTestUser(env);
      await addFollow(env, fan.userId, author.userId);
      expect((await profile(author.userId, '', bearer(fan.token))).body.viewer).toEqual({
        following: true,
        isSelf: false,
      });
      expect((await profile(author.userId, '', bearer(stranger.token))).body.viewer).toEqual({
        following: false,
        isSelf: false,
      });
      expect((await profile(author.userId, '', bearer(author.token))).body.viewer).toEqual({
        following: false,
        isSelf: true,
      });
      expect((await profile(author.userId, '', bearer('bogus'))).body.viewer).toBeNull();
    });

    it('counts followers', async () => {
      const author = await createTestUser(env);
      const a = await createTestUser(env);
      const b = await createTestUser(env);
      await addFollow(env, a.userId, author.userId);
      await addFollow(env, b.userId, author.userId);
      await addFollow(env, author.userId, a.userId);
      expect((await profile(author.userId)).body.counts.followers).toBe(2);
    });
  });

  describe('blogs', () => {
    it('lists the public blogs newest first with their route, photos and counts', async () => {
      const { userId } = await createTestUser(env, { name: 'Lin' });
      const fan = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addPhoto(env, userId, 'p2', { storageState: 'cloudPrivate' });
      await addBlog(env, userId, 'old', { photoIds: ['p1'], publishedAt: 100, coverPhotoId: 'p1' });
      await addBlog(env, userId, 'new', {
        photoIds: ['p2', 'p1'],
        publishedAt: 200,
        // The cover was withdrawn: the first photo that is still public stands in.
        coverPhotoId: 'p2',
      });
      const db = createDb(env.DB);
      await db
        .insert(favorites)
        .values({ userId: fan.userId, kind: 'blog', target: 'new', createdAt: 1 });
      await db.insert(comments).values([
        { id: 'c1', blogId: 'new', authorId: fan.userId, body: 'Nice', createdAt: 1 },
        { id: 'c2', blogId: 'new', authorId: fan.userId, body: 'Gone', createdAt: 2, deletedAt: 3 },
      ]);

      const { body } = await profile(userId);
      expect(body.blogs.map((b) => b.id)).toEqual(['new', 'old']);
      expect(body.counts.blogs).toBe(2);
      const latest = body.blogs[0]!;
      expect(latest).toMatchObject({
        title: 'Blog new',
        author: { id: userId, name: 'Lin' },
        coverPhotoId: 'p1',
        publishedAt: 200,
        startDate: '2026-10-03',
        endDate: '2026-10-05',
        dayCount: 1,
        distanceM: 12_500,
        originName: 'Hangzhou',
        destinationName: 'West Lake',
        photoCount: 1,
        excerpt: 'A walk around the lake.',
        favoriteCount: 1,
        commentCount: 1,
      });
      expect(latest.stops).toEqual([
        expect.objectContaining({
          ord: 0,
          day: 1,
          provider: 'osm',
          name: 'Broken Bridge',
          hasPlacePage: true,
        }),
      ]);
    });

    it('leaves out private, deleted and unconfirmed blogs, and blogs whose document is invalid', async () => {
      const { userId } = await createTestUser(env);
      await addBlog(env, userId, 'ok');
      await addBlog(env, userId, 'private', { storageState: 'cloudPrivate' });
      await addBlog(env, userId, 'deleted', { deletedAt: 9, pubVisible: true });
      await addBlog(env, userId, 'unconfirmed', { publicLocation: null });
      await addBlog(env, userId, 'broken', { doc: { type: 'doc', content: [{ type: 'nope' }] } });
      const { body } = await profile(userId);
      expect(body.blogs.map((b) => b.id)).toEqual(['ok']);
      expect(body.counts.blogs).toBe(1);
    });

    it('drops stops inside the privacy zones and withdrawn photos from the summary', async () => {
      const { userId } = await createTestUser(env);
      await addPhoto(env, userId, 'p1');
      await addBlog(env, userId, 'b1', { photoIds: ['p1', 'gone'] });
      // The stop of the fixture document is at 30.25, 120.15.
      await addZone(env, userId, { lat: 30.25, lng: 120.15, radiusM: 300 });
      const { body } = await profile(userId);
      expect(body.blogs[0]?.stops).toEqual([]);
      expect(body.blogs[0]?.photoCount).toBe(1);
    });

    it('does not show photos of someone else in the blog of an author', async () => {
      const { userId } = await createTestUser(env);
      const other = await createTestUser(env);
      await addPhoto(env, other.userId, 'theirs');
      await addBlog(env, userId, 'b1', { photoIds: ['theirs'], coverPhotoId: 'theirs' });
      const { body } = await profile(userId);
      expect(body.blogs[0]).toMatchObject({ photoCount: 0, coverPhotoId: null });
    });

    it('sends at most one page of blogs and the true count', async () => {
      const { userId } = await createTestUser(env);
      for (let i = 0; i < PAGE_DEFAULT_LIMIT + 3; i++) {
        await addBlog(env, userId, `b${String(i).padStart(2, '0')}`, { publishedAt: 1000 + i });
      }
      const { body } = await profile(userId);
      expect(body.blogs).toHaveLength(PAGE_DEFAULT_LIMIT);
      expect(body.counts.blogs).toBe(PAGE_DEFAULT_LIMIT + 3);
      expect(body.blogs[0]?.id).toBe(`b${String(PAGE_DEFAULT_LIMIT + 2).padStart(2, '0')}`);
    });
  });
});

import { env, exports } from 'cloudflare:workers';
import {
  approximateLocation,
  BLOGS_PAGE_MAX_LIMIT,
  PUBLIC_BLOG_PHOTOS_MAX,
  type PublicBlogDto,
  type PublicBlogsResponse,
} from '@hereandthen/core';
import {
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  poiCard,
  routeMap,
} from '@hereandthen/blog-schema';
import { beforeEach, describe, expect, it } from 'vitest';

import { comments, createDb, favorites, follows, user } from '../src/db';
import { eq } from 'drizzle-orm';
import { bearer, createTestUser } from './helpers';
import { addBlog, clearBlogs, oneDay, PUBLISHED_AT } from './public-blogs-fixtures';
import { addPhoto, addZone, clearPhotosAndZones } from './public-fixtures';

const WORLD = 'bbox=-180,-90,180,90';
const HANGZHOU = 'bbox=120,30,120.4,30.4';

async function get(path: string, headers: HeadersInit = {}) {
  const res = await exports.default.fetch(new Request(`http://example.com${path}`, { headers }));
  const text = await res.text();
  return { res, text, json: <T>() => JSON.parse(text) as T };
}

const poi = (name: string, lat: number, lng: number, id = 1) =>
  poiCard({ name, lat, lng, provider: 'osm', providerId: `node/${id}`, kind: 'tourism' });

beforeEach(async () => {
  await clearBlogs(env);
  await clearPhotosAndZones(env);
});

describe('GET /public/blogs', () => {
  it('lists public blogs in the viewport, newest first, with their stops', async () => {
    const lin = await createTestUser(env, { name: 'Lin' });
    await addBlog(env, lin.userId, 'old', oneDay(poi('Broken Bridge', 30.25, 120.15)), {
      publishedAt: PUBLISHED_AT - 1000,
    });
    await addBlog(
      env,
      lin.userId,
      'new',
      oneDay(poi('Broken Bridge', 30.25, 120.15, 1), poi('Su Causeway', 30.23, 120.13, 2)),
      { publishedAt: PUBLISHED_AT },
    );
    await addBlog(env, lin.userId, 'far', oneDay(poi('Tokyo Tower', 35.65, 139.74, 3)));

    const { res, json } = await get(`/public/blogs?${HANGZHOU}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toMatch(/max-age=\d{1,3}\b/);
    const body = json<PublicBlogsResponse>();
    expect(body.blogs.map((b) => b.id)).toEqual(['new', 'old']);
    expect(body.total).toBe(2);
    expect(body.nextCursor).toBeNull();
    const first = body.blogs[0]!;
    expect(first.author).toEqual({ id: lin.userId, name: 'Lin' });
    expect(first.stops.map((s) => [s.ord, s.name, s.hasPlacePage])).toEqual([
      [0, 'Broken Bridge', true],
      [1, 'Su Causeway', true],
    ]);
    expect(first.dayCount).toBe(1);
    expect(first.startDate).toBe('2026-10-05');
    expect(first.endDate).toBe('2026-10-06');
  });

  it('needs no login and ignores a bad token instead of answering 401', async () => {
    const lin = await createTestUser(env);
    await addBlog(env, lin.userId, 'b1', oneDay(poi('A', 30.25, 120.15)));
    expect((await get(`/public/blogs?${WORLD}`)).res.status).toBe(200);
    expect((await get(`/public/blogs?${WORLD}`, bearer('nope'))).res.status).toBe(200);
  });

  it('finds routes across the antimeridian in both halves of the viewport', async () => {
    const u = await createTestUser(env);
    await addBlog(env, u.userId, 'east', oneDay(poi('East', 0, 179.5)));
    await addBlog(env, u.userId, 'west', oneDay(poi('West', 0, -179.5, 2)));
    await addBlog(env, u.userId, 'mid', oneDay(poi('Mid', 0, 0, 3)));
    const { json } = await get('/public/blogs?bbox=175,-5,-175,5');
    expect(
      json<PublicBlogsResponse>()
        .blogs.map((b) => b.id)
        .sort(),
    ).toEqual(['east', 'west']);
  });

  it('lists a route that passes through the viewport without a stop inside it', async () => {
    const u = await createTestUser(env);
    await addBlog(
      env,
      u.userId,
      'through',
      oneDay(poi('West end', 30.2, 119.0, 1), poi('East end', 30.2, 121.0, 2)),
    );
    const { json } = await get(`/public/blogs?${HANGZHOU}`);
    expect(json<PublicBlogsResponse>().blogs.map((b) => b.id)).toEqual(['through']);
  });

  it('lists one author’s blogs, including those without a public stop', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    await addBlog(env, a.userId, 'a1', oneDay(poi('A', 30.25, 120.15)));
    await addBlog(env, a.userId, 'a2', oneDay(paragraph('No stops here.')));
    await addBlog(env, b.userId, 'b1', oneDay(poi('B', 30.25, 120.15, 2)));
    const { json } = await get(`/public/blogs?authorId=${a.userId}`);
    expect(
      json<PublicBlogsResponse>()
        .blogs.map((x) => x.id)
        .sort(),
    ).toEqual(['a1', 'a2']);
  });

  it('pages with a cursor, newest first, without repeating or skipping', async () => {
    const u = await createTestUser(env);
    for (let i = 0; i < 5; i++) {
      await addBlog(env, u.userId, `b${i}`, oneDay(poi('A', 30.25, 120.15, i + 1)), {
        // Two blogs share a timestamp: the id breaks the tie.
        publishedAt: PUBLISHED_AT - Math.floor(i / 2) * 1000,
      });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const suffix: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const { json } = await get(`/public/blogs?${WORLD}&limit=2${suffix}`);
      const body = json<PublicBlogsResponse>();
      expect(body.total).toBe(5);
      seen.push(...body.blogs.map((b) => b.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(['b1', 'b0', 'b3', 'b2', 'b4']);
  });

  it('rejects a missing or malformed query with 400', async () => {
    for (const query of [
      '',
      'limit=5',
      'bbox=1,2,3',
      'bbox=0,10,1,5',
      `${WORLD}&limit=0`,
      `${WORLD}&cursor=garbage`,
      `${WORLD}&cursor=`,
      'authorId=a%20b',
    ]) {
      expect((await get(`/public/blogs?${query}`)).res.status).toBe(400);
    }
  });

  it('never lists a blog that is not public, whatever its prefilter columns say', async () => {
    const u = await createTestUser(env);
    const stop = oneDay(poi('A', 30.25, 120.15));
    await addBlog(env, u.userId, 'public', stop);
    await addBlog(
      env,
      u.userId,
      'private',
      stop,
      { storageState: 'cloudPrivate' },
      { pubVisible: true },
    );
    await addBlog(
      env,
      u.userId,
      'local',
      stop,
      { storageState: 'localOnly' },
      { pubVisible: true },
    );
    await addBlog(env, u.userId, 'deleted', stop, { deletedAt: 5 }, { pubVisible: true });
    await addBlog(env, u.userId, 'no-options', stop, { publicLocation: null, publicTime: null });
    await addBlog(env, u.userId, 'hidden', stop, {}, { pubVisible: false });
    const { json, text } = await get(`/public/blogs?${WORLD}`);
    expect(json<PublicBlogsResponse>().blogs.map((b) => b.id)).toEqual(['public']);
    for (const id of ['private', 'local', 'deleted', 'no-options', 'hidden']) {
      expect(text).not.toContain(`"${id}"`);
    }
  });

  it('checks the viewport against the real route, not a stale stored box', async () => {
    const u = await createTestUser(env);
    await addBlog(
      env,
      u.userId,
      'stale',
      oneDay(poi('Tokyo Tower', 35.65, 139.74)),
      {},
      { pubMinLat: 30.2, pubMaxLat: 30.3, pubMinLng: 120.1, pubMaxLng: 120.2 },
    );
    const { json } = await get(`/public/blogs?${HANGZHOU}`);
    const body = json<PublicBlogsResponse>();
    expect(body.blogs).toEqual([]);
    expect(body.total).toBe(0);
  });

  it('leaves out a blog whose stored document is not valid instead of failing', async () => {
    const u = await createTestUser(env);
    await addBlog(env, u.userId, 'ok', oneDay(poi('A', 30.25, 120.15)));
    await addBlog(
      env,
      u.userId,
      'broken',
      { type: 'doc', content: [{ type: 'nope' }] } as never,
      {},
      {
        pubMinLat: 30.2,
        pubMaxLat: 30.3,
        pubMinLng: 120.1,
        pubMaxLng: 120.2,
      },
    );
    const { res, json } = await get(`/public/blogs?${HANGZHOU}`);
    expect(res.status).toBe(200);
    expect(json<PublicBlogsResponse>().blogs.map((b) => b.id)).toEqual(['ok']);
  });

  it('drops the stops inside the author’s privacy zones from the route and the box', async () => {
    const u = await createTestUser(env);
    await addZone(env, u.userId, { lat: 30.2, lng: 120.1, radiusM: 500 });
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(poi('Home', 30.2, 120.1, 1), poi('Lake', 30.25, 120.15, 2)),
    );
    const { json } = await get(`/public/blogs?${HANGZHOU}`);
    expect(json<PublicBlogsResponse>().blogs[0]?.stops.map((s) => s.name)).toEqual(['Lake']);
  });

  it('counts favorites and comments of each blog', async () => {
    const u = await createTestUser(env);
    const fan = await createTestUser(env);
    await addBlog(env, u.userId, 'b1', oneDay(poi('A', 30.25, 120.15)));
    const db = createDb(env.DB);
    await db
      .insert(favorites)
      .values({ userId: fan.userId, kind: 'blog', target: 'b1', createdAt: 1 });
    await db.insert(comments).values([
      { id: 'c1', blogId: 'b1', authorId: fan.userId, body: 'hi', createdAt: 1 },
      { id: 'c2', blogId: 'b1', authorId: fan.userId, body: 'gone', createdAt: 2, deletedAt: 3 },
    ]);
    const blog = (await get(`/public/blogs?${WORLD}`)).json<PublicBlogsResponse>().blogs[0];
    expect(blog).toMatchObject({ favoriteCount: 1, commentCount: 1 });
  });
});

describe('GET /public/blogs/:id', () => {
  it('answers the same 404 for every reason a blog is not public', async () => {
    const u = await createTestUser(env);
    const doc = oneDay(paragraph('Secret diary entry.'));
    await addBlog(env, u.userId, 'private', doc, { storageState: 'cloudPrivate' });
    await addBlog(env, u.userId, 'local', doc, { storageState: 'localOnly' });
    await addBlog(env, u.userId, 'deleted', doc, { deletedAt: 5 });
    await addBlog(env, u.userId, 'no-options', doc, { publicLocation: null });
    await addBlog(env, u.userId, 'invalid', { type: 'doc', content: 'x' } as never);
    const answers = await Promise.all(
      ['private', 'local', 'deleted', 'no-options', 'invalid', 'missing', 'bad%20id'].map((id) =>
        get(`/public/blogs/${id}`),
      ),
    );
    for (const a of answers) {
      expect(a.res.status).toBe(404);
      expect(a.text).toBe(answers[0]?.text);
      expect(a.text).not.toContain('Secret');
    }
  });

  it('returns the public document, the photos it uses and the author', async () => {
    const u = await createTestUser(env, { name: 'Lin' });
    await addPhoto(env, u.userId, 'p1');
    await addPhoto(env, u.userId, 'p2', { lat: 35.66 });
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(
        paragraph('Hello West Lake.'),
        poi('Broken Bridge', 30.25, 120.15),
        photo('p1', 'Morning'),
        photoGrid(['p1', 'p2']),
        routeMap(null),
      ),
      { title: 'A day at West Lake', coverPhotoId: 'p2' },
    );
    const { res, json } = await get('/public/blogs/b1');
    expect(res.status).toBe(200);
    const body = json<PublicBlogDto>();
    expect(body.blog).toMatchObject({
      id: 'b1',
      title: 'A day at West Lake',
      coverPhotoId: 'p2',
      author: { id: u.userId, name: 'Lin' },
      photoCount: 2,
      dayCount: 1,
      originName: 'Broken Bridge',
      destinationName: 'Broken Bridge',
      excerpt: 'Hello West Lake.',
    });
    expect(body.photos.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(body.photos[0]?.photographer).toEqual({ id: u.userId, name: 'Lin' });
    expect(body.viewer).toBeNull();
    expect(body.doc.type).toBe('doc');
  });

  it('falls back to the first public photo when the cover is not public', async () => {
    const u = await createTestUser(env);
    await addPhoto(env, u.userId, 'p1');
    await addPhoto(env, u.userId, 'secret', { storageState: 'cloudPrivate' });
    await addBlog(env, u.userId, 'b1', oneDay(photo('p1')), { coverPhotoId: 'secret' });
    const { json } = await get('/public/blogs/b1');
    expect(json<PublicBlogDto>().blog.coverPhotoId).toBe('p1');
  });

  it('shows no private photo: withdrawn, in a privacy zone, someone else’s, deleted, unuploaded', async () => {
    const u = await createTestUser(env);
    const other = await createTestUser(env);
    await addZone(env, u.userId, { lat: 35.0, lng: 139.0, radiusM: 300 });
    await addPhoto(env, u.userId, 'public-1');
    await addPhoto(env, u.userId, 'withdrawn', { storageState: 'cloudPrivate' });
    await addPhoto(env, u.userId, 'home', { lat: 35.0, lng: 139.0 }, { zones: [] });
    await addPhoto(env, u.userId, 'deleted', { deletedAt: 5 });
    await addPhoto(env, u.userId, 'pending', { replicaState: 'pendingUpload' });
    await addPhoto(env, other.userId, 'theirs');
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(
        paragraph('text'),
        photo('withdrawn', 'Withdrawn caption'),
        photo('home'),
        photo('deleted'),
        photo('theirs'),
        photoGrid(['public-1', 'withdrawn', 'pending', 'theirs']),
      ),
      { coverPhotoId: 'theirs' },
    );
    const { json, text } = await get('/public/blogs/b1');
    const body = json<PublicBlogDto>();
    expect(body.photos.map((p) => p.id)).toEqual(['public-1']);
    expect(body.blog.photoCount).toBe(1);
    expect(body.blog.coverPhotoId).toBe('public-1');
    // A grid with one photo left is a photo; the others are gone with their captions.
    const blocks = (body.doc.content[0] as { content: { type: string }[] }).content;
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'photo']);
    for (const hidden of [
      'withdrawn',
      'home',
      'deleted',
      'pending',
      'theirs',
      'Withdrawn caption',
    ]) {
      expect(text).not.toContain(hidden);
    }
  });

  it('looks up at most PUBLIC_BLOG_PHOTOS_MAX distinct photos for one blog', async () => {
    const u = await createTestUser(env);
    await addPhoto(env, u.userId, 'cover');
    await addPhoto(env, u.userId, 'late');
    // `validateDoc` already limits a document to PUBLIC_BLOG_PHOTOS_MAX distinct cited photos,
    // but the cover need not be one of them: here the document cites exactly that many (the ids
    // repeat), 'late' is the last of them, and the cover comes first, so 'late' is the 301st.
    const filler = Array.from({ length: PUBLIC_BLOG_PHOTOS_MAX - 1 }, (_, i) => `x${i}`);
    const big = oneDay(...filler.map((id) => photo(id)), photo('x0'), photo('late'));
    await addBlog(env, u.userId, 'big', big, { coverPhotoId: 'cover' });

    const { json } = await get('/public/blogs/big');
    const body = json<PublicBlogDto>();
    // `photos` lists the document's photos; the cover is served through `coverPhotoId`.
    expect(body.photos.map((p) => p.id)).toEqual([]);
    expect(body.blog.coverPhotoId).toBe('cover');
    // Lifting `late` into the first 300 shows it: the cap, not the photo, kept it out.
    await addBlog(env, u.userId, 'under', oneDay(photo('late')), { coverPhotoId: 'cover' });
    const under = (await get('/public/blogs/under')).json<PublicBlogDto>();
    expect(under.photos.map((p) => p.id)).toEqual(['late']);
    expect(under.blog.coverPhotoId).toBe('cover');
  });

  it('cuts a blog list to BLOGS_PAGE_MAX_LIMIT blogs whatever limit is asked', async () => {
    const u = await createTestUser(env);
    for (let i = 0; i < BLOGS_PAGE_MAX_LIMIT + 3; i++) {
      await addBlog(
        env,
        u.userId,
        `l${String(i).padStart(2, '0')}`,
        oneDay(poi('A', 30.25, 120.15, i + 1)),
      );
    }
    const { json } = await get(`/public/blogs?${WORLD}&limit=50`);
    const body = json<PublicBlogsResponse>();
    expect(body.blogs).toHaveLength(BLOGS_PAGE_MAX_LIMIT);
    expect(body.nextCursor).not.toBeNull();
  });

  it('takes a photo out of the blog as soon as it is withdrawn', async () => {
    const u = await createTestUser(env);
    await addPhoto(env, u.userId, 'p1');
    await addBlog(env, u.userId, 'b1', oneDay(photo('p1')));
    expect((await get('/public/blogs/b1')).json<PublicBlogDto>().photos).toHaveLength(1);
    await clearPhotosAndZones(env);
    await addPhoto(env, u.userId, 'p1', { storageState: 'cloudPrivate' });
    expect((await get('/public/blogs/b1')).json<PublicBlogDto>().photos).toHaveLength(0);
  });

  it('drops a stop inside a privacy zone, even when the stored columns were computed before it', async () => {
    const u = await createTestUser(env);
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(poi('My flat', 30.2, 120.1, 1), poi('Lake', 30.25, 120.15, 2)),
    );
    await addZone(env, u.userId, { lat: 30.2, lng: 120.1, radiusM: 400 });
    const { json, text } = await get('/public/blogs/b1');
    const body = json<PublicBlogDto>();
    expect(body.blog.stops.map((s) => s.name)).toEqual(['Lake']);
    expect(body.blog.originName).toBe('Lake');
    expect(text).not.toContain('My flat');
    expect(text).not.toContain('30.2,');
  });

  it('puts custom places and, with ~500 m precision, event points on the grid', async () => {
    const u = await createTestUser(env);
    const exactCustom = { lat: 30.123456, lng: 120.654321 };
    const exactPoint = { lat: 30.345678, lng: 120.456789 };
    const doc = oneDay(
      poiCard({ name: 'My spot', provider: 'custom', providerId: 'c1', ...exactCustom }),
      poiCard({ name: 'Somewhere', provider: 'point', providerId: '', ...exactPoint }),
      poi('Broken Bridge', 30.25, 120.15),
    );
    await addBlog(env, u.userId, 'approx', doc, { publicLocation: 'approx500m' });
    await addBlog(env, u.userId, 'exact', doc, { publicLocation: 'exact' });

    const approx = await get('/public/blogs/approx');
    const stops = approx.json<PublicBlogDto>().blog.stops;
    const custom = approximateLocation(exactCustom);
    const point = approximateLocation(exactPoint);
    expect(stops[0]).toMatchObject({ provider: 'custom', lat: custom.lat, lng: custom.lng });
    expect(stops[1]).toMatchObject({ provider: 'point', lat: point.lat, lng: point.lng });
    // The place's own position is kept.
    expect(stops[2]).toMatchObject({ provider: 'osm', lat: 30.25, lng: 120.15 });
    for (const secret of ['30.123456', '120.654321', '30.345678', '120.456789']) {
      expect(approx.text).not.toContain(secret);
    }

    // A custom place is on the grid whatever the options say; an event point follows them.
    const exact = (await get('/public/blogs/exact')).json<PublicBlogDto>().blog.stops;
    expect(exact[0]).toMatchObject({ lat: custom.lat, lng: custom.lng });
    expect(exact[1]).toMatchObject({ lat: exactPoint.lat, lng: exactPoint.lng });
  });

  it('leaves private note metadata out of the public document', async () => {
    const u = await createTestUser(env);
    await addZone(env, u.userId, { lat: 30.2, lng: 120.1, radiusM: 400 });
    const when = Date.UTC(2026, 9, 5, 7, 31, 42);
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(
        noteQuote({
          noteId: 'note-secret-id',
          text: 'Quiet morning',
          kind: 'voice',
          time: when,
          offsetMin: 480,
          place: 'My flat',
          lat: 30.2,
          lng: 120.1,
        }),
        noteQuote({
          noteId: 'note-two',
          text: 'By the lake',
          time: when,
          offsetMin: 480,
          place: 'Lake',
          lat: 30.25,
          lng: 120.15,
        }),
      ),
      { publicTime: 'date' },
    );
    const { json, text } = await get('/public/blogs/b1');
    const blocks = (json<PublicBlogDto>().doc.content[0] as { content: { attrs: object }[] })
      .content;
    expect(blocks.map((b) => b.attrs)).toEqual([
      expect.objectContaining({
        noteId: null,
        time: null,
        offsetMin: null,
        place: null,
        lat: null,
        lng: null,
      }),
      expect.objectContaining({
        noteId: null,
        time: null,
        offsetMin: null,
        place: 'Lake',
        lat: null,
        lng: null,
      }),
    ]);
    for (const secret of ['note-secret-id', 'note-two', 'My flat', String(when), '"genKey":"']) {
      expect(text).not.toContain(secret);
    }
  });

  it('keeps the minute of a note only when the options say minute', async () => {
    const u = await createTestUser(env);
    const when = Date.UTC(2026, 9, 5, 7, 31, 42);
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(noteQuote({ text: 'Hi', time: when, offsetMin: 480 })),
      { publicTime: 'minute' },
    );
    const { json } = await get('/public/blogs/b1');
    const [note] = (
      json<PublicBlogDto>().doc.content[0] as {
        content: { attrs: { time: number | null } }[];
      }
    ).content;
    expect(note?.attrs.time).toBe(Math.floor(when / 60_000) * 60_000);
  });

  it('never sends the e-mail, the trip summary names, the generator keys or storage columns', async () => {
    const u = await createTestUser(env, { name: 'Lin', email: 'lin.private@example.test' });
    await addBlog(
      env,
      u.userId,
      'b1',
      oneDay(paragraph('Hi', { genKey: 'd1:local-id-77' }), poi('Lake', 30.25, 120.15)),
    );
    const { text } = await get('/public/blogs/b1');
    for (const secret of [
      'lin.private@example.test',
      'Home sweet home',
      'Secret cabin',
      'd1:local-id-77',
      'serverSeq',
      'ownerId',
      'storageState',
      'tripSummary',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('tells a signed-in viewer what they did, and nothing to a visitor', async () => {
    const author = await createTestUser(env);
    const reader = await createTestUser(env);
    await addBlog(env, author.userId, 'b1', oneDay(paragraph('Hi')));
    const db = createDb(env.DB);

    const anonymous = await get('/public/blogs/b1');
    expect(anonymous.json<PublicBlogDto>().viewer).toBeNull();
    expect(anonymous.res.headers.get('Cache-Control')).toMatch(/max-age/);

    const before = await get('/public/blogs/b1', bearer(reader.token));
    expect(before.json<PublicBlogDto>().viewer).toEqual({
      favorited: false,
      following: false,
      isAuthor: false,
    });
    expect(before.res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(before.res.headers.get('Vary')).toBe('Authorization');

    await db
      .insert(favorites)
      .values({ userId: reader.userId, kind: 'blog', target: 'b1', createdAt: 1 });
    await db
      .insert(follows)
      .values({ followerId: reader.userId, followeeId: author.userId, createdAt: 1 });
    const after = await get('/public/blogs/b1', bearer(reader.token));
    expect(after.json<PublicBlogDto>().viewer).toEqual({
      favorited: true,
      following: true,
      isAuthor: false,
    });
    expect(after.json<PublicBlogDto>().blog.favoriteCount).toBe(1);

    const own = await get('/public/blogs/b1', bearer(author.token));
    expect(own.json<PublicBlogDto>().viewer).toMatchObject({ isAuthor: true });
  });

  it('is gone when its author is deleted', async () => {
    const u = await createTestUser(env);
    await addBlog(env, u.userId, 'b1', oneDay(paragraph('Hi')));
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();
    await createDb(env.DB).delete(user).where(eq(user.id, u.userId));
    expect((await get('/public/blogs/b1')).res.status).toBe(404);
  });
});

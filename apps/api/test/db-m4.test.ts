import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  blogStops,
  blogs,
  comments,
  createDb,
  favorites,
  follows,
  places,
  user,
  type NewBlog,
} from '../src/db';
import { bumpServerSeq, currentServerSeq } from '../src/db/seq';
import { createTestUser } from './helpers';

const summary = {
  startAt: null,
  endAt: null,
  offsetMin: null,
  distanceM: null,
  originName: null,
  destinationName: null,
};

const blog = (ownerId: string, id: string, patch: Partial<NewBlog> = {}): NewBlog => ({
  id,
  ownerId,
  title: 'Three days in Daocheng',
  tripSummary: summary,
  doc: { type: 'doc', content: [{ type: 'daySection', attrs: { day: 1 }, content: [] }] },
  storageState: 'cloudPublic',
  publicLocation: 'exact',
  publicHeading: true,
  publicTime: 'date',
  publicDevice: false,
  publicSize: 'long2048',
  publishedAt: 10,
  updatedAt: 10,
  serverSeq: 0,
  ...patch,
});

describe('M4 tables (migration 0001)', () => {
  it('stores a blog with its JSON columns and the prefilter columns', async () => {
    const db = createDb(env.DB);
    const { userId } = await createTestUser(env);
    await db.batch([
      bumpServerSeq(db),
      db.insert(blogs).values({
        ...blog(userId, 'b1'),
        pubVisible: true,
        pubMinLat: 29.9,
        pubMaxLat: 30.1,
        pubMinLng: 100,
        pubMaxLng: 101,
        pubPublishedAt: 10,
        serverSeq: currentServerSeq,
      }),
    ]);
    const row = await db.select().from(blogs).where(eq(blogs.id, 'b1')).get();
    expect(row?.doc.type).toBe('doc');
    expect(row?.tripSummary).toEqual(summary);
    expect(row).toMatchObject({ pubVisible: true, pubMinLat: 29.9, serverSeq: 1 });
  });

  it('keeps the public stops of a blog in order and drops them with the blog', async () => {
    const db = createDb(env.DB);
    const { userId } = await createTestUser(env);
    await db.insert(blogs).values(blog(userId, 'b2'));
    await db.insert(blogStops).values([
      {
        blogId: 'b2',
        ord: 1,
        day: 1,
        provider: 'osm',
        providerId: 'node/2',
        name: 'B',
        lat: 1,
        lng: 1,
      },
      {
        blogId: 'b2',
        ord: 0,
        day: 1,
        provider: 'osm',
        providerId: 'node/1',
        name: 'A',
        lat: 1,
        lng: 1,
        onSite: true,
      },
    ]);
    const stops = await db
      .select()
      .from(blogStops)
      .where(eq(blogStops.blogId, 'b2'))
      .orderBy(blogStops.ord)
      .all();
    expect(stops.map((s) => s.name)).toEqual(['A', 'B']);
    // The same order position cannot be used twice.
    await expect(
      db
        .insert(blogStops)
        .values({
          blogId: 'b2',
          ord: 0,
          day: 1,
          provider: 'custom',
          providerId: 'c',
          name: 'C',
          lat: 1,
          lng: 1,
        }),
    ).rejects.toThrow();
    // Routes through a place: the (provider, provider_id) index.
    const through = await db
      .select({ blogId: blogStops.blogId })
      .from(blogStops)
      .where(and(eq(blogStops.provider, 'osm'), eq(blogStops.providerId, 'node/1')))
      .all();
    expect(through).toEqual([{ blogId: 'b2' }]);
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();
    await db.delete(blogs).where(eq(blogs.id, 'b2'));
    expect(await db.select().from(blogStops).where(eq(blogStops.blogId, 'b2')).all()).toEqual([]);
  });

  it('refuses a blog or a stop for an owner or blog that does not exist', async () => {
    const db = createDb(env.DB);
    await expect(db.insert(blogs).values(blog('nobody', 'b3'))).rejects.toThrow();
    await expect(
      db
        .insert(blogStops)
        .values({
          blogId: 'no-blog',
          ord: 0,
          day: 1,
          provider: 'osm',
          providerId: 'node/1',
          name: 'A',
          lat: 1,
          lng: 1,
        }),
    ).rejects.toThrow();
  });

  it('makes a favorite, a follow unique and counts per target', async () => {
    const db = createDb(env.DB);
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const fav = (userId: string, kind: 'place' | 'blog', target: string) => ({
      userId,
      kind,
      target,
      createdAt: 1,
    });
    await db
      .insert(favorites)
      .values([fav(a.userId, 'place', 'osm:node/1'), fav(b.userId, 'place', 'osm:node/1')]);
    await expect(
      db.insert(favorites).values(fav(a.userId, 'place', 'osm:node/1')),
    ).rejects.toThrow();
    // The same text as a blog target is a different favorite.
    await db.insert(favorites).values(fav(a.userId, 'blog', 'osm:node/1'));
    const placeFavs = await db
      .select()
      .from(favorites)
      .where(and(eq(favorites.kind, 'place'), eq(favorites.target, 'osm:node/1')))
      .all();
    expect(placeFavs).toHaveLength(2);

    await db.insert(follows).values({ followerId: a.userId, followeeId: b.userId, createdAt: 1 });
    await expect(
      db.insert(follows).values({ followerId: a.userId, followeeId: b.userId, createdAt: 2 }),
    ).rejects.toThrow();
    // Following is directed.
    await db.insert(follows).values({ followerId: b.userId, followeeId: a.userId, createdAt: 3 });
    expect(
      await db.select().from(follows).where(eq(follows.followeeId, b.userId)).all(),
    ).toHaveLength(1);
  });

  it('keeps comments soft-deletable and removes everything of a deleted user', async () => {
    const db = createDb(env.DB);
    const owner = await createTestUser(env);
    const reader = await createTestUser(env);
    await db.insert(blogs).values(blog(owner.userId, 'b4'));
    await db
      .insert(comments)
      .values({
        id: 'c1',
        blogId: 'b4',
        authorId: reader.userId,
        body: 'Great trip!',
        createdAt: 5,
      });
    await db
      .insert(favorites)
      .values({ userId: reader.userId, kind: 'blog', target: 'b4', createdAt: 6 });
    await db
      .insert(follows)
      .values({ followerId: reader.userId, followeeId: owner.userId, createdAt: 7 });
    await db.update(comments).set({ deletedAt: 9 }).where(eq(comments.id, 'c1'));
    expect((await db.select().from(comments).where(eq(comments.id, 'c1')).get())?.deletedAt).toBe(
      9,
    );

    await env.DB.prepare('PRAGMA foreign_keys = ON').run();
    await db.delete(user).where(eq(user.id, reader.userId));
    expect(await db.select().from(comments).where(eq(comments.id, 'c1')).all()).toEqual([]);
    expect(
      await db.select().from(favorites).where(eq(favorites.userId, reader.userId)).all(),
    ).toEqual([]);
    expect(
      await db.select().from(follows).where(eq(follows.followerId, reader.userId)).all(),
    ).toEqual([]);
  });

  it('caches places by provider and id', async () => {
    const db = createDb(env.DB);
    await db.insert(places).values({
      provider: 'osm',
      providerId: 'node/123',
      names: { en: 'Broken Bridge', 'zh-Hans': '断桥' },
      lat: 30.2468,
      lng: 120.1506,
      kind: 'tourism',
      subtitle: 'West Lake',
      updatedAt: 1,
    });
    await expect(
      db
        .insert(places)
        .values({
          provider: 'osm',
          providerId: 'node/123',
          names: {},
          lat: 0,
          lng: 0,
          updatedAt: 2,
        }),
    ).rejects.toThrow();
    const row = await db.select().from(places).where(eq(places.providerId, 'node/123')).get();
    expect(row?.names['zh-Hans']).toBe('断桥');
  });
});

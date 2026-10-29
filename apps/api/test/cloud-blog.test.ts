import { env } from 'cloudflare:workers';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  approximateLocation,
  SYNC_MAX_CLOCK_SKEW_MS,
  SYNC_PUSH_MAX_BLOGS,
  type SyncBlogRow,
} from '@hereandthen/core';
import { EMPTY_DOC } from '../src/blogs/convert';
import { blogStops, blogs, createDb, places } from '../src/db';
import { call, photo, push, zone } from './cloud-fixtures';
import {
  blog,
  pullAll,
  publishedWith,
  pushWithBlogs,
  sampleDoc,
  summary,
} from './cloud-blog-fixtures';
import { createTestUser } from './helpers';

const db = () => createDb(env.DB);
const storedBlog = (id: string) => db().select().from(blogs).where(eq(blogs.id, id)).get();
const storedStops = (id: string) =>
  db().select().from(blogStops).where(eq(blogStops.blogId, id)).orderBy(asc(blogStops.ord));

// A uniquely named blog id per test keeps tests independent in the shared database.
let counter = 0;
const id = (label: string) => `${label}-${(counter += 1)}`;

describe('push and pull of blogs', () => {
  it('round-trips a private blog with its document and moves the cursor', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-round'));
    const result = await pushWithBlogs(token, { blogs: [b] });
    expect(result.accepted.blogs).toEqual([b.id]);
    expect(result.rejected.blogs).toEqual([]);

    const first = await pullAll(token);
    expect(first.blogs).toEqual([b]);
    expect(first.hasMore).toBe(false);
    expect(Number(first.cursor)).toBeGreaterThan(0);

    const again = await pullAll(token, first.cursor);
    expect(again.blogs).toEqual([]);

    // A change shows up after the cursor.
    const changed = { ...b, title: 'Renamed', updatedAt: b.updatedAt + 10 };
    await pushWithBlogs(token, { blogs: [changed] });
    const next = await pullAll(token, again.cursor);
    expect(next.blogs).toEqual([changed]);
  });

  it('stores the normalized document and takes a server_seq per accepted blog', async () => {
    const { token } = await createTestUser(env);
    const a = blog(id('b-seq-a'));
    const b = blog(id('b-seq-b'));
    await pushWithBlogs(token, { blogs: [a, b] });
    const [rowA, rowB] = [await storedBlog(a.id), await storedBlog(b.id)];
    expect(rowB!.serverSeq).toBe(rowA!.serverSeq + 1);
    expect(rowA!.doc).toEqual(sampleDoc());
  });

  it('leaves clients of M3 alone: no blogs in, no blogs in the push response', async () => {
    const { token } = await createTestUser(env);
    const result = await push(token, { photos: [photo(id('p-m3'))] });
    expect(result.accepted).toEqual({ photos: [expect.any(String)], privacyZones: [] });
    expect(result.rejected).toEqual({ photos: [], privacyZones: [] });
  });

  it('refuses malformed bodies and too many blogs', async () => {
    const { token } = await createTestUser(env);
    const notArray = await call(token, '/cloud/sync/push', {
      photos: [],
      privacyZones: [],
      blogs: 'x',
    });
    expect(notArray.status).toBe(400);
    const many = Array.from({ length: SYNC_PUSH_MAX_BLOGS + 1 }, (_, i) => blog(id(`b-many-${i}`)));
    const tooMany = await call(token, '/cloud/sync/push', {
      photos: [],
      privacyZones: [],
      blogs: many,
    });
    expect(tooMany.status).toBe(413);
    expect(await storedBlog(many[0]!.id)).toBeUndefined();
  });

  it('rejects a row that is not valid, with its id', async () => {
    const { token } = await createTestUser(env);
    const good = blog(id('b-good'));
    const badId = { ...blog('x'), id: 'has space' };
    const noTitle = { ...blog(id('b-notitle')), title: undefined };
    const badDoc = blog(id('b-baddoc'), {
      doc: {
        type: 'doc',
        content: [{ type: 'daySection', attrs: { day: 1 }, content: [{ type: 'script' }] }],
      },
    });
    const res = await call(token, '/cloud/sync/push', {
      photos: [],
      privacyZones: [],
      blogs: [good, badId, noTitle, badDoc].concat(['nope'] as never[]),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      accepted: { blogs: string[] };
      rejected: { blogs: { id: string; reason: string }[] };
    };
    expect(body.accepted.blogs).toEqual([good.id]);
    expect(body.rejected.blogs).toEqual([
      { id: 'has space', reason: 'invalid' },
      { id: noTitle.id, reason: 'invalid' },
      { id: '', reason: 'invalid' },
      { id: badDoc.id, reason: 'invalid' },
    ]);
    expect(await storedBlog(badDoc.id)).toBeUndefined();
  });

  it('rejects a document with a script link or unknown attributes', async () => {
    const { token } = await createTestUser(env);
    const link = blog(id('b-link'), {
      doc: {
        type: 'doc',
        content: [
          {
            type: 'daySection',
            attrs: { day: 1, title: '' },
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'x',
                    marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const emptyDoc = blog(id('b-emptydoc'), { doc: { type: 'doc', content: [] } });
    const result = await pushWithBlogs(token, { blogs: [link, emptyDoc] });
    expect(result.rejected.blogs).toEqual([
      { id: link.id, reason: 'invalid' },
      { id: emptyDoc.id, reason: 'invalid' },
    ]);
  });

  it('rejects a row whose time is too far ahead of the server clock', async () => {
    const { token } = await createTestUser(env);
    const future = blog(id('b-future'), {
      updatedAt: Date.now() + SYNC_MAX_CLOCK_SKEW_MS + 60_000,
    });
    const result = await pushWithBlogs(token, { blogs: [future] });
    expect(result.rejected.blogs).toEqual([{ id: future.id, reason: 'clockSkew' }]);
    expect(await storedBlog(future.id)).toBeUndefined();
  });

  it('never returns the blogs of another user, and never lets one overwrite them', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const mine = blog(id('b-owner'));
    await pushWithBlogs(a.token, { blogs: [mine] });

    expect((await pullAll(b.token)).blogs).toEqual([]);

    const theirs = { ...mine, title: 'Hijacked', updatedAt: mine.updatedAt + 1000 };
    const result = await pushWithBlogs(b.token, { blogs: [theirs] });
    expect(result.accepted.blogs).toEqual([]);
    expect(result.rejected.blogs).toEqual([{ id: mine.id, reason: 'invalid' }]);
    const row = await storedBlog(mine.id);
    expect(row).toMatchObject({ ownerId: a.userId, title: mine.title });
    expect((await pullAll(b.token)).blogs).toEqual([]);
  });

  it('is last write wins: an older push comes back stale with the server row', async () => {
    const { token } = await createTestUser(env);
    const newer = blog(id('b-lww'), { title: 'new', updatedAt: Date.now() - 1000 });
    await pushWithBlogs(token, { blogs: [newer] });
    const seq = (await storedBlog(newer.id))!.serverSeq;

    const older = { ...newer, title: 'old', updatedAt: newer.updatedAt - 500 };
    const result = await pushWithBlogs(token, { blogs: [older] });
    expect(result.accepted.blogs).toEqual([]);
    expect(result.rejected.blogs).toEqual([{ id: newer.id, reason: 'stale', server: newer }]);
    expect((await storedBlog(newer.id))!.title).toBe('new');
    expect((await storedBlog(newer.id))!.serverSeq).toBe(seq);

    // The same row again is accepted without a write.
    const same = await pushWithBlogs(token, { blogs: [newer] });
    expect(same.accepted.blogs).toEqual([newer.id]);
    expect((await storedBlog(newer.id))!.serverSeq).toBe(seq);

    // A newer one wins.
    const latest = { ...newer, title: 'latest', updatedAt: newer.updatedAt + 500 };
    await pushWithBlogs(token, { blogs: [latest] });
    expect((await storedBlog(newer.id))!.title).toBe('latest');
    expect((await storedBlog(newer.id))!.serverSeq).toBeGreaterThan(seq);
  });

  it('judges two copies of one id in a request one after the other', async () => {
    const { token } = await createTestUser(env);
    const first = blog(id('b-dup'), { title: 'first', updatedAt: Date.now() - 2000 });
    const second = { ...first, title: 'second', updatedAt: Date.now() - 1000 };
    const older = { ...first, title: 'third', updatedAt: Date.now() - 3000 };
    const result = await pushWithBlogs(token, { blogs: [first, second, older] });
    expect(result.accepted.blogs).toEqual([first.id, first.id]);
    expect(result.rejected.blogs?.map((r) => r.reason)).toEqual(['stale']);
    expect((await storedBlog(first.id))!.title).toBe('second');
  });
});

describe('blogs that leave the Cloud', () => {
  it('does not create a row for a blog the server never saw as local only or deleted', async () => {
    const { token } = await createTestUser(env);
    const local = blog(id('b-local'), { storageState: 'localOnly' });
    const deleted = blog(id('b-deleted'), { deletedAt: Date.now() - 500 });
    const result = await pushWithBlogs(token, { blogs: [local, deleted] });
    expect(result.accepted.blogs).toEqual([local.id, deleted.id]);
    expect(await storedBlog(local.id)).toBeUndefined();
    expect(await storedBlog(deleted.id)).toBeUndefined();
  });

  it('keeps no content of a blog set back to local only, and drops its route', async () => {
    const { token, userId } = await createTestUser(env);
    const b = blog(id('b-back'), publishedWith({ updatedAt: Date.now() - 3000 }));
    await pushWithBlogs(token, { blogs: [b] });
    expect(await storedStops(b.id)).not.toHaveLength(0);

    const back = { ...b, storageState: 'localOnly' as const, updatedAt: Date.now() - 1000 };
    const result = await pushWithBlogs(token, { blogs: [back] });
    expect(result.accepted.blogs).toEqual([b.id]);
    const row = await storedBlog(b.id);
    expect(row).toMatchObject({
      ownerId: userId,
      title: '',
      coverPhotoId: null,
      doc: EMPTY_DOC,
      storageState: 'localOnly',
      pubVisible: false,
      pubMinLat: null,
      pubPublishedAt: null,
      updatedAt: back.updatedAt,
    });
    expect(row?.tripSummary).toEqual({
      startAt: null,
      endAt: null,
      offsetMin: null,
      distanceM: null,
      originName: null,
      destinationName: null,
    });
    expect(await storedStops(b.id)).toEqual([]);

    // The author's other devices hear about it through the pull.
    const pulled = (await pullAll(token)).blogs?.find((x) => x.id === b.id);
    expect(pulled).toMatchObject({ storageState: 'localOnly', title: '', doc: EMPTY_DOC });
  });

  it('removes the content of a deleted blog and tells other devices', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-del'), publishedWith({ updatedAt: Date.now() - 3000 }));
    await pushWithBlogs(token, { blogs: [b] });
    const gone = { ...b, deletedAt: Date.now() - 1000, updatedAt: Date.now() - 1000 };
    await pushWithBlogs(token, { blogs: [gone] });
    const row = await storedBlog(b.id);
    expect(row).toMatchObject({ deletedAt: gone.deletedAt, doc: EMPTY_DOC, pubVisible: false });
    expect(await storedStops(b.id)).toEqual([]);
    expect((await pullAll(token)).blogs?.find((x) => x.id === b.id)?.deletedAt).toBe(
      gone.deletedAt,
    );
  });

  it('accepts a withdrawal from a device whose clock is a little behind', async () => {
    const { token } = await createTestUser(env);
    const published = blog(id('b-skew'), publishedWith({ updatedAt: Date.now() - 1000 }));
    await pushWithBlogs(token, { blogs: [published] });

    // Made private on another device, but its clock is a minute slow.
    const withdrawn = {
      ...published,
      storageState: 'cloudPrivate' as const,
      updatedAt: published.updatedAt - 60_000,
    };
    const result = await pushWithBlogs(token, { blogs: [withdrawn] });
    expect(result.accepted.blogs).toEqual([published.id]);
    const row = await storedBlog(published.id);
    expect(row).toMatchObject({ storageState: 'cloudPrivate', pubVisible: false });
    expect(row!.updatedAt).toBe(published.updatedAt + 1);
    expect(await storedStops(published.id)).toEqual([]);

    // Too far behind is an ordinary stale write.
    const published2 = blog(id('b-skew2'), publishedWith({ updatedAt: Date.now() - 1000 }));
    await pushWithBlogs(token, { blogs: [published2] });
    const old = {
      ...published2,
      storageState: 'cloudPrivate' as const,
      updatedAt: published2.updatedAt - SYNC_MAX_CLOCK_SKEW_MS - 1000,
    };
    const stale = await pushWithBlogs(token, { blogs: [old] });
    expect(stale.rejected.blogs?.[0]?.reason).toBe('stale');
    expect((await storedBlog(published2.id))!.storageState).toBe('cloudPublic');
  });
});

describe('the public route of a blog', () => {
  it('stays hidden while the blog is private', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-private'));
    await pushWithBlogs(token, { blogs: [b] });
    expect(await storedBlog(b.id)).toMatchObject({
      pubVisible: false,
      pubMinLat: null,
      pubMaxLat: null,
      pubPublishedAt: null,
    });
    expect(await storedStops(b.id)).toEqual([]);
  });

  it('is not visible without the publish page choices, even when cloudPublic', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-nochoice'), {
      storageState: 'cloudPublic',
      publicLocation: null,
      publishedAt: null,
    });
    await pushWithBlogs(token, { blogs: [b] });
    expect(await storedBlog(b.id)).toMatchObject({ pubVisible: false });
    expect(await storedStops(b.id)).toEqual([]);
  });

  it('stores the route in order with the box around it', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-route'), publishedWith({ publishedAt: 12345 }));
    await pushWithBlogs(token, { blogs: [b] });
    const row = await storedBlog(b.id);
    expect(row).toMatchObject({ pubVisible: true, pubPublishedAt: 12345 });
    const stops = await storedStops(b.id);
    expect(stops.map((s) => [s.ord, s.day, s.provider, s.providerId, s.name])).toEqual([
      [0, 1, 'osm', 'node/100', 'Zheduo Pass'],
      [1, 1, 'custom', 'poi-camp', 'My camp'],
      [2, 2, 'osm', 'node/200', 'Litang'],
      [3, 2, 'point', '', 'Roadside'],
    ]);
    expect(stops[0]).toMatchObject({ lat: 30.0712, lng: 101.8034, kind: 'natural', onSite: true });
    expect(row!.pubMinLat).toBeCloseTo(Math.min(...stops.map((s) => s.lat)), 6);
    expect(row!.pubMaxLat).toBeCloseTo(Math.max(...stops.map((s) => s.lat)), 6);
    expect(row!.pubMinLng).toBeCloseTo(Math.min(...stops.map((s) => s.lng)), 6);
    expect(row!.pubMaxLng).toBeCloseTo(Math.max(...stops.map((s) => s.lng)), 6);
  });

  it('clamps a publish time in the future so it cannot pin the blog to the top', async () => {
    const { token } = await createTestUser(env);
    const before = Date.now();
    const future = blog(id('b-future'), publishedWith({ publishedAt: Date.UTC(2099, 0, 1) }));
    const honest = blog(id('b-honest'), publishedWith({ publishedAt: before - 60_000 }));
    const result = await pushWithBlogs(token, { blogs: [future, honest] });
    expect(result.accepted.blogs).toEqual([future.id, honest.id]);
    const after = Date.now();

    const clamped = await storedBlog(future.id);
    expect(clamped!.publishedAt).toBeGreaterThanOrEqual(before + SYNC_MAX_CLOCK_SKEW_MS);
    expect(clamped!.publishedAt).toBeLessThanOrEqual(after + SYNC_MAX_CLOCK_SKEW_MS);
    expect(clamped!.pubPublishedAt).toBe(clamped!.publishedAt);
    // An honest time is stored as sent.
    expect(await storedBlog(honest.id)).toMatchObject({
      publishedAt: before - 60_000,
      pubPublishedAt: before - 60_000,
    });
    // The device gets the clamped time back, not the one it sent.
    const pulled = await pullAll(token);
    expect(pulled.blogs?.find((b) => b.id === future.id)?.publishedAt).toBe(clamped!.publishedAt);
  });

  it('snaps custom places always and points when the blog chose ~500 m', async () => {
    const { token } = await createTestUser(env);
    const exact = blog(id('b-exact'), publishedWith({ publicLocation: 'exact' }));
    const fuzzy = blog(id('b-fuzzy'), publishedWith({ publicLocation: 'approx500m' }));
    await pushWithBlogs(token, { blogs: [exact, fuzzy] });

    const camp = approximateLocation({ lat: 30.0001, lng: 100.5002 });
    const roadside = approximateLocation({ lat: 29.5011, lng: 100.1011 });
    const exactStops = await storedStops(exact.id);
    expect(exactStops[1]).toMatchObject(camp); // custom: always snapped
    expect(exactStops[3]).toMatchObject({ lat: 29.5011, lng: 100.1011 }); // point: exact
    const fuzzyStops = await storedStops(fuzzy.id);
    expect(fuzzyStops[1]).toMatchObject(camp);
    expect(fuzzyStops[3]).toMatchObject(roadside);
    // OSM places keep their own position either way.
    expect(fuzzyStops[0]).toMatchObject({ lat: 30.0712, lng: 101.8034 });
  });

  it("leaves out the stops inside the owner's privacy zones, from the route and the box", async () => {
    const { token } = await createTestUser(env);
    await push(token, {
      privacyZones: [zone(id('z-home'), { lat: 30.0712, lng: 101.8034, radiusM: 300 })],
    });
    const b = blog(id('b-zone'), publishedWith());
    await pushWithBlogs(token, { blogs: [b] });
    const stops = await storedStops(b.id);
    expect(stops.map((s) => s.name)).toEqual(['My camp', 'Litang', 'Roadside']);
    expect(stops.map((s) => s.ord)).toEqual([0, 1, 2]);
    expect((await storedBlog(b.id))!.pubMaxLng).toBeLessThan(101);
  });

  it('follows the zones when they change: a new zone takes a stop off, deleting it puts it back', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-follow'), publishedWith());
    await pushWithBlogs(token, { blogs: [b] });
    expect((await storedStops(b.id)).map((s) => s.name)).toContain('Litang');
    const seq = (await storedBlog(b.id))!.serverSeq;

    const z = zone(id('z-litang'), {
      lat: 29.9976,
      lng: 100.2698,
      radiusM: 500,
      updatedAt: Date.now() - 2000,
    });
    await push(token, { privacyZones: [z] });
    expect((await storedStops(b.id)).map((s) => [s.ord, s.name])).toEqual([
      [0, 'Zheduo Pass'],
      [1, 'My camp'],
      [2, 'Roadside'],
    ]);
    // The row itself did not change, so the author's devices have nothing to pull.
    expect((await storedBlog(b.id))!.serverSeq).toBe(seq);

    await push(token, {
      privacyZones: [{ ...z, deletedAt: Date.now() - 1000, updatedAt: Date.now() - 1000 }],
    });
    expect((await storedStops(b.id)).map((s) => s.name)).toContain('Litang');
  });

  it("does not touch the route of a private blog or another user's blog when zones change", async () => {
    const a = await createTestUser(env);
    const other = await createTestUser(env);
    const mine = blog(id('b-zone-a'), publishedWith());
    const theirs = blog(id('b-zone-b'), publishedWith());
    await pushWithBlogs(a.token, { blogs: [mine] });
    await pushWithBlogs(other.token, { blogs: [theirs] });
    await push(a.token, {
      privacyZones: [zone(id('z-a'), { lat: 30.0712, lng: 101.8034, radiusM: 300 })],
    });
    expect(await storedStops(mine.id)).toHaveLength(3);
    expect(await storedStops(theirs.id)).toHaveLength(4);
  });

  it('only hints at places: adds a missing well-formed OSM id, never changes a row', async () => {
    const { token } = await createTestUser(env);
    const suffix = counter + 1000;
    const zheduo = `node/${suffix}1`;
    const litang = `node/${suffix}2`;
    const doc = sampleDoc();
    const cards = doc.content.flatMap((d) => d.content).filter((x) => x.type === 'poiCard');
    (cards[0]!.attrs as { providerId: string }).providerId = zheduo;
    (cards[2]!.attrs as { providerId: string }).providerId = litang;
    // The POI proxy knows Litang under its real names.
    await db()
      .insert(places)
      .values({
        provider: 'osm',
        providerId: litang,
        names: { en: 'Litang County', 'zh-Hans': '理塘县' },
        lat: 29.99,
        lng: 100.27,
        kind: 'place',
        subtitle: 'Ganzi',
        updatedAt: 1,
      });
    const b = blog(id('b-places'), publishedWith({ doc }));
    await pushWithBlogs(token, { blogs: [b] });

    const added = await db().select().from(places).where(eq(places.providerId, zheduo)).get();
    expect(added).toMatchObject({
      provider: 'osm',
      names: { und: 'Zheduo Pass' },
      lat: 30.0712,
      lng: 101.8034,
      kind: 'natural',
    });
    const known = await db().select().from(places).where(eq(places.providerId, litang)).get();
    expect(known).toMatchObject({
      names: { en: 'Litang County', 'zh-Hans': '理塘县' },
      lat: 29.99,
      updatedAt: 1,
    });
    // Custom places and points have no place page and no row.
    const all = await db().select().from(places);
    expect(all.some((p) => p.providerId === 'poi-camp' || p.providerId === '')).toBe(false);

    // A later blog (by anyone) cannot rename or move a row that exists, not even a hint's.
    const other = await createTestUser(env);
    const renamed = sampleDoc();
    const moved = renamed.content.flatMap((d) => d.content).filter((x) => x.type === 'poiCard');
    Object.assign(moved[0]!.attrs, { providerId: zheduo, name: 'Zheduo Shan', lat: 30.08 });
    Object.assign(moved[2]!.attrs, { providerId: litang, name: 'Free tickets here', lat: 1 });
    const b2 = blog(id('b-places2'), publishedWith({ doc: renamed }));
    await pushWithBlogs(other.token, { blogs: [b2] });
    expect(
      await db().select().from(places).where(eq(places.providerId, zheduo)).get(),
    ).toMatchObject({ names: { und: 'Zheduo Pass' }, lat: 30.0712 });
    expect(
      await db().select().from(places).where(eq(places.providerId, litang)).get(),
    ).toMatchObject({ names: { en: 'Litang County', 'zh-Hans': '理塘县' }, lat: 29.99 });
  });

  it('adds no place row for an id that is not a well-formed OSM id', async () => {
    const { token } = await createTestUser(env);
    const doc = sampleDoc();
    const cards = doc.content.flatMap((d) => d.content).filter((x) => x.type === 'poiCard');
    const garbage = ['node/abc', 'node/0123', 'a b', 'relation/1/2', 'x'.repeat(40)];
    const osm = cards.filter((c) => (c.attrs as { provider: string }).provider === 'osm');
    expect(osm.length).toBeGreaterThanOrEqual(2);
    for (const [i, card] of osm.entries()) {
      (card.attrs as { providerId: string }).providerId = garbage[i]!;
    }
    const before = (await db().select().from(places)).length;
    const b = blog(id('b-garbage'), publishedWith({ doc }));
    const res = await pushWithBlogs(token, { blogs: [b] });
    expect(res.accepted.blogs).toEqual([b.id]);
    expect((await db().select().from(places)).length).toBe(before);
  });

  it('adds no places for a private blog or for a stop in a privacy zone', async () => {
    const { token } = await createTestUser(env);
    await push(token, {
      privacyZones: [zone(id('z-p'), { lat: 30.0712, lng: 101.8034, radiusM: 300 })],
    });
    const doc = sampleDoc();
    const cards = doc.content.flatMap((d) => d.content).filter((x) => x.type === 'poiCard');
    const hidden = `node/${counter + 2000}`;
    (cards[0]!.attrs as { providerId: string }).providerId = hidden;
    await pushWithBlogs(token, { blogs: [blog(id('b-pp'), publishedWith({ doc }))] });
    expect(await db().select().from(places).where(eq(places.providerId, hidden))).toEqual([]);

    const privateDoc = sampleDoc();
    const privateCards = privateDoc.content
      .flatMap((d) => d.content)
      .filter((x) => x.type === 'poiCard');
    const secret = `node/${counter + 3000}`;
    (privateCards[2]!.attrs as { providerId: string }).providerId = secret;
    await pushWithBlogs(token, { blogs: [blog(id('b-priv'), { doc: privateDoc })] });
    expect(await db().select().from(places).where(eq(places.providerId, secret))).toEqual([]);
  });

  it('keeps one route per blog when the blog is pushed again with fewer stops', async () => {
    const { token } = await createTestUser(env);
    const b = blog(id('b-fewer'), publishedWith({ updatedAt: Date.now() - 3000 }));
    await pushWithBlogs(token, { blogs: [b] });
    expect(await storedStops(b.id)).toHaveLength(4);
    const doc = sampleDoc();
    doc.content[1]!.content = doc.content[1]!.content.slice(0, 1);
    await pushWithBlogs(token, { blogs: [{ ...b, doc, updatedAt: Date.now() - 1000 }] });
    expect((await storedStops(b.id)).map((s) => s.ord)).toEqual([0, 1, 2]);
  });
});

describe('pulling blogs with the other rows', () => {
  it('pages blogs a few at a time without skipping rows', async () => {
    const { token } = await createTestUser(env);
    const rows: SyncBlogRow[] = Array.from({ length: 7 }, (_, i) => blog(id(`b-page-${i}`)));
    await pushWithBlogs(token, { blogs: rows.slice(0, 4) });
    await push(token, { photos: [photo(id('p-page-1')), photo(id('p-page-2'))] });
    await pushWithBlogs(token, { blogs: rows.slice(4) });
    await push(token, { photos: [photo(id('p-page-3'))], privacyZones: [zone(id('z-page'))] });

    const seen = { blogs: [] as string[], photos: [] as string[], zones: [] as string[] };
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page = await pullAll(token, cursor, 500);
      pages += 1;
      expect(page.blogs!.length).toBeLessThanOrEqual(5);
      seen.blogs.push(...page.blogs!.map((x) => x.id));
      seen.photos.push(...page.photos.map((x) => x.id));
      seen.zones.push(...page.privacyZones.map((x) => x.id));
      cursor = page.cursor;
      if (!page.hasMore) break;
      expect(pages).toBeLessThan(10);
    }
    expect(seen.blogs.sort()).toEqual(rows.map((r) => r.id).sort());
    expect(seen.photos).toHaveLength(3);
    expect(seen.zones).toHaveLength(1);
    expect(pages).toBeGreaterThanOrEqual(2);

    // Nothing is left after the last cursor.
    const rest = await pullAll(token, cursor);
    expect([rest.blogs, rest.photos, rest.privacyZones]).toEqual([[], [], []]);
  });

  it('pages with a small limit across all three tables', async () => {
    const { token } = await createTestUser(env);
    await pushWithBlogs(token, { blogs: [blog(id('b-small-1')), blog(id('b-small-2'))] });
    await push(token, { photos: [photo(id('p-small-1')), photo(id('p-small-2'))] });
    await pushWithBlogs(token, { blogs: [blog(id('b-small-3'))] });
    let cursor: string | null = null;
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const page = await pullAll(token, cursor, 2);
      total += page.blogs!.length + page.photos.length + page.privacyZones.length;
      expect(
        page.blogs!.length + page.photos.length + page.privacyZones.length,
      ).toBeLessThanOrEqual(2);
      cursor = page.cursor;
      if (!page.hasMore) break;
    }
    expect(total).toBe(5);
  });

  it('returns a blog again after any change that touches it, in order of change', async () => {
    const { token } = await createTestUser(env);
    const a = blog(id('b-order-a'), { updatedAt: Date.now() - 4000 });
    const b = blog(id('b-order-b'), { updatedAt: Date.now() - 4000 });
    await pushWithBlogs(token, { blogs: [a, b] });
    const base = await pullAll(token);
    await pushWithBlogs(token, { blogs: [{ ...a, title: 'again', updatedAt: Date.now() - 1000 }] });
    const next = await pullAll(token, base.cursor);
    expect(next.blogs?.map((x) => x.id)).toEqual([a.id]);
  });
});

describe('sample document', () => {
  it('has the shape the tests above rely on', () => {
    const doc = sampleDoc();
    expect(doc.content).toHaveLength(2);
    expect(summary.originName).toBe('Chengdu');
  });
});

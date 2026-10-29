import { env, exports } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  lwwWinner,
  SYNC_MAX_CLOCK_SKEW_MS,
  SYNC_PUSH_MAX_ROWS,
  type PublicPhotosResponse,
  type SyncPhotoRow,
} from '@hereandthen/core';
import { recomputePublicColumns } from '../src/cloud/sync';
import { cloudPhotos, createDb, privacyZones } from '../src/db';
import { call, photo, publicOptions, pull, push, putReplica, zone } from './cloud-fixtures';
import { createTestUser } from './helpers';

const db = () => createDb(env.DB);
const storedPhoto = (id: string) =>
  db().select().from(cloudPhotos).where(eq(cloudPhotos.id, id)).get();

describe('authentication', () => {
  it('answers 401 without a session', async () => {
    for (const path of ['/cloud/sync/push', '/cloud/sync/pull', '/cloud/photos/x/upload-url']) {
      const res = await call('nope', path, {});
      expect(res.status).toBe(401);
    }
  });
});

describe('push and pull', () => {
  it('round-trips photos and zones and moves the cursor', async () => {
    const { token } = await createTestUser(env);
    const p = photo('p-round-1', { correctedPlaceName: '新宿' });
    const z = zone('z-round-1');
    const result = await push(token, { photos: [p], privacyZones: [z] });
    expect(result.accepted).toEqual({ photos: [p.id], privacyZones: [z.id] });
    expect(result.rejected).toEqual({ photos: [], privacyZones: [] });

    const first = await pull(token);
    expect(first.photos).toEqual([p]);
    expect(first.privacyZones).toEqual([z]);
    expect(first.hasMore).toBe(false);
    expect(Number(first.cursor)).toBeGreaterThan(0);

    const again = await pull(token, first.cursor);
    expect(again.photos).toEqual([]);
    expect(again.privacyZones).toEqual([]);
    expect(Number(again.cursor)).toBeGreaterThanOrEqual(Number(first.cursor));

    // A change shows up after the cursor.
    const changed = { ...p, correctedPlaceName: '渋谷', updatedAt: p.updatedAt + 10 };
    await push(token, { photos: [changed] });
    const next = await pull(token, again.cursor);
    expect(next.photos).toEqual([changed]);
  });

  it('never returns the rows of another user', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    await push(a.token, { photos: [photo('p-iso-a')], privacyZones: [zone('z-iso-a')] });
    const seen = await pull(b.token);
    expect(seen.photos).toEqual([]);
    expect(seen.privacyZones).toEqual([]);
  });

  it('keeps the newer row: a losing push comes back stale with the server row', async () => {
    const { token } = await createTestUser(env);
    const newer = photo('p-lww', { correctedPlaceName: 'new', updatedAt: Date.now() - 1000 });
    await push(token, { photos: [newer] });

    const older = { ...newer, correctedPlaceName: 'old', updatedAt: newer.updatedAt - 500 };
    const result = await push(token, { photos: [older] });
    expect(result.accepted.photos).toEqual([]);
    expect(result.rejected.photos).toEqual([{ id: 'p-lww', reason: 'stale', server: newer }]);
    expect((await storedPhoto('p-lww'))?.correctedPlaceName).toBe('new');

    const zoneNew = zone('z-lww', { name: 'new', updatedAt: Date.now() - 1000 });
    await push(token, { privacyZones: [zoneNew] });
    const zoneOld = { ...zoneNew, name: 'old', updatedAt: zoneNew.updatedAt - 1 };
    const zoneResult = await push(token, { privacyZones: [zoneOld] });
    expect(zoneResult.rejected.privacyZones).toEqual([
      { id: 'z-lww', reason: 'stale', server: zoneNew },
    ]);
  });

  it('accepts an identical row again without writing', async () => {
    const { token } = await createTestUser(env);
    const p = photo('p-same');
    await push(token, { photos: [p] });
    const cursor = (await pull(token)).cursor;
    const result = await push(token, { photos: [p] });
    expect(result.accepted.photos).toEqual([p.id]);
    expect((await pull(token, cursor)).photos).toEqual([]);
  });

  it('breaks a tie of updatedAt the same way on every side', async () => {
    const { token } = await createTestUser(env);
    const base = photo('p-tie', { updatedAt: Date.now() - 1000 });
    await push(token, { photos: [{ ...base, correctedPlaceName: 'a' }] });
    const result = await push(token, { photos: [{ ...base, correctedPlaceName: 'b' }] });
    // The canonical JSON with "b" sorts higher, so the second push wins.
    expect(result.accepted.photos).toEqual(['p-tie']);
    const back = await push(token, { photos: [{ ...base, correctedPlaceName: 'a' }] });
    expect(back.rejected.photos[0]?.reason).toBe('stale');
  });

  it('never overwrites a row that belongs to someone else', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const mine = photo('p-owned', { correctedPlaceName: 'mine' });
    const myZone = zone('z-owned', { name: 'mine' });
    await push(a.token, { photos: [mine], privacyZones: [myZone] });

    const result = await push(b.token, {
      photos: [{ ...mine, correctedPlaceName: 'stolen', updatedAt: Date.now() }],
      privacyZones: [{ ...myZone, name: 'stolen', updatedAt: Date.now() }],
    });
    expect(result.accepted).toEqual({ photos: [], privacyZones: [] });
    expect(result.rejected.photos).toEqual([{ id: 'p-owned', reason: 'invalid' }]);
    expect(result.rejected.privacyZones).toEqual([{ id: 'z-owned', reason: 'invalid' }]);

    const row = await storedPhoto('p-owned');
    expect(row?.ownerId).toBe(a.userId);
    expect(row?.correctedPlaceName).toBe('mine');
    const zoneRow = await db()
      .select()
      .from(privacyZones)
      .where(eq(privacyZones.id, 'z-owned'))
      .get();
    expect(zoneRow).toMatchObject({ ownerId: a.userId, name: 'mine' });
    expect((await pull(b.token)).photos).toEqual([]);
  });

  it('rejects rows from the future beyond the allowed clock skew', async () => {
    const { token } = await createTestUser(env);
    const now = Date.now();
    const result = await push(token, {
      photos: [
        photo('p-future', { updatedAt: now + SYNC_MAX_CLOCK_SKEW_MS + 60_000 }),
        photo('p-slightly-ahead', { updatedAt: now + 60_000 }),
      ],
      privacyZones: [zone('z-future', { updatedAt: now + SYNC_MAX_CLOCK_SKEW_MS + 60_000 })],
    });
    expect(result.accepted.photos).toEqual(['p-slightly-ahead']);
    expect(result.rejected.photos).toEqual([{ id: 'p-future', reason: 'clockSkew' }]);
    expect(result.rejected.privacyZones).toEqual([{ id: 'z-future', reason: 'clockSkew' }]);
    expect(await storedPhoto('p-future')).toBeUndefined();
  });

  it('rejects invalid rows one by one and keeps the valid ones', async () => {
    const { token } = await createTestUser(env);
    const res = await call(token, '/cloud/sync/push', {
      photos: [
        photo('p-ok'),
        { ...photo('p-bad'), storageState: 'sideways' },
        { ...photo('p-half'), lat: 10, lng: null },
        photo('has/slash'),
        'junk',
      ],
      privacyZones: [{ ...zone('z-bad'), radiusM: 1 }],
    });
    const body = (await res.json()) as {
      accepted: { photos: string[] };
      rejected: { photos: { id: string; reason: string }[]; privacyZones: { id: string }[] };
    };
    expect(body.accepted.photos).toEqual(['p-ok']);
    expect(body.rejected.photos).toEqual([
      { id: 'p-bad', reason: 'invalid' },
      { id: 'p-half', reason: 'invalid' },
      { id: 'has/slash', reason: 'invalid' },
      { id: '', reason: 'invalid' },
    ]);
    expect(body.rejected.privacyZones).toEqual([{ id: 'z-bad', reason: 'invalid' }]);
  });

  it('rejects out-of-range numbers and over-long texts instead of storing them', async () => {
    const { token } = await createTestUser(env);
    const poison: [string, Partial<SyncPhotoRow>][] = [
      ['p-takenat', { takenAt: 1e17 }],
      ['p-offset', { takenOffsetMin: 1e15 }],
      ['p-width', { width: -5 }],
      ['p-bytes', { replicaBytes: 1e300 }],
      ['p-heading', { headingDeg: 1e9 }],
      ['p-make', { make: 'x'.repeat(10_000) }],
      ['p-place', { correctedPlaceName: 'x'.repeat(10_000) }],
      ['p-updated', { updatedAt: 2 ** 60 }],
    ];
    const result = await push(token, {
      photos: [photo('p-fine'), ...poison.map(([id, over]) => photo(id, over))],
      privacyZones: [zone('z-name', { name: 'x'.repeat(10_000) }), zone('z-fine')],
    });
    expect(result.accepted).toEqual({ photos: ['p-fine'], privacyZones: ['z-fine'] });
    expect(result.rejected.photos).toEqual(
      poison.map(([id]) => ({ id, reason: 'invalid' as const })),
    );
    expect(result.rejected.privacyZones).toEqual([{ id: 'z-name', reason: 'invalid' }]);
    for (const [id] of poison) expect(await storedPhoto(id)).toBeUndefined();
  });

  it('refuses a body that is not a push or has too many rows', async () => {
    const { token } = await createTestUser(env);
    expect((await call(token, '/cloud/sync/push', { photos: 1 })).status).toBe(400);
    expect((await call(token, '/cloud/sync/push', undefined)).status).toBe(400);
    const many = Array.from({ length: SYNC_PUSH_MAX_ROWS + 1 }, (_, i) => photo(`p-many-${i}`));
    expect((await call(token, '/cloud/sync/push', { photos: many, privacyZones: [] })).status).toBe(
      413,
    );
    const full = many.slice(0, SYNC_PUSH_MAX_ROWS);
    const ok = await push(token, { photos: full });
    expect(ok.accepted.photos).toHaveLength(SYNC_PUSH_MAX_ROWS);
  });

  it('pages a pull by server_seq', async () => {
    const { token } = await createTestUser(env);
    const photos = Array.from({ length: 5 }, (_, i) => photo(`p-page-${i}`));
    await push(token, { photos: photos.slice(0, 3), privacyZones: [zone('z-page-0')] });
    await push(token, { photos: photos.slice(3) });

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page: Awaited<ReturnType<typeof pull>> = await pull(token, cursor, 2);
      pages++;
      seen.push(...page.photos.map((p) => p.id), ...page.privacyZones.map((z) => z.id));
      if (cursor !== null) expect(Number(page.cursor)).toBeGreaterThanOrEqual(Number(cursor));
      cursor = page.cursor;
      if (!page.hasMore) break;
      expect(page.photos.length + page.privacyZones.length).toBe(2);
    }
    expect(pages).toBe(3);
    expect(seen.sort()).toEqual([...photos.map((p) => p.id), 'z-page-0'].sort());
  });

  it('validates the pull request', async () => {
    const { token } = await createTestUser(env);
    expect((await call(token, '/cloud/sync/pull', { cursor: 'abc' })).status).toBe(400);
    expect((await call(token, '/cloud/sync/pull', { cursor: null, limit: 0 })).status).toBe(400);
    expect((await call(token, '/cloud/sync/pull', {})).status).toBe(200);
  });
});

describe('storage state on the server', () => {
  it('deletes the replica object when a photo is pushed as local only, and keeps the row', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-local', { updatedAt: Date.now() - 5000 });
    await push(token, { photos: [p] });
    await putReplica(userId, p.id);
    // The replica is confirmed for real by the replica tests; here it is enough that it is there.
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).not.toBeNull();

    const local = {
      ...p,
      storageState: 'localOnly' as const,
      replicaState: 'pendingDelete' as const,
      updatedAt: Date.now() - 1000,
    };
    const result = await push(token, { photos: [local] });
    expect(result.accepted.photos).toEqual([p.id]);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();

    const row = await storedPhoto(p.id);
    expect(row).toMatchObject({
      storageState: 'localOnly',
      replicaState: 'none',
      replicaQuality: null,
      replicaBytes: null,
      blobKey: null,
      pubVisible: false,
    });
    // Other devices learn about it.
    const pulled = await pull(token);
    expect(pulled.photos[0]).toMatchObject({
      id: p.id,
      storageState: 'localOnly',
      replicaState: 'none',
    });
  });

  it('does not store a local only photo that never was in the Cloud', async () => {
    const { token, userId } = await createTestUser(env);
    await putReplica(userId, 'p-never');
    const result = await push(token, {
      photos: [
        photo('p-never', {
          storageState: 'localOnly',
          replicaState: 'pendingDelete',
          lat: 35.1,
          lng: 139.1,
        }),
      ],
    });
    expect(result.accepted.photos).toEqual(['p-never']);
    expect(await storedPhoto('p-never')).toBeUndefined();
    expect(await env.PHOTOS.head(`${userId}/p-never`)).toBeNull();
    expect((await pull(token)).photos).toEqual([]);
  });

  it('deletes the replica object of a deleted photo and hides it', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-deleted', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      replicaQuality: 'original',
      ...publicOptions,
    });
    await putReplica(userId, p.id);
    await push(token, { photos: [p] });
    expect((await storedPhoto(p.id))?.pubVisible).toBe(true);

    const gone = { ...p, deletedAt: Date.now() - 500, updatedAt: Date.now() - 500 };
    await push(token, { photos: [gone] });
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
    const row = await storedPhoto(p.id);
    expect(row?.deletedAt).not.toBeNull();
    expect(row?.pubVisible).toBe(false);
  });

  it('does not trust a client that claims an uploaded replica that is not in the bucket', async () => {
    const { token, userId } = await createTestUser(env);
    const claim = photo('p-claim', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
    });
    await push(token, { photos: [claim] });
    let row = await storedPhoto('p-claim');
    expect(row).toMatchObject({ replicaState: 'pendingUpload', pubVisible: false });

    await putReplica(userId, 'p-claim-2', 777);
    await push(token, { photos: [{ ...claim, id: 'p-claim-2' }] });
    row = await storedPhoto('p-claim-2');
    expect(row).toMatchObject({ replicaState: 'uploaded', replicaBytes: 777, pubVisible: true });
  });

  it('derives the public columns from the photo and the privacy zones', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-public', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      publicLocation: 'exact',
      publicHeading: false,
      publicTime: 'date',
      publicDevice: true,
      publicSize: 'long2048',
      publishedAt: Date.now() - 3000,
    });
    await putReplica(userId, p.id);
    await push(token, { photos: [p] });
    expect(await storedPhoto(p.id)).toMatchObject({
      pubVisible: true,
      pubLat: 35.68,
      pubLng: 139.76,
      pubHeadingDeg: null,
      pubTakenDate: '2026-10-01',
      pubMake: 'Google',
    });
  });

  it('recomputes pub_visible of all public photos when the zones change', async () => {
    const { token, userId } = await createTestUser(env);
    const other = await createTestUser(env);
    const inside = photo('p-zone-in', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
    });
    const outside = photo('p-zone-out', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      lat: 34.05,
      lng: -118.25,
      ...publicOptions,
    });
    const strangers = photo('p-zone-other', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
    });
    await putReplica(userId, inside.id);
    await putReplica(userId, outside.id);
    await putReplica(other.userId, strangers.id);
    await push(token, { photos: [inside, outside] });
    await push(other.token, { photos: [strangers] });
    expect((await storedPhoto(inside.id))?.pubVisible).toBe(true);

    // A home zone around the first photo: it disappears at once, the other stays.
    const home = zone('z-home', { updatedAt: Date.now() - 800 });
    await push(token, { privacyZones: [home] });
    expect((await storedPhoto(inside.id))?.pubVisible).toBe(false);
    expect((await storedPhoto(inside.id))?.pubLat).toBeNull();
    expect((await storedPhoto(outside.id))?.pubVisible).toBe(true);
    expect((await storedPhoto(strangers.id))?.pubVisible).toBe(true);

    // Deleting the zone makes the photo visible again.
    await push(token, {
      privacyZones: [{ ...home, deletedAt: Date.now() - 400, updatedAt: Date.now() - 400 }],
    });
    expect((await storedPhoto(inside.id))?.pubVisible).toBe(true);
  });

  it('uses the zones of the same push for the photos of that push', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-same-push', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
    });
    await putReplica(userId, p.id);
    await push(token, { photos: [p], privacyZones: [zone('z-same-push')] });
    expect((await storedPhoto(p.id))?.pubVisible).toBe(false);
  });

  it('does not let a push lower an uploaded replica', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-keep', { updatedAt: Date.now() - 4000 });
    await push(token, { photos: [p] });
    // The confirm endpoint sets uploaded; simulate it directly.
    await putReplica(userId, p.id, 500);
    await db()
      .update(cloudPhotos)
      .set({ replicaState: 'uploaded', replicaBytes: 500, blobKey: `${userId}/${p.id}` })
      .where(eq(cloudPhotos.id, p.id));

    // A push built before the confirm: still pendingUpload, but a newer edit.
    await push(token, {
      photos: [{ ...p, correctedPlaceName: 'edited', updatedAt: Date.now() - 1000 }],
    });
    expect(await storedPhoto(p.id)).toMatchObject({
      correctedPlaceName: 'edited',
      replicaState: 'uploaded',
      replicaBytes: 500,
    });
  });
});

describe('clock skew and withdrawals', () => {
  const MIN = 60_000;
  const publicPhoto = (id: string, updatedAt: number, over: Partial<SyncPhotoRow> = {}) =>
    photo(id, {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
      updatedAt,
      ...over,
    });
  const publicIds = async (ownerId: string) => {
    const res = await exports.default.fetch(
      new Request('http://example.com/public/photos?bbox=-180,-90,180,90'),
    );
    const { photos } = (await res.json()) as PublicPhotosResponse;
    return photos.filter((p) => p.photographer.id === ownerId).map((p) => p.id);
  };

  it('lets an unpublish from a correct clock beat a publish from a clock 4 minutes ahead', async () => {
    const { token, userId } = await createTestUser(env);
    const now = Date.now();
    await putReplica(userId, 'p-skew');
    // Device A, clock +4 min, publishes.
    const publish = publicPhoto('p-skew', now + 4 * MIN);
    expect((await push(token, { photos: [publish] })).accepted.photos).toEqual(['p-skew']);
    expect(await publicIds(userId)).toEqual(['p-skew']);
    const cursor = (await pull(token)).cursor;

    // Device B, correct clock, 2 minutes later: unpublishes with an older stamp.
    const unpublish = {
      ...publish,
      storageState: 'cloudPrivate' as const,
      updatedAt: now + 2 * MIN,
    };
    const result = await push(token, { photos: [unpublish] });
    expect(result.accepted.photos).toEqual(['p-skew']);
    expect(result.rejected.photos).toEqual([]);
    expect(await publicIds(userId)).toEqual([]);

    // Stored newer than the publish, so every device's lwwWinner adopts it on the next pull.
    const stored = await storedPhoto('p-skew');
    expect(stored).toMatchObject({
      storageState: 'cloudPrivate',
      updatedAt: publish.updatedAt + 1,
    });
    const pulled = (await pull(token, cursor)).photos;
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({
      storageState: 'cloudPrivate',
      updatedAt: publish.updatedAt + 1,
    });
    expect(lwwWinner(unpublish, pulled[0]!)).toBe('remote');
    expect(lwwWinner(publish, pulled[0]!)).toBe('remote');

    // Pushing the pulled row (the device adopted it) changes nothing.
    expect((await push(token, { photos: [pulled[0]!] })).accepted.photos).toEqual(['p-skew']);
    expect((await storedPhoto('p-skew'))?.updatedAt).toBe(publish.updatedAt + 1);
  });

  it('does the same for a deletion and for a photo turned local only', async () => {
    const { token, userId } = await createTestUser(env);
    const now = Date.now();
    for (const id of ['p-skew-del', 'p-skew-local']) await putReplica(userId, id);
    const a = publicPhoto('p-skew-del', now + 4 * MIN);
    const b = publicPhoto('p-skew-local', now + 4 * MIN);
    await push(token, { photos: [a, b] });
    expect(await publicIds(userId)).toEqual(['p-skew-del', 'p-skew-local'].sort());

    const result = await push(token, {
      photos: [
        { ...a, deletedAt: now + 2 * MIN, updatedAt: now + 2 * MIN },
        {
          ...b,
          storageState: 'localOnly',
          replicaState: 'pendingDelete',
          updatedAt: now + 2 * MIN,
        },
      ],
    });
    expect(result.accepted.photos.sort()).toEqual(['p-skew-del', 'p-skew-local']);
    expect(await publicIds(userId)).toEqual([]);
    expect(await storedPhoto('p-skew-del')).toMatchObject({ updatedAt: a.updatedAt + 1 });
    expect(await storedPhoto('p-skew-local')).toMatchObject({
      storageState: 'localOnly',
      replicaState: 'none',
      updatedAt: b.updatedAt + 1,
    });
    expect(await env.PHOTOS.head(`${userId}/p-local`)).toBeNull();
  });

  it('only forgives a clock that is within SYNC_MAX_CLOCK_SKEW_MS behind the stored row', async () => {
    const { token, userId } = await createTestUser(env);
    const now = Date.now();
    const stamp = now + 4 * MIN;
    for (const id of ['p-skew-edge', 'p-skew-over']) {
      await putReplica(userId, id);
      await push(token, { photos: [publicPhoto(id, stamp)] });
    }
    const withdraw = (id: string, updatedAt: number) =>
      publicPhoto(id, updatedAt, { storageState: 'cloudPrivate' });
    const edge = await push(token, {
      photos: [withdraw('p-skew-edge', stamp - SYNC_MAX_CLOCK_SKEW_MS)],
    });
    expect(edge.accepted.photos).toEqual(['p-skew-edge']);
    const over = await push(token, {
      photos: [withdraw('p-skew-over', stamp - SYNC_MAX_CLOCK_SKEW_MS - 1)],
    });
    expect(over.rejected.photos.map((r) => [r.id, r.reason])).toEqual([['p-skew-over', 'stale']]);
    expect(await publicIds(userId)).toEqual(['p-skew-over']);
  });

  it('does not forgive anything that widens exposure or only edits', async () => {
    const { token, userId } = await createTestUser(env);
    const now = Date.now();
    await putReplica(userId, 'p-skew-widen');
    await putReplica(userId, 'p-skew-edit');
    // The private photo of a fast clock; a publish with an older stamp must not win.
    await push(token, {
      photos: [
        publicPhoto('p-skew-widen', now + 4 * MIN, { storageState: 'cloudPrivate' }),
        publicPhoto('p-skew-edit', now + 4 * MIN),
      ],
    });
    const result = await push(token, {
      photos: [
        publicPhoto('p-skew-widen', now + 2 * MIN),
        publicPhoto('p-skew-edit', now + 2 * MIN, { correctedPlaceName: 'older edit' }),
      ],
    });
    expect(result.accepted.photos).toEqual([]);
    expect(result.rejected.photos.map((r) => r.reason)).toEqual(['stale', 'stale']);
    expect(await publicIds(userId)).toEqual(['p-skew-edit']);
    expect((await storedPhoto('p-skew-edit'))?.correctedPlaceName).toBeNull();
  });

  it('forgives a zone that is enlarged or added back with an older stamp, and nothing else', async () => {
    const { token, userId } = await createTestUser(env);
    const now = Date.now();
    await putReplica(userId, 'p-skew-zone');
    await push(token, {
      photos: [publicPhoto('p-skew-zone', now - 1000)],
      privacyZones: [
        zone('z-grow', { lat: 35.7, lng: 139.8, radiusM: 100, updatedAt: now + 4 * MIN }),
        zone('z-back', { lat: 10, lng: 10, deletedAt: now + 4 * MIN, updatedAt: now + 4 * MIN }),
        zone('z-shrink', { lat: 20, lng: 20, radiusM: 400, updatedAt: now + 4 * MIN }),
        zone('z-delete', { lat: 30, lng: 30, updatedAt: now + 4 * MIN }),
        zone('z-move', { lat: 40, lng: 40, updatedAt: now + 4 * MIN }),
      ],
    });
    expect(await publicIds(userId)).toEqual(['p-skew-zone']);
    const older = now + 2 * MIN;
    const result = await push(token, {
      privacyZones: [
        // Device B's enlarged zone now covers the photo at 35.68, 139.76 (about 2.9 km away).
        zone('z-grow', { lat: 35.7, lng: 139.8, radiusM: 5000, updatedAt: older }),
        zone('z-back', { lat: 10, lng: 10, updatedAt: older }),
        zone('z-shrink', { lat: 20, lng: 20, radiusM: 100, updatedAt: older }),
        zone('z-delete', { lat: 30, lng: 30, deletedAt: older, updatedAt: older }),
        zone('z-move', { lat: 41, lng: 41, updatedAt: older }),
      ],
    });
    expect(result.accepted.privacyZones.sort()).toEqual(['z-back', 'z-grow']);
    expect(result.rejected.privacyZones.map((r) => [r.id, r.reason]).sort()).toEqual([
      ['z-delete', 'stale'],
      ['z-move', 'stale'],
      ['z-shrink', 'stale'],
    ]);
    const stored = (await pull(token)).privacyZones;
    expect(stored.find((z) => z.id === 'z-grow')).toMatchObject({
      radiusM: 5000,
      updatedAt: now + 4 * MIN + 1,
    });
    expect(stored.find((z) => z.id === 'z-back')).toMatchObject({
      deletedAt: null,
      updatedAt: now + 4 * MIN + 1,
    });
    // The public columns follow the enlarged zone.
    expect(await publicIds(userId)).toEqual([]);
  });
});

describe('recomputing the public columns against a concurrent push', () => {
  it('never overwrites a row that a push changed since it was read', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-recompute', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
      updatedAt: Date.now() - 5000,
    });
    await putReplica(userId, p.id);
    await push(token, { photos: [p] });
    expect(await storedPhoto(p.id)).toMatchObject({ pubVisible: true, pubLat: 35.68 });

    // The owner adds a zone around the photo; while the recompute is about to write, a push moves
    // the photo out of it and stores its own columns for the new position.
    const handle = db();
    await handle.insert(privacyZones).values({
      id: 'z-recompute',
      ownerId: userId,
      name: '家',
      kind: 'home',
      lat: 35.68,
      lng: 139.76,
      radiusM: 300,
      updatedAt: Date.now(),
      deletedAt: null,
      serverSeq: 1,
    });
    const batch = handle.batch.bind(handle);
    let once = true;
    (handle as { batch: unknown }).batch = async (...args: Parameters<typeof batch>) => {
      if (once) {
        once = false;
        await db()
          .update(cloudPhotos)
          .set({ lat: 36.5, lng: 140.5, pubLat: 36.5, pubLng: 140.5, serverSeq: 99_999 })
          .where(eq(cloudPhotos.id, p.id));
      }
      return batch(...args);
    };
    await recomputePublicColumns(handle, userId);

    // The columns of the older row (hidden by the zone) did not overwrite the push's.
    expect(await storedPhoto(p.id)).toMatchObject({
      lat: 36.5,
      pubVisible: true,
      pubLat: 36.5,
      pubLng: 140.5,
      serverSeq: 99_999,
    });
  });

  it('recomputes a row that lost the race from the fresh row', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('p-recompute-2', {
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      ...publicOptions,
      updatedAt: Date.now() - 5000,
    });
    await putReplica(userId, p.id);
    await push(token, { photos: [p] });
    const handle = db();
    await handle.insert(privacyZones).values({
      id: 'z-recompute-2',
      ownerId: userId,
      name: '家',
      kind: 'home',
      lat: 35.68,
      lng: 139.76,
      radiusM: 300,
      updatedAt: Date.now(),
      deletedAt: null,
      serverSeq: 1,
    });
    const batch = handle.batch.bind(handle);
    let once = true;
    (handle as { batch: unknown }).batch = async (...args: Parameters<typeof batch>) => {
      if (once) {
        once = false;
        // A push that only edits a text: its `pub_*` columns were computed without the new zone.
        await db()
          .update(cloudPhotos)
          .set({ correctedPlaceName: 'edited', serverSeq: 99_998 })
          .where(eq(cloudPhotos.id, p.id));
      }
      return batch(...args);
    };
    await recomputePublicColumns(handle, userId);
    expect(await storedPhoto(p.id)).toMatchObject({
      correctedPlaceName: 'edited',
      pubVisible: false,
      pubLat: null,
    });
  });
});

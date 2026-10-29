import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { SYNC_MAX_CLOCK_SKEW_MS, SYNC_PUSH_MAX_ROWS, type SyncPhotoRow } from '@hereandthen/core';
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

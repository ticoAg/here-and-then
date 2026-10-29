import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  cloudPhotos,
  createDb,
  inviteCodes,
  privacyZones,
  publicColumnsFor,
  type NewCloudPhoto,
} from '../src/db';
import { bumpServerSeq, currentServerSeq, readServerSeq } from '../src/db/seq';
import { createTestUser } from './helpers';

const photo = (ownerId: string, id: string, patch: Partial<NewCloudPhoto> = {}): NewCloudPhoto => ({
  id,
  ownerId,
  lat: 35.6586,
  lng: 139.7454,
  headingDeg: 90,
  takenAt: Date.UTC(2026, 9, 28, 3, 15, 59),
  takenOffsetMin: 540,
  make: 'Google',
  model: 'Pixel',
  storageState: 'cloudPublic',
  replicaState: 'uploaded',
  publicLocation: 'exact',
  publicHeading: true,
  publicTime: 'date',
  publicDevice: false,
  updatedAt: 1,
  serverSeq: 0,
  ...patch,
});

describe('bindings', () => {
  it('has a migrated D1, a local R2 bucket and the Images binding', async () => {
    const db = createDb(env.DB);
    expect(await db.select().from(cloudPhotos).all()).toEqual([]);

    await env.PHOTOS.put('owner/photo', new Uint8Array([1, 2, 3]));
    const object = await env.PHOTOS.get('owner/photo');
    expect(new Uint8Array((await object?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(typeof env.IMAGES.input).toBe('function');
  });
});

describe('server_seq', () => {
  it('hands out increasing numbers, one per bump, in one batch', async () => {
    const db = createDb(env.DB);
    const { userId } = await createTestUser(env);
    const before = await readServerSeq(db);

    await db.batch([
      bumpServerSeq(db),
      db
        .insert(cloudPhotos)
        .values(photo(userId, 'seq-a', { serverSeq: currentServerSeq as never })),
      bumpServerSeq(db),
      db
        .insert(cloudPhotos)
        .values(photo(userId, 'seq-b', { serverSeq: currentServerSeq as never })),
      bumpServerSeq(db),
      db.insert(privacyZones).values({
        id: 'seq-z',
        ownerId: userId,
        name: '家',
        kind: 'home',
        lat: 1,
        lng: 2,
        radiusM: 500,
        updatedAt: 1,
        serverSeq: currentServerSeq as never,
      }),
    ]);

    const a = await db.select().from(cloudPhotos).where(eq(cloudPhotos.id, 'seq-a')).get();
    const b = await db.select().from(cloudPhotos).where(eq(cloudPhotos.id, 'seq-b')).get();
    const z = await db.select().from(privacyZones).where(eq(privacyZones.id, 'seq-z')).get();
    expect([a?.serverSeq, b?.serverSeq, z?.serverSeq]).toEqual([
      before + 1,
      before + 2,
      before + 3,
    ]);
    expect(await readServerSeq(db)).toBe(before + 3);
  });
});

describe('tables', () => {
  it('keeps the public columns off by default', async () => {
    const db = createDb(env.DB);
    const { userId } = await createTestUser(env);
    await db.insert(cloudPhotos).values(photo(userId, 'defaults'));
    const row = await db.select().from(cloudPhotos).where(eq(cloudPhotos.id, 'defaults')).get();
    expect(row).toMatchObject({ pubVisible: false, pubApprox: false, pubLat: null, blobKey: null });
  });

  it('rejects a photo for an unknown owner (foreign key)', async () => {
    const db = createDb(env.DB);
    await expect(db.insert(cloudPhotos).values(photo('nobody', 'orphan'))).rejects.toThrow();
  });

  it('stores invite codes with their defaults', async () => {
    const db = createDb(env.DB);
    await db.insert(inviteCodes).values({ code: 'FRIEND01', createdAt: 1 });
    expect(
      await db.select().from(inviteCodes).where(eq(inviteCodes.code, 'FRIEND01')).get(),
    ).toEqual({
      code: 'FRIEND01',
      createdBy: null,
      note: null,
      maxUses: 1,
      usedCount: 0,
      expiresAt: null,
      createdAt: 1,
    });
  });
});

describe('publicColumnsFor', () => {
  const home = { lat: 34.05, lng: -118.25, radiusM: 500 };
  const row = (
    patch: Partial<Parameters<typeof publicColumnsFor>[0]> = {},
  ): Parameters<typeof publicColumnsFor>[0] => ({
    storageState: 'cloudPublic',
    replicaState: 'uploaded',
    lat: 35.6586,
    lng: 139.7454,
    correctedLat: null,
    correctedLng: null,
    headingDeg: 90,
    correctedHeadingDeg: null,
    takenAt: Date.UTC(2026, 9, 28, 3, 15, 59),
    takenOffsetMin: 540,
    make: 'Google',
    model: 'Pixel',
    focalLengthMm: null,
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    deletedAt: null,
    ...patch,
  });

  it('derives the columns of a public photo', () => {
    expect(publicColumnsFor(row(), [])).toEqual({
      pubVisible: true,
      pubLat: 35.6586,
      pubLng: 139.7454,
      pubApprox: false,
      pubHeadingDeg: 90,
      pubTakenAt: null,
      pubTakenOffsetMin: null,
      pubTakenDate: '2026-10-28',
      pubMake: null,
      pubModel: null,
      pubFocalLengthMm: null,
    });
  });

  it('hides photos inside a zone, deleted photos and photos that are not uploaded', () => {
    const inside = { lat: 34.0501, lng: -118.2501 };
    expect(publicColumnsFor(row(inside), [home]).pubVisible).toBe(false);
    expect(publicColumnsFor(row({ deletedAt: 5 }), []).pubVisible).toBe(false);
    expect(publicColumnsFor(row({ replicaState: 'pendingUpload' }), []).pubVisible).toBe(false);
    expect(publicColumnsFor(row({ storageState: 'cloudPrivate' }), []).pubLat).toBeNull();
  });
});

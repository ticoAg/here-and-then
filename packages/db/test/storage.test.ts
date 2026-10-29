import type { DatabaseSync } from 'node:sqlite';
import {
  planStorageChange,
  REPLICA_STATES,
  STORAGE_STATES,
  type PrivacyZone,
} from '@hereandthen/core';
import { describe, expect, it } from 'vitest';
import {
  applyStorageChange,
  changeOwnStorage,
  changeStorage,
  claimUnowned,
  enforcePrivacyZones,
  loadTransitionPhotos,
  narrowOwnPublicPhotos,
  PRIVACY_ZONE_KINDS,
  PUBLIC_LOCATIONS,
  PUBLIC_SIZES,
  PUBLIC_TIMES,
  REPLICA_QUALITIES,
  splitByOwner,
  storageSummaryQuery,
  STORAGE_STATES as DB_STORAGE_STATES,
  REPLICA_STATES as DB_REPLICA_STATES,
} from '../src';
import {
  PRIVACY_ZONE_KINDS as CORE_ZONE_KINDS,
  PUBLIC_LOCATIONS as CORE_LOCATIONS,
  PUBLIC_SIZES as CORE_SIZES,
  PUBLIC_TIMES as CORE_TIMES,
  REPLICA_QUALITIES as CORE_QUALITIES,
} from '@hereandthen/core';
import { openMigrated, rows, seedPhoto, seedSource, syncDb, builder } from './helpers';

type Row = Record<string, unknown>;
const read = (db: DatabaseSync, id: string) =>
  db.prepare('SELECT * FROM photo_records WHERE id = ?').get(id) as Row;

const tokyo = { lat: 35.68, lng: 139.76 };
const home: PrivacyZone = { lat: 34.05, lng: -118.25, radiusM: 500 };

/** A photo with a position, storage state and replica state; the rest from `seedPhoto`. */
function seed(
  db: DatabaseSync,
  id: string,
  state: string,
  replica = 'none',
  pos: { lat: number; lng: number } | null = tokyo,
  extra: { deletedAt?: number } = {},
) {
  seedPhoto(db, { id, lat: pos?.lat ?? null, lng: pos?.lng ?? null, deletedAt: extra.deletedAt });
  db.prepare('UPDATE photo_records SET storage_state = ?, replica_state = ? WHERE id = ?').run(
    state,
    replica,
    id,
  );
}

const setup = () => {
  const db = openMigrated();
  seedSource(db);
  return { db, exec: syncDb(db) };
};

describe('enums match @hereandthen/core', () => {
  it('has the same values in the schema and in the pure rules', () => {
    expect([...DB_STORAGE_STATES]).toEqual([...STORAGE_STATES]);
    expect([...DB_REPLICA_STATES]).toEqual([...REPLICA_STATES]);
    expect([...PUBLIC_LOCATIONS]).toEqual([...CORE_LOCATIONS]);
    expect([...PUBLIC_TIMES]).toEqual([...CORE_TIMES]);
    expect([...PUBLIC_SIZES]).toEqual([...CORE_SIZES]);
    expect([...REPLICA_QUALITIES]).toEqual([...CORE_QUALITIES]);
    expect([...PRIVACY_ZONE_KINDS]).toEqual([...CORE_ZONE_KINDS]);
  });
});

describe('storageSummaryQuery', () => {
  it('counts the three states over photos that are not deleted', () => {
    const { db } = setup();
    seed(db, 'a', 'localOnly');
    seed(db, 'b', 'localOnly');
    seed(db, 'c', 'cloudPrivate', 'uploaded');
    seed(db, 'd', 'cloudPublic', 'uploaded');
    seed(db, 'e', 'cloudPublic', 'uploaded');
    seed(db, 'gone', 'cloudPublic', 'uploaded', tokyo, { deletedAt: 5 });
    expect(rows(db, storageSummaryQuery(builder))).toEqual([[5 /* total */, 2, 1, 2]]);
  });

  it('is all zero for an empty library', () => {
    const { db } = setup();
    expect(rows(db, storageSummaryQuery(builder))).toEqual([[0, 0, 0, 0]]);
  });
});

describe('applyStorageChange', () => {
  it('local -> private queues an upload with the planned quality and touches updated_at', () => {
    const { db, exec } = setup();
    seed(db, 'a', 'localOnly');
    const plan = changeStorage(exec, {
      ids: ['a'],
      target: 'cloudPrivate',
      zones: [],
      replicaQuality: 'long2048',
      now: 500,
    });
    expect(plan.summary.upload).toBe(1);
    expect(read(db, 'a')).toMatchObject({
      storage_state: 'cloudPrivate',
      replica_state: 'pendingUpload',
      replica_quality: 'long2048',
      replica_attempts: 0,
      replica_error: null,
      updated_at: 500,
      published_at: null,
      public_location: null,
    });
  });

  it('local -> public queues an upload and stores the public options and the publish time', () => {
    const { db, exec } = setup();
    seed(db, 'a', 'localOnly');
    changeStorage(exec, {
      ids: ['a'],
      target: 'cloudPublic',
      zones: [],
      publicOptions: {
        location: 'approx500m',
        heading: false,
        time: 'minute',
        device: true,
        size: 'original',
      },
      now: 700,
    });
    expect(read(db, 'a')).toMatchObject({
      storage_state: 'cloudPublic',
      replica_state: 'pendingUpload',
      public_location: 'approx500m',
      public_heading: 0,
      public_time: 'minute',
      public_device: 1,
      public_size: 'original',
      published_at: 700,
    });
  });

  it('private -> public publishes without a new upload and keeps the replica bookkeeping', () => {
    const { db, exec } = setup();
    seed(db, 'a', 'cloudPrivate', 'uploaded');
    db.prepare(
      "UPDATE photo_records SET replica_quality = 'original', replica_bytes = 1234 WHERE id = 'a'",
    ).run();
    changeStorage(exec, { ids: ['a'], target: 'cloudPublic', zones: [], now: 800 });
    expect(read(db, 'a')).toMatchObject({
      storage_state: 'cloudPublic',
      replica_state: 'uploaded',
      replica_quality: 'original',
      replica_bytes: 1234,
      public_location: 'exact',
      public_heading: 1,
      public_time: 'date',
      public_device: 0,
      public_size: 'long2048',
      published_at: 800,
    });
  });

  it('public -> private unpublishes, keeps the replica and the last options', () => {
    const { db, exec } = setup();
    seed(db, 'a', 'cloudPrivate', 'uploaded');
    changeStorage(exec, { ids: ['a'], target: 'cloudPublic', zones: [], now: 800 });
    const plan = changeStorage(exec, { ids: ['a'], target: 'cloudPrivate', zones: [], now: 900 });
    expect(plan.summary.unpublish).toBe(1);
    expect(read(db, 'a')).toMatchObject({
      storage_state: 'cloudPrivate',
      replica_state: 'uploaded',
      public_location: 'exact',
      published_at: 800,
      updated_at: 900,
    });
  });

  it('private/public -> local queues the delete of the replica', () => {
    const { db, exec } = setup();
    seed(db, 'a', 'cloudPrivate', 'uploaded');
    seed(db, 'b', 'cloudPublic', 'pendingUpload');
    seed(db, 'c', 'localOnly');
    const plan = changeStorage(exec, {
      ids: ['a', 'b', 'c'],
      target: 'localOnly',
      zones: [],
      now: 600,
    });
    expect(plan.summary).toMatchObject({ deleteReplica: 2, unchanged: 1 });
    expect(read(db, 'a')).toMatchObject({
      storage_state: 'localOnly',
      replica_state: 'pendingDelete',
      updated_at: 600,
    });
    expect(read(db, 'b')).toMatchObject({
      storage_state: 'localOnly',
      replica_state: 'pendingDelete',
    });
    expect(read(db, 'c')).toMatchObject({
      storage_state: 'localOnly',
      replica_state: 'none',
      updated_at: 0,
    });
  });

  it('leaves photos in a privacy zone and unchanged photos exactly as they were', () => {
    const { db, exec } = setup();
    seed(db, 'inside', 'localOnly', 'none', { lat: 34.0501, lng: -118.2501 });
    seed(db, 'same', 'cloudPublic', 'uploaded');
    const before = [read(db, 'inside'), read(db, 'same')];
    const plan = changeStorage(exec, {
      ids: ['inside', 'same'],
      target: 'cloudPublic',
      zones: [home],
      now: 99,
    });
    expect(plan.summary).toMatchObject({ skippedPrivacyZone: 1, unchanged: 1 });
    expect([read(db, 'inside'), read(db, 'same')]).toEqual(before);
  });

  it('does not reset the queue entry of a photo that already waits for its upload', () => {
    const { db, exec } = setup();
    seed(db, 'waiting', 'cloudPrivate', 'pendingUpload');
    seed(db, 'failed', 'cloudPrivate', 'failed');
    db.prepare(
      "UPDATE photo_records SET replica_quality = 'long2048', replica_attempts = 3, replica_error = 'timeout' WHERE id IN ('waiting', 'failed')",
    ).run();
    changeStorage(exec, {
      ids: ['waiting', 'failed'],
      target: 'cloudPublic',
      zones: [],
      replicaQuality: 'original',
      now: 50,
    });
    expect(read(db, 'waiting')).toMatchObject({
      replica_state: 'pendingUpload',
      replica_quality: 'long2048',
      replica_attempts: 3,
      replica_error: 'timeout',
    });
    // A failed one is queued again from scratch.
    expect(read(db, 'failed')).toMatchObject({
      replica_state: 'pendingUpload',
      replica_quality: 'original',
      replica_attempts: 0,
      replica_error: null,
    });
  });

  it('skips deleted photos and handles more ids than one statement takes', () => {
    const { db, exec } = setup();
    seed(db, 'dead', 'localOnly', 'none', tokyo, { deletedAt: 1 });
    const ids = Array.from({ length: 900 }, (_, i) => `p${i}`);
    for (const id of ids) seed(db, id, 'localOnly');
    const plan = planStorageChange({
      photos: loadTransitionPhotos(exec, [...ids, 'dead', 'unknown']),
      target: 'cloudPrivate',
      zones: [],
    });
    expect(plan.photos).toHaveLength(900);
    expect(applyStorageChange(exec, plan, 5)).toBe(900);
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM photo_records WHERE storage_state = 'cloudPrivate'")
        .get(),
    ).toEqual({ n: 900 });
    expect(read(db, 'dead')).toMatchObject({ storage_state: 'localOnly' });
  });

  it('uses the corrected position for the privacy zone check', () => {
    const { db, exec } = setup();
    seed(db, 'moved', 'localOnly', 'none', tokyo);
    db.prepare(
      'UPDATE photo_records SET corrected_lat = 34.0501, corrected_lng = -118.2501 WHERE id = ?',
    ).run('moved');
    const plan = changeStorage(exec, {
      ids: ['moved'],
      target: 'cloudPublic',
      zones: [home],
      now: 1,
    });
    expect(plan.summary.skippedPrivacyZone).toBe(1);
    expect(read(db, 'moved')).toMatchObject({ storage_state: 'localOnly' });
  });
});

describe('enforcePrivacyZones', () => {
  it('turns public photos inside the zones private at once and reports how many', () => {
    const { db, exec } = setup();
    seed(db, 'in1', 'cloudPublic', 'uploaded', { lat: 34.0501, lng: -118.2501 });
    seed(db, 'in2', 'cloudPublic', 'uploaded', { lat: 34.0502, lng: -118.2499 });
    seed(db, 'inPrivate', 'cloudPrivate', 'uploaded', { lat: 34.0501, lng: -118.2501 });
    seed(db, 'out', 'cloudPublic', 'uploaded', tokyo);
    seed(db, 'nowhere', 'cloudPublic', 'uploaded', null);
    expect(enforcePrivacyZones(exec, [home], 1000)).toBe(2);
    expect(read(db, 'in1')).toMatchObject({
      storage_state: 'cloudPrivate',
      replica_state: 'uploaded',
      updated_at: 1000,
    });
    expect(read(db, 'in2')).toMatchObject({ storage_state: 'cloudPrivate' });
    expect(read(db, 'inPrivate')).toMatchObject({ updated_at: 0 });
    expect(read(db, 'out')).toMatchObject({ storage_state: 'cloudPublic', updated_at: 0 });
    expect(read(db, 'nowhere')).toMatchObject({ storage_state: 'cloudPublic' });
    expect(enforcePrivacyZones(exec, [], 2000)).toBe(0);
  });
});

describe('changing only the photos of the signed-in account', () => {
  const setOwner = (db: DatabaseSync, id: string, owner: string) =>
    db.prepare('UPDATE photo_records SET owner_id = ? WHERE id = ?').run(owner, id);

  it('splits ids into own (no owner or this account) and foreign (another account)', () => {
    const { db, exec } = setup();
    seed(db, 'free', 'localOnly');
    seed(db, 'mine', 'localOnly');
    seed(db, 'theirs', 'localOnly');
    seed(db, 'gone', 'localOnly', 'none', tokyo, { deletedAt: 5 });
    setOwner(db, 'mine', 'me');
    setOwner(db, 'theirs', 'other');
    expect(splitByOwner(exec, ['free', 'mine', 'theirs', 'gone', 'unknown'], 'me')).toEqual({
      own: ['free', 'mine'],
      foreign: ['theirs'],
    });
    // Signed out: only photos nobody owns.
    expect(splitByOwner(exec, ['free', 'mine', 'theirs'], null)).toEqual({
      own: ['free'],
      foreign: ['mine', 'theirs'],
    });
  });

  it('plans and writes only the own photos, and counts the foreign ones', () => {
    const { db, exec } = setup();
    seed(db, 'free', 'localOnly');
    seed(db, 'mine', 'localOnly');
    seed(db, 'theirs', 'localOnly');
    setOwner(db, 'mine', 'me');
    setOwner(db, 'theirs', 'other');
    const { plan, foreign } = changeOwnStorage(exec, {
      ids: ['free', 'mine', 'theirs'],
      target: 'cloudPrivate',
      zones: [],
      now: 500,
      ownerId: 'me',
    });
    expect(foreign).toBe(1);
    expect(plan.summary).toMatchObject({ total: 2, upload: 2 });
    expect(read(db, 'free')).toMatchObject({
      storage_state: 'cloudPrivate',
      replica_state: 'pendingUpload',
    });
    expect(read(db, 'mine')).toMatchObject({ storage_state: 'cloudPrivate' });
    expect(read(db, 'theirs')).toMatchObject({
      storage_state: 'localOnly',
      replica_state: 'none',
      updated_at: 0,
    });
  });
});

describe('claimUnowned', () => {
  it('gives unowned rows to the account and leaves other accounts alone', () => {
    const { db, exec } = setup();
    seed(db, 'local', 'localOnly');
    seed(db, 'cloud', 'cloudPrivate', 'pendingUpload');
    seed(db, 'theirs', 'cloudPrivate', 'uploaded');
    db.prepare(
      "UPDATE photo_records SET owner_id = 'someone-else', updated_at = 10 WHERE id = 'theirs'",
    ).run();
    db.prepare(
      "INSERT INTO privacy_zones (id, name, kind, lat, lng, radius_m, updated_at) VALUES ('z', '家', 'home', 1, 2, 500, 3)",
    ).run();
    db.prepare("INSERT INTO trips (id, name, updated_at) VALUES ('t', 'Trip', 3)").run();

    const claimed = claimUnowned(exec, 'me', 5000);
    expect(claimed).toMatchObject({ photoRecords: 2, privacyZones: 1 });
    expect(claimed.other).toBeGreaterThanOrEqual(2); // the source and the trip

    // Local-only photos are claimed but not touched, so they are never queued for a push.
    expect(read(db, 'local')).toMatchObject({ owner_id: 'me', updated_at: 0 });
    expect(read(db, 'cloud')).toMatchObject({ owner_id: 'me', updated_at: 5000 });
    expect(read(db, 'theirs')).toMatchObject({ owner_id: 'someone-else', updated_at: 10 });
    expect(
      db.prepare("SELECT owner_id, updated_at FROM privacy_zones WHERE id = 'z'").get(),
    ).toEqual({ owner_id: 'me', updated_at: 5000 });
    expect(db.prepare("SELECT owner_id FROM trips WHERE id = 't'").get()).toEqual({
      owner_id: 'me',
    });

    // Claiming again changes nothing.
    expect(claimUnowned(exec, 'me', 6000)).toEqual({ photoRecords: 0, privacyZones: 0, other: 0 });
  });
});

describe('narrowOwnPublicPhotos (re-publishing a blog)', () => {
  const strict = {
    location: 'approx500m',
    heading: false,
    time: 'date',
    device: false,
    size: 'long2048',
  } as const;
  const loose = {
    location: 'exact',
    heading: true,
    time: 'minute',
    device: true,
    size: 'original',
  } as const;

  function seedPublic(
    db: DatabaseSync,
    id: string,
    choices: Partial<Record<string, string | number | boolean | null>>,
    state = 'cloudPublic',
  ) {
    seed(db, id, state, 'uploaded');
    db.prepare(
      `UPDATE photo_records SET public_location = ?, public_heading = ?, public_time = ?,
        public_device = ?, public_size = ?, published_at = 7 WHERE id = ?`,
    ).run(
      (choices.location as string | null | undefined) ?? null,
      choices.heading === undefined ? null : Number(choices.heading),
      (choices.time as string | null | undefined) ?? null,
      choices.device === undefined ? null : Number(choices.device),
      (choices.size as string | null | undefined) ?? null,
      id,
    );
  }

  it('makes public photos stricter where the blog is stricter and bumps updated_at', () => {
    const { db, exec } = setup();
    seedPublic(db, 'p', loose);
    const n = narrowOwnPublicPhotos(exec, { ids: ['p'], options: strict, ownerId: null, now: 900 });
    expect(n).toBe(1);
    expect(read(db, 'p')).toMatchObject({
      public_location: 'approx500m',
      public_heading: 0,
      public_time: 'date',
      public_device: 0,
      public_size: 'original',
      updated_at: 900,
      published_at: 7,
    });
  });

  it('never widens: stricter photos stay, and each field is decided on its own', () => {
    const { db, exec } = setup();
    seedPublic(db, 'strict', strict);
    seedPublic(db, 'mixed', { ...loose, location: 'approx500m', time: 'minute' });
    // The blog shows the exact location and the heading, but only the date.
    const options = { ...loose, time: 'date', device: false } as const;
    const n = narrowOwnPublicPhotos(exec, {
      ids: ['strict', 'mixed'],
      options,
      ownerId: null,
      now: 900,
    });
    expect(n).toBe(1);
    expect(read(db, 'strict')).toMatchObject({ ...pick(strict), updated_at: 0 });
    expect(read(db, 'mixed')).toMatchObject({
      public_location: 'approx500m',
      public_heading: 1,
      public_time: 'date',
      public_device: 0,
      public_size: 'original',
      updated_at: 900,
    });
  });

  it('leaves photos that are not public, other accounts and photos without choices alone', () => {
    const { db, exec } = setup();
    seedPublic(db, 'private', loose, 'cloudPrivate');
    seedPublic(db, 'theirs', loose);
    db.prepare("UPDATE photo_records SET owner_id = 'other' WHERE id = 'theirs'").run();
    seedPublic(db, 'hidden', {});
    seed(db, 'local', 'localOnly');
    const n = narrowOwnPublicPhotos(exec, {
      ids: ['private', 'theirs', 'hidden', 'local', 'missing'],
      options: strict,
      ownerId: 'me',
      now: 900,
    });
    expect(n).toBe(0);
    for (const id of ['private', 'theirs', 'hidden', 'local']) {
      expect(read(db, id)).toMatchObject({ updated_at: 0 });
    }
    // A photo without a location or time choice is not visible; setting them would show it.
    expect(read(db, 'hidden')).toMatchObject({ public_location: null, public_time: null });
  });

  it('is a no-op for photos the same publish just made public, and counts only the old ones', () => {
    const { db, exec } = setup();
    seed(db, 'new', 'localOnly');
    seedPublic(db, 'old', loose);
    changeOwnStorage(exec, {
      ids: ['new', 'old'],
      target: 'cloudPublic',
      zones: [],
      publicOptions: strict,
      now: 500,
      ownerId: null,
    });
    const n = narrowOwnPublicPhotos(exec, {
      ids: ['new', 'old'],
      options: strict,
      ownerId: null,
      now: 500,
    });
    expect(n).toBe(1);
    expect(read(db, 'new')).toMatchObject(pick(strict));
    // The old photo keeps its own display size: only the privacy choices are narrowed.
    expect(read(db, 'old')).toMatchObject(pick({ ...strict, size: 'original' }));
  });
});

function pick(o: {
  location: string;
  heading: boolean;
  time: string;
  device: boolean;
  size: string;
}) {
  return {
    public_location: o.location,
    public_heading: Number(o.heading),
    public_time: o.time,
    public_device: Number(o.device),
    public_size: o.size,
  };
}

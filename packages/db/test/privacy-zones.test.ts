import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  countPhotosInZone,
  deletePrivacyZoneQuery,
  insertPrivacyZoneQuery,
  listPrivacyZonesQuery,
  photosInsideZone,
  photosNearZoneQuery,
  privacyZoneByIdQuery,
  toPrivacyZone,
  updatePrivacyZoneQuery,
} from '../src';
import { builder, openMigrated, rows, run, seedPhoto, seedSource, syncDb } from './helpers';

const home = { lat: 34.05, lng: -118.25, radiusM: 500 };

const setup = () => {
  const db = openMigrated();
  seedSource(db);
  return db;
};

describe('privacy zone CRUD', () => {
  it('inserts, lists in creation order, updates and soft-deletes', () => {
    const db = setup();
    run(
      db,
      insertPrivacyZoneQuery(builder, {
        id: 'z2',
        name: '公司',
        kind: 'work',
        lat: 1,
        lng: 2,
        radiusM: 300,
        updatedAt: 10,
      }),
    );
    run(
      db,
      insertPrivacyZoneQuery(builder, {
        id: 'z1',
        name: '家',
        kind: 'home',
        lat: 3,
        lng: 4,
        radiusM: 500,
        updatedAt: 11,
      }),
    );
    run(
      db,
      insertPrivacyZoneQuery(builder, {
        id: 'z3',
        name: 'X',
        lat: 5,
        lng: 6,
        radiusM: 100,
        updatedAt: 12,
      }),
    );
    const ids = rows(db, listPrivacyZonesQuery(builder)).map((r) => r[0]);
    expect(ids).toEqual(['z1', 'z2', 'z3']);
    // Default kind.
    expect(
      db.prepare("SELECT kind, owner_id, deleted_at FROM privacy_zones WHERE id = 'z3'").get(),
    ).toEqual({ kind: 'other', owner_id: null, deleted_at: null });

    run(
      db,
      updatePrivacyZoneQuery(builder, { id: 'z1', patch: { radiusM: 800, name: '新家' }, now: 20 }),
    );
    expect(
      db
        .prepare("SELECT name, kind, radius_m, lat, updated_at FROM privacy_zones WHERE id = 'z1'")
        .get(),
    ).toEqual({ name: '新家', kind: 'home', radius_m: 800, lat: 3, updated_at: 20 });

    run(db, deletePrivacyZoneQuery(builder, { id: 'z2', now: 30 }));
    expect(
      db.prepare("SELECT deleted_at, updated_at FROM privacy_zones WHERE id = 'z2'").get(),
    ).toEqual({ deleted_at: 30, updated_at: 30 });
    expect(rows(db, listPrivacyZonesQuery(builder)).map((r) => r[0])).toEqual(['z1', 'z3']);
    expect(rows(db, privacyZoneByIdQuery(builder, 'z2'))).toEqual([]);
    expect(rows(db, privacyZoneByIdQuery(builder, 'z1'))).toHaveLength(1);
    // Updating a deleted zone does nothing.
    run(db, updatePrivacyZoneQuery(builder, { id: 'z2', patch: { name: 'back' }, now: 40 }));
    expect(db.prepare("SELECT name FROM privacy_zones WHERE id = 'z2'").get()).toEqual({
      name: '公司',
    });
  });

  it('maps a stored row to the pure rule input', () => {
    expect(toPrivacyZone({ lat: 1, lng: 2, radiusM: 3, ...{ name: 'x' } })).toEqual({
      lat: 1,
      lng: 2,
      radiusM: 3,
    });
  });
});

describe('photos inside a zone', () => {
  function seedAround(db: DatabaseSync) {
    seedPhoto(db, { id: 'center', lat: 34.05, lng: -118.25 });
    seedPhoto(db, { id: 'edgeIn', lat: 34.0544, lng: -118.25 }); // ~489 m north
    seedPhoto(db, { id: 'boxOnly', lat: 34.0544, lng: -118.2544 }); // in the box, outside the circle
    seedPhoto(db, { id: 'far', lat: 35.68, lng: 139.76 });
    seedPhoto(db, { id: 'noGps' });
    seedPhoto(db, { id: 'deleted', lat: 34.05, lng: -118.25, deletedAt: 5 });
    // Original far away, corrected into the zone: the effective position counts.
    seedPhoto(db, {
      id: 'corrected',
      lat: 35.68,
      lng: 139.76,
      correctedLat: 34.0501,
      correctedLng: -118.2499,
    });
    // Original in the zone, corrected away.
    seedPhoto(db, {
      id: 'movedOut',
      lat: 34.05,
      lng: -118.25,
      correctedLat: 35,
      correctedLng: 139,
    });
  }

  it('counts by effective position with the exact distance test, not just the box', () => {
    const db = setup();
    seedAround(db);
    const near = rows(db, photosNearZoneQuery(builder, home))
      .map((r) => r[0] as string)
      .sort();
    expect(near).toEqual(['boxOnly', 'center', 'corrected', 'edgeIn']);
    const inside = photosInsideZone(
      rows(db, photosNearZoneQuery(builder, home)).map(([id, lat, lng]) => ({
        id: id as string,
        lat: lat as number,
        lng: lng as number,
      })),
      home,
    );
    expect(inside.map((r) => r.id).sort()).toEqual(['center', 'corrected', 'edgeIn']);
    expect(countPhotosInZone(syncDb(db), home)).toBe(3);
  });

  it('counts none when nothing is near, and handles a zone at the antimeridian', () => {
    const db = setup();
    seedPhoto(db, { id: 'east', lat: 10, lng: 179.9995 });
    seedPhoto(db, { id: 'west', lat: 10, lng: -179.9995 });
    seedPhoto(db, { id: 'elsewhere', lat: 10, lng: 0 });
    expect(countPhotosInZone(syncDb(db), { lat: 10, lng: 180, radiusM: 500 })).toBe(2);
    expect(countPhotosInZone(syncDb(db), { lat: -50, lng: 20, radiusM: 500 })).toBe(0);
  });
});

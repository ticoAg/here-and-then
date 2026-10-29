import { describe, expect, it } from 'vitest';
import { blogPhotoRefs, existingPhotoIds, loadBlogSource } from '../src';
import { openMigrated, seedPhoto, seedSource, syncDb } from './helpers';

function setup() {
  const db = openMigrated();
  seedSource(db);
  db.prepare(
    "INSERT INTO trips (id, name, start_at, end_at, status, updated_at) VALUES ('t1', 'Sichuan', 1000, 9000, 'ended', 0)",
  ).run();
  db.prepare(
    "INSERT INTO trips (id, name, status, updated_at, deleted_at) VALUES ('gone', 'Gone', 'ended', 0, 5)",
  ).run();
  db.prepare(
    `INSERT INTO pois (id, provider, provider_id, lat, lng, type, names, updated_at)
     VALUES ('poi1', 'osm', 'node/100', 30.07, 101.8, 'natural', '{"en":"Zheduo Pass","zh-Hans":"折多山"}', 0)`,
  ).run();
  db.prepare(
    `INSERT INTO pois (id, provider, provider_id, lat, lng, names, updated_at)
     VALUES ('poi2', 'custom', 'poi2', 30.0, 101.0, '{"en":"My camp"}', 0)`,
  ).run();
  const event = db.prepare(
    `INSERT INTO events (id, trip_id, poi_id, start_at, end_at, center_lat, center_lng, order_index, day, updated_at, deleted_at)
     VALUES (?, 't1', ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  );
  event.run('e2', 'poi2', 3000, 3500, null, null, 1, 1, null);
  event.run('e1', 'poi1', 1000, 2000, 30.07, 101.8, 0, 1, null);
  event.run('e3', null, 4000, 4500, 31, 102, 2, 2, null);
  event.run('e-del', null, 5000, 5500, 31, 102, 3, 2, 1);
  return db;
}

describe('loadBlogSource', () => {
  it('returns null for a missing or deleted trip', () => {
    const db = setup();
    expect(loadBlogSource(syncDb(db), 'nope')).toBeNull();
    expect(loadBlogSource(syncDb(db), 'gone')).toBeNull();
  });

  it('reads the trip, its events in route order with their places', () => {
    const source = loadBlogSource(syncDb(setup()), 't1')!;
    expect(source.trip).toEqual({ name: 'Sichuan', startAt: 1000, endAt: 9000 });
    expect(source.events.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(source.events[0]).toEqual({
      id: 'e1',
      poiId: 'poi1',
      place: {
        provider: 'osm',
        providerId: 'node/100',
        names: { en: 'Zheduo Pass', 'zh-Hans': '折多山' },
        kind: 'natural',
        lat: 30.07,
        lng: 101.8,
      },
      startAt: 1000,
      endAt: 2000,
      center: { lat: 30.07, lng: 101.8 },
      orderIndex: 0,
      day: 1,
    });
    expect(source.events[1]).toMatchObject({
      poiId: 'poi2',
      place: { provider: 'custom', providerId: 'poi2', kind: null },
      center: null,
    });
    expect(source.events[2]).toMatchObject({ poiId: null, place: null, day: 2 });
  });

  it('reads the photos with their effective position and heading', () => {
    const db = setup();
    seedPhoto(db, { id: 'p1', lat: 1, lng: 2, heading: 10, takenAt: 2000 });
    seedPhoto(db, {
      id: 'p2',
      lat: 1,
      lng: 2,
      correctedLat: 3,
      correctedLng: 4,
      heading: 10,
      correctedHeading: 200,
      placeName: 'Old Town',
      takenAt: 1500,
    });
    seedPhoto(db, { id: 'p3', takenAt: null });
    seedPhoto(db, { id: 'other', takenAt: 1 });
    seedPhoto(db, { id: 'deleted', takenAt: 1, deletedAt: 9 });
    db.prepare(
      "UPDATE photo_records SET trip_id = 't1' WHERE id IN ('p1','p2','p3','deleted')",
    ).run();
    db.prepare("UPDATE photo_records SET event_id = 'e1', poi_id = 'poi1' WHERE id = 'p1'").run();
    const photos = loadBlogSource(syncDb(db), 't1')!.photos;
    expect(photos.map((p) => p.id)).toEqual(['p3', 'p2', 'p1']);
    expect(photos[1]).toMatchObject({
      lat: 3,
      lng: 4,
      positionCorrected: true,
      headingDeg: 200,
      placeName: 'Old Town',
      eventId: null,
    });
    expect(photos[2]).toMatchObject({
      lat: 1,
      lng: 2,
      positionCorrected: false,
      headingDeg: 10,
      eventId: 'e1',
      poiId: 'poi1',
    });
    expect(photos[0]).toMatchObject({ lat: null, lng: null, headingDeg: null });
  });

  it('reads notes in time order with the text of a voice note taken from its transcript', () => {
    const db = setup();
    const note = db.prepare(
      `INSERT INTO notes (id, kind, body, transcript, check_in, on_site, trip_id, event_id, lat, lng, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, 't1', ?, ?, ?, ?, 0, ?)`,
    );
    note.run('n2', 'voice', null, 'The lake is blue.', 0, 0, 'e1', 30, 101, 2000, null);
    note.run('n1', 'text', 'Hello', null, 1, 1, 'e1', null, null, 1500, null);
    note.run('n3', 'video', null, null, 0, 0, null, null, null, 2500, null);
    note.run('n4', 'text', 'gone', null, 0, 0, null, null, null, 2600, 1);
    const notes = loadBlogSource(syncDb(db), 't1')!.notes;
    expect(notes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
    expect(notes[0]).toMatchObject({ text: 'Hello', checkIn: true, onSite: true, eventId: 'e1' });
    expect(notes[1]).toMatchObject({ kind: 'voice', text: 'The lake is blue.', lat: 30, lng: 101 });
    expect(notes[2]).toMatchObject({ kind: 'video', text: null });
  });
});

describe('blogPhotoRefs and existingPhotoIds', () => {
  it('finds source references of photos that still exist', () => {
    const db = setup();
    seedPhoto(db, { id: 'a', sourceId: 'vol:1' });
    seedPhoto(db, { id: 'b', status: 'missing' });
    seedPhoto(db, { id: 'c', deletedAt: 5 });
    const sync = syncDb(db);
    const refs = blogPhotoRefs(sync, ['a', 'b', 'c', 'nope', 'a']);
    expect(refs.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(refs.find((r) => r.id === 'a')).toEqual({
      id: 'a',
      sourceKind: 'mediastore',
      sourceId: 'vol:1',
      sourceStatus: 'available',
    });
    expect(refs.find((r) => r.id === 'b')?.sourceStatus).toBe('missing');
    expect(existingPhotoIds(sync, ['a', 'b', 'c', 'nope'])).toEqual(new Set(['a', 'b']));
    expect(blogPhotoRefs(sync, [])).toEqual([]);
  });

  it('works with more ids than one query takes', () => {
    const db = setup();
    seedPhoto(db, { id: 'x' });
    const ids = ['x', ...Array.from({ length: 1000 }, (_, i) => `n${i}`)];
    expect(existingPhotoIds(syncDb(db), ids)).toEqual(new Set(['x']));
  });
});

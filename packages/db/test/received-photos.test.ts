import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  RECEIVED_PHOTO_CHUNK_SIZE,
  deleteReceivedPhotos,
  deleteReceivedSession,
  insertReceivedPhotos,
  deleteReceivedPhotosQuery,
  insertReceivedPhotosQuery,
  markSavedToLibraryQuery,
  receivedItemIdsQuery,
  receivedPhotoCountQuery,
  receivedPhotoPathsQuery,
  receivedPhotoQuery,
  receivedPhotosOfSessionQuery,
  receivedPhotosQuery,
  receivedSessionsQuery,
  settingsFromRows,
  writeSettingQuery,
  type NewReceivedPhoto,
} from '../src';
import { all, builder, openMigrated, rows, run, seedPhoto, seedSource, syncDb } from './helpers';

const SID_A = 'AAECAwQFBgcICQoLDA0ODw';
const SID_B = 'AAECAwQFBgcICQoLDA0ODg';

const photo = (id: string, patch: Partial<NewReceivedPhoto> = {}): NewReceivedPhoto => ({
  id,
  sessionId: SID_A,
  itemId: `item-${id}`,
  senderName: 'Ada',
  receivedAt: 1_000,
  filePath: `p2p/${SID_A}/${id}.jpg`,
  originalName: `IMG_${id}.jpg`,
  width: 2048,
  height: 1536,
  bytes: 500_000,
  mime: 'image/jpeg',
  takenAt: 100,
  takenOffsetMin: 540,
  lat: 35.68,
  lng: 139.76,
  headingDeg: 90,
  savedToLibraryAt: null,
  ...patch,
});

// `all` reads rows by the SQL column names.
const ids = (db: DatabaseSync, q: Parameters<typeof all>[1]) =>
  all(db, q).map((r) => (r as { id: string }).id);

const insert = (db: DatabaseSync, ...list: NewReceivedPhoto[]) =>
  run(db, insertReceivedPhotosQuery(builder, list));

describe('received_photos', () => {
  it('stores a photo with everything the sender chose to send', () => {
    const db = openMigrated();
    insert(db, photo('a'));
    const [row] = all(db, receivedPhotoQuery(builder, 'a'));
    expect(row).toMatchObject({
      id: 'a',
      session_id: SID_A,
      item_id: 'item-a',
      sender_name: 'Ada',
      file_path: `p2p/${SID_A}/a.jpg`,
      width: 2048,
      mime: 'image/jpeg',
      lat: 35.68,
      lng: 139.76,
      heading_deg: 90,
      taken_offset_min: 540,
      saved_to_library_at: null,
    });
  });

  it('keeps position, heading and time null when the sender sent none', () => {
    const db = openMigrated();
    insert(
      db,
      photo('a', {
        lat: null,
        lng: null,
        headingDeg: null,
        takenAt: null,
        takenOffsetMin: null,
        originalName: null,
      }),
    );
    expect(all(db, receivedPhotoQuery(builder, 'a'))[0]).toMatchObject({
      lat: null,
      lng: null,
      heading_deg: null,
      taken_at: null,
      original_name: null,
    });
  });

  it('stores a photo once per (session, item) when a download repeats', () => {
    const db = openMigrated();
    insert(db, photo('a'));
    insert(db, photo('a2', { itemId: 'item-a', senderName: 'Someone else' }));
    expect(rows(db, receivedPhotoCountQuery(builder))).toEqual([[1]]);
    expect(all(db, receivedPhotoQuery(builder, 'a2'))).toEqual([]);
    // The same item id in another session is another photo.
    insert(db, photo('b', { sessionId: SID_B, itemId: 'item-a' }));
    expect(rows(db, receivedPhotoCountQuery(builder))).toEqual([[2]]);
  });

  it('inserts a full chunk within the variable limit', () => {
    const db = openMigrated();
    const chunk = Array.from({ length: RECEIVED_PHOTO_CHUNK_SIZE }, (_, i) => photo(`p${i}`));
    const { params } = insertReceivedPhotosQuery(builder, chunk).toSQL();
    expect(params.length).toBeLessThan(999);
    run(db, insertReceivedPhotosQuery(builder, chunk));
    expect(rows(db, receivedPhotoCountQuery(builder))).toEqual([[RECEIVED_PHOTO_CHUNK_SIZE]]);
  });

  it('lists newest received first', () => {
    const db = openMigrated();
    insert(
      db,
      photo('a', { receivedAt: 1 }),
      photo('b', { receivedAt: 3 }),
      photo('c', { receivedAt: 2 }),
    );
    expect(ids(db, receivedPhotosQuery(builder))).toEqual(['b', 'c', 'a']);
  });

  it('lists one share in the order the photos were taken, undated last', () => {
    const db = openMigrated();
    insert(
      db,
      photo('late', { takenAt: 300 }),
      photo('none', { takenAt: null }),
      photo('early', { takenAt: 100 }),
      photo('other', { sessionId: SID_B, takenAt: 1 }),
    );
    expect(ids(db, receivedPhotosOfSessionQuery(builder, SID_A))).toEqual([
      'early',
      'late',
      'none',
    ]);
  });

  it('summarizes shares for the list', () => {
    const db = openMigrated();
    insert(
      db,
      photo('a', { receivedAt: 10, bytes: 100 }),
      photo('b', { receivedAt: 20, bytes: 250 }),
      photo('c', { sessionId: SID_B, senderName: 'Grace', receivedAt: 30, bytes: 7 }),
    );
    expect(rows(db, receivedSessionsQuery(builder))).toEqual([
      [SID_B, 'Grace', 30, 1, 7],
      [SID_A, 'Ada', 20, 2, 350],
    ]);
  });

  it('lists the item ids already stored, to resume', () => {
    const db = openMigrated();
    insert(db, photo('a'), photo('b'), photo('c', { sessionId: SID_B }));
    expect(
      rows(db, receivedItemIdsQuery(builder, SID_A))
        .map((r) => r[0])
        .sort(),
    ).toEqual(['item-a', 'item-b']);
  });

  it('remembers that a photo was saved to the library', () => {
    const db = openMigrated();
    insert(db, photo('a'));
    run(db, markSavedToLibraryQuery(builder, 'a', 5_000));
    expect(all(db, receivedPhotoQuery(builder, 'a'))[0]).toMatchObject({
      saved_to_library_at: 5_000,
    });
  });

  it('deletes rows and hands back the files to remove', () => {
    const raw = openMigrated();
    insert(raw, photo('a'), photo('b'), photo('c'));
    expect(rows(raw, receivedPhotoPathsQuery(builder, ['a', 'b']))).toEqual([
      ['a', `p2p/${SID_A}/a.jpg`],
      ['b', `p2p/${SID_A}/b.jpg`],
    ]);
    run(raw, deleteReceivedPhotosQuery(builder, ['a', 'b']));
    expect(rows(raw, receivedPhotoCountQuery(builder))).toEqual([[1]]);
  });

  it('never touches the photo index', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p', lat: 1, lng: 2 });
    insert(db, photo('a'));
    expect(db.prepare('SELECT count(*) AS n FROM photo_records').get()).toEqual({ n: 1 });
    run(db, deleteReceivedPhotosQuery(builder, ['a']));
    expect(db.prepare('SELECT count(*) AS n FROM photo_records').get()).toEqual({ n: 1 });
  });
});

describe('p2pNickname setting', () => {
  it('is unset by default and round-trips', () => {
    expect(DEFAULT_SETTINGS.p2pNickname).toBeNull();
    expect(settingsFromRows([{ key: 'p2pNickname', value: '"Ada\'s Pixel"' }]).p2pNickname).toBe(
      "Ada's Pixel",
    );
    expect(settingsFromRows([{ key: 'p2pNickname', value: '5' }]).p2pNickname).toBeNull();
    const db = openMigrated();
    run(db, writeSettingQuery(builder, 'p2pNickname', 'Ada', 1));
    expect(db.prepare("SELECT value FROM app_settings WHERE key = 'p2pNickname'").get()).toEqual({
      value: '"Ada"',
    });
  });
});

describe('sync helpers', () => {
  it('insert, delete and session delete run on a real drizzle database', () => {
    const raw = openMigrated();
    const db = syncDb(raw);
    insertReceivedPhotos(db, [photo('a'), photo('b'), photo('c', { sessionId: SID_B })]);
    expect(raw.prepare('SELECT count(*) AS n FROM received_photos').get()).toEqual({ n: 3 });
    expect(deleteReceivedPhotos(db, ['a'])).toEqual([`p2p/${SID_A}/a.jpg`]);
    expect(deleteReceivedSession(db, SID_A)).toEqual([`p2p/${SID_A}/b.jpg`]);
    expect(raw.prepare('SELECT id FROM received_photos').all()).toEqual([{ id: 'c' }]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  clampPublishedAt,
  lwwWinner,
  SYNC_MAX_CLOCK_SKEW_MS,
  parseSyncBlogRow,
  parseSyncPhotoRow,
  parseSyncPrivacyZoneRow,
  SYNC_BLOG_DOC_MAX_BYTES,
  type SyncBlogRow,
  type SyncPhotoRow,
  type SyncPrivacyZoneRow,
} from '../src';

const photo = (patch: Partial<SyncPhotoRow> = {}): SyncPhotoRow => ({
  id: 'p1',
  lat: 35.6,
  lng: 139.7,
  headingDeg: 90,
  takenAt: 1_760_000_000_000,
  takenOffsetMin: 540,
  make: 'Google',
  model: 'Pixel',
  focalLengthMm: 6.9,
  width: 4000,
  height: 3000,
  orientation: 1,
  correctedLat: null,
  correctedLng: null,
  correctedHeadingDeg: null,
  correctedPlaceName: null,
  headingReviewed: false,
  storageState: 'cloudPrivate',
  replicaState: 'pendingUpload',
  replicaQuality: 'original',
  replicaBytes: null,
  publicLocation: null,
  publicHeading: null,
  publicTime: null,
  publicDevice: null,
  publicSize: null,
  publishedAt: null,
  updatedAt: 100,
  deletedAt: null,
  ...patch,
});

describe('lwwWinner', () => {
  it('lets the later updatedAt win', () => {
    expect(lwwWinner({ updatedAt: 2, deletedAt: null }, { updatedAt: 1, deletedAt: null })).toBe(
      'local',
    );
    expect(lwwWinner({ updatedAt: 1, deletedAt: null }, { updatedAt: 2, deletedAt: null })).toBe(
      'remote',
    );
  });

  it('breaks ties the same way on both sides: a deletion wins, then the larger canonical row', () => {
    const live = photo({ updatedAt: 5 });
    const dead = photo({ updatedAt: 5, deletedAt: 5 });
    expect(lwwWinner(live, dead)).toBe('remote');
    expect(lwwWinner(dead, live)).toBe('local');

    const a = photo({ updatedAt: 5, model: 'A' });
    const b = photo({ updatedAt: 5, model: 'B' });
    // Whatever side holds `b`, `b` survives.
    expect(lwwWinner(a, b)).toBe('remote');
    expect(lwwWinner(b, a)).toBe('local');
  });

  it('ignores key order and treats identical rows as nothing to do', () => {
    const a = photo();
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as SyncPhotoRow;
    expect(lwwWinner(a, reordered)).toBe('remote');
    expect(lwwWinner(reordered, a)).toBe('remote');
  });
});

describe('parseSyncPhotoRow', () => {
  it('accepts a complete row and returns it', () => {
    expect(parseSyncPhotoRow(photo())).toEqual(photo());
  });

  it('rejects missing fields, wrong types, unknown enum values and bad coordinates', () => {
    expect(parseSyncPhotoRow({ ...photo(), make: undefined })).toBeNull();
    expect(parseSyncPhotoRow(photo({ storageState: 'nope' as never }))).toBeNull();
    expect(parseSyncPhotoRow(photo({ lat: 91 }))).toBeNull();
    expect(parseSyncPhotoRow(photo({ lat: null }))).toBeNull(); // half a pair
    expect(parseSyncPhotoRow(photo({ updatedAt: 1.5 }))).toBeNull();
    expect(parseSyncPhotoRow(photo({ id: '' }))).toBeNull();
    expect(parseSyncPhotoRow(null)).toBeNull();
    expect(parseSyncPhotoRow([])).toBeNull();
  });

  it('drops fields that must not leave the device', () => {
    const parsed = parseSyncPhotoRow({ ...photo(), sourceId: 'x', fingerprint: 'y', tripId: 't' });
    expect(parsed).toEqual(photo());
    expect(parsed).not.toHaveProperty('sourceId');
  });
});

describe('parseSyncPhotoRow bounds', () => {
  const ok = (patch: Record<string, unknown>) =>
    parseSyncPhotoRow({ ...photo(), ...patch }) !== null;

  it('bounds every number to what a Date, a column and the real world can hold', () => {
    expect(ok({ takenAt: 8.64e15 })).toBe(true);
    expect(ok({ takenAt: -8.64e15 })).toBe(true);
    expect(ok({ takenAt: 8.64e15 + 1 })).toBe(false);
    expect(ok({ takenAt: 1e17 })).toBe(false);
    expect(ok({ takenAt: 1e300 })).toBe(false);
    expect(ok({ takenOffsetMin: 1440 })).toBe(true);
    expect(ok({ takenOffsetMin: -1440 })).toBe(true);
    expect(ok({ takenOffsetMin: 1441 })).toBe(false);
    expect(ok({ takenOffsetMin: 1e15 })).toBe(false);
    for (const key of ['width', 'height', 'replicaBytes']) {
      expect(ok({ [key]: 0 })).toBe(true);
      expect(ok({ [key]: -1 })).toBe(false);
      expect(ok({ [key]: 2 ** 53 })).toBe(false);
      expect(ok({ [key]: 1e300 })).toBe(false);
    }
    expect(ok({ orientation: 70_000 })).toBe(false);
    expect(ok({ headingDeg: 361 })).toBe(false);
    expect(ok({ headingDeg: 1e9 })).toBe(false);
    expect(ok({ correctedHeadingDeg: -1e9 })).toBe(false);
    expect(ok({ focalLengthMm: -1 })).toBe(false);
    expect(ok({ focalLengthMm: 1e12 })).toBe(false);
    expect(ok({ updatedAt: 1e300 })).toBe(false);
    expect(ok({ updatedAt: 2 ** 53 })).toBe(false);
    expect(ok({ deletedAt: 9e15 })).toBe(false);
    expect(ok({ publishedAt: 9e15 })).toBe(false);
    expect(ok({ lng: 180.5, lat: 0 })).toBe(false);
  });

  it('bounds the free text', () => {
    expect(ok({ make: 'x'.repeat(256) })).toBe(true);
    expect(ok({ make: 'x'.repeat(257) })).toBe(false);
    expect(ok({ model: 'x'.repeat(257) })).toBe(false);
    expect(ok({ correctedPlaceName: 'x'.repeat(512) })).toBe(true);
    expect(ok({ correctedPlaceName: 'x'.repeat(513) })).toBe(false);
  });
});

describe('parseSyncPrivacyZoneRow', () => {
  const zone = (patch: Partial<SyncPrivacyZoneRow> = {}): SyncPrivacyZoneRow => ({
    id: 'z1',
    name: '家',
    kind: 'home',
    lat: 34.05,
    lng: -118.25,
    radiusM: 500,
    updatedAt: 10,
    deletedAt: null,
    ...patch,
  });

  it('accepts a zone and rejects bad ones', () => {
    expect(parseSyncPrivacyZoneRow(zone())).toEqual(zone());
    expect(parseSyncPrivacyZoneRow(zone({ kind: 'x' as never }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ radiusM: 10 }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ radiusM: 10_000 }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ lng: 200 }))).toBeNull();
    expect(parseSyncPrivacyZoneRow({ ...zone(), name: undefined })).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ name: 'x'.repeat(81) }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ updatedAt: 1e300 }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ updatedAt: 9e15 }))).toBeNull();
    expect(parseSyncPrivacyZoneRow(zone({ deletedAt: 9e15 }))).toBeNull();
  });
});

describe('parseSyncBlogRow', () => {
  const blog = (patch: Partial<SyncBlogRow> = {}): SyncBlogRow => ({
    id: 'b1',
    title: 'Three days in Daocheng',
    coverPhotoId: 'p1',
    tripSummary: {
      startAt: 1_760_000_000_000,
      endAt: 1_760_200_000_000,
      offsetMin: 480,
      distanceM: 786_000,
      originName: 'Chengdu',
      destinationName: 'Yading',
    },
    doc: { type: 'doc', content: [{ type: 'daySection', attrs: { day: 1 }, content: [] }] },
    generatedAt: 1_760_300_000_000,
    storageState: 'cloudPublic',
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    publicSize: 'long2048',
    publishedAt: 1_760_400_000_000,
    updatedAt: 1_760_400_000_000,
    deletedAt: null,
    ...patch,
  });

  it('accepts a blog row as it is and keeps the document untouched', () => {
    expect(parseSyncBlogRow(blog())).toEqual(blog());
    expect(parseSyncBlogRow(blog({ coverPhotoId: null, generatedAt: null }))).not.toBeNull();
  });

  it('rejects a missing or mistyped field, extra fields are dropped', () => {
    expect(parseSyncBlogRow({ ...blog(), title: undefined })).toBeNull();
    expect(parseSyncBlogRow(blog({ storageState: 'x' as never }))).toBeNull();
    expect(parseSyncBlogRow(blog({ title: 'x'.repeat(201) }))).toBeNull();
    expect(parseSyncBlogRow(blog({ id: 'a/b' }))).toBeNull();
    expect(parseSyncBlogRow(blog({ coverPhotoId: 'a b' }))).toBeNull();
    expect(parseSyncBlogRow(blog({ updatedAt: 1e300 }))).toBeNull();
    expect(parseSyncBlogRow(blog({ publicHeading: 'yes' as never }))).toBeNull();
    expect(parseSyncBlogRow({ ...blog(), tripId: 'trip-1' })).toEqual(blog());
  });

  it('bounds the trip summary', () => {
    const summary = blog().tripSummary;
    expect(parseSyncBlogRow(blog({ tripSummary: { ...summary, distanceM: -1 } }))).toBeNull();
    expect(parseSyncBlogRow(blog({ tripSummary: { ...summary, offsetMin: 5000 } }))).toBeNull();
    expect(
      parseSyncBlogRow(blog({ tripSummary: { ...summary, originName: 'x'.repeat(201) } })),
    ).toBeNull();
    expect(parseSyncBlogRow({ ...blog(), tripSummary: null })).toBeNull();
  });

  it('bounds the document: shape, days and size', () => {
    expect(parseSyncBlogRow({ ...blog(), doc: { type: 'paragraph', content: [] } })).toBeNull();
    expect(parseSyncBlogRow({ ...blog(), doc: { type: 'doc' } })).toBeNull();
    expect(parseSyncBlogRow({ ...blog(), doc: [] })).toBeNull();
    const days = Array.from({ length: 101 }, () => ({ type: 'daySection' }));
    expect(parseSyncBlogRow({ ...blog(), doc: { type: 'doc', content: days } })).toBeNull();
    const huge = {
      type: 'doc',
      content: [{ type: 'x', text: 'a'.repeat(SYNC_BLOG_DOC_MAX_BYTES) }],
    };
    expect(parseSyncBlogRow({ ...blog(), doc: huge })).toBeNull();
  });
});

describe('clampPublishedAt', () => {
  const now = 1_760_000_000_000;
  it('keeps a publish time that is not ahead of the allowed skew', () => {
    expect(clampPublishedAt(null, now)).toBeNull();
    expect(clampPublishedAt(now - 86_400_000, now)).toBe(now - 86_400_000);
    expect(clampPublishedAt(now + SYNC_MAX_CLOCK_SKEW_MS, now)).toBe(now + SYNC_MAX_CLOCK_SKEW_MS);
  });
  it('cuts a time further ahead down to now plus the skew', () => {
    expect(clampPublishedAt(now + SYNC_MAX_CLOCK_SKEW_MS + 1, now)).toBe(
      now + SYNC_MAX_CLOCK_SKEW_MS,
    );
    expect(clampPublishedAt(Date.UTC(2099, 0, 1), now)).toBe(now + SYNC_MAX_CLOCK_SKEW_MS);
  });
});

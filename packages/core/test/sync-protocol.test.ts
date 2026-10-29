import { describe, expect, it } from 'vitest';
import {
  lwwWinner,
  parseSyncPhotoRow,
  parseSyncPrivacyZoneRow,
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
  });
});

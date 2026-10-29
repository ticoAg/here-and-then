import { describe, expect, it } from 'vitest';
import { parseSyncPhotoRow, parseSyncPrivacyZoneRow } from '@hereandthen/core';
import { photoByIdQuery, toSyncPhotoRow, toSyncPrivacyZoneRow } from '../src';
import { builder, openMigrated, seedPhoto, seedSource } from './helpers';

describe('wire mappers', () => {
  it('maps a photo record to exactly the wire fields, and the result passes validation', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, {
      id: 'p',
      lat: 35.6,
      lng: 139.7,
      heading: 90,
      takenAt: 1_700_000_000_000,
      fingerprint: 'secret:1',
    });
    const stored = db.prepare('SELECT * FROM photo_records WHERE id = ?').get('p') as Record<
      string,
      unknown
    >;
    // node:sqlite returns snake_case columns; build the camelCase row the app gets from drizzle.
    const camel = Object.fromEntries(
      Object.entries(stored).map(([k, v]) => [
        k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase()),
        v,
      ]),
    );
    const record = { ...camel, headingReviewed: false } as unknown as Parameters<
      typeof toSyncPhotoRow
    >[0];
    const row = toSyncPhotoRow(record);
    expect(parseSyncPhotoRow(row)).toEqual(row);
    expect(row).toMatchObject({
      id: 'p',
      lat: 35.6,
      headingDeg: 90,
      storageState: 'localOnly',
      replicaState: 'none',
    });
    for (const forbidden of [
      'sourceId',
      'sourceKind',
      'dataSourceId',
      'fingerprint',
      'tripId',
      'poiId',
      'eventId',
      'ownerId',
      'replicaError',
      'replicaAttempts',
      'sourceStatus',
    ]) {
      expect(row).not.toHaveProperty(forbidden);
    }
    void photoByIdQuery(builder, 'p');
  });

  it('maps a privacy zone', () => {
    const row = toSyncPrivacyZoneRow({
      id: 'z',
      name: '家',
      kind: 'home',
      lat: 1,
      lng: 2,
      radiusM: 500,
      ownerId: 'u',
      updatedAt: 3,
      deletedAt: null,
    });
    expect(row).toEqual({
      id: 'z',
      name: '家',
      kind: 'home',
      lat: 1,
      lng: 2,
      radiusM: 500,
      updatedAt: 3,
      deletedAt: null,
    });
    expect(parseSyncPrivacyZoneRow(row)).toEqual(row);
  });
});

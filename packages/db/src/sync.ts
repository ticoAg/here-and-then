import type { SyncPhotoRow, SyncPrivacyZoneRow } from '@hereandthen/core';
import type { PrivacyZoneRow } from './schema';
import { photoRecords } from './schema';

// Rows to and from the wire (`SyncPhotoRow` / `SyncPrivacyZoneRow` of @hereandthen/core). The
// wire types list the only fields that may leave the device; these mappers copy exactly those and
// nothing else. Source references, trip / event / POI links, and the local bookkeeping
// (`replica_error`, `replica_attempts`) never appear here. The sync engine adds its push and
// pull queries to this file.

export type PhotoRecordRow = typeof photoRecords.$inferSelect;

export function toSyncPhotoRow(r: PhotoRecordRow): SyncPhotoRow {
  return {
    id: r.id,
    lat: r.lat,
    lng: r.lng,
    headingDeg: r.headingDeg,
    takenAt: r.takenAt,
    takenOffsetMin: r.takenOffsetMin,
    make: r.make,
    model: r.model,
    focalLengthMm: r.focalLengthMm,
    width: r.width,
    height: r.height,
    orientation: r.orientation,
    correctedLat: r.correctedLat,
    correctedLng: r.correctedLng,
    correctedHeadingDeg: r.correctedHeadingDeg,
    correctedPlaceName: r.correctedPlaceName,
    headingReviewed: r.headingReviewed,
    storageState: r.storageState,
    replicaState: r.replicaState,
    replicaQuality: r.replicaQuality,
    replicaBytes: r.replicaBytes,
    publicLocation: r.publicLocation,
    publicHeading: r.publicHeading,
    publicTime: r.publicTime,
    publicDevice: r.publicDevice,
    publicSize: r.publicSize,
    publishedAt: r.publishedAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  };
}

export function toSyncPrivacyZoneRow(r: PrivacyZoneRow): SyncPrivacyZoneRow {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    lat: r.lat,
    lng: r.lng,
    radiusM: r.radiusM,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  };
}

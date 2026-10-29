import type { SyncPhotoRow, SyncPrivacyZoneRow } from '@hereandthen/core';

import type { CloudPhotoRow, PrivacyZoneRow } from '../db';

// Rows of the Cloud tables to and from the wire types of @hereandthen/core.

export function toSyncPhoto(r: CloudPhotoRow): SyncPhotoRow {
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

export function toSyncZone(r: PrivacyZoneRow): SyncPrivacyZoneRow {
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

/** Both rows have exactly the same field values. */
export function sameRow<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  return keys.every((k) => a[k] === b[k]);
}

/** Ids come from the app (UUIDv7); they end up in R2 keys, so only plain characters are allowed. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const isValidId = (id: string) => ID_PATTERN.test(id);

/** Key of a photo's replica in the `PHOTOS` bucket. */
export const blobKeyFor = (ownerId: string, photoId: string) => `${ownerId}/${photoId}`;

/** Largest replica accepted (the Workers request body limit on the standard plans). */
export const REPLICA_MAX_BYTES = 100 * 1024 * 1024;

/** Any image type: originals can be JPEG, HEIC, PNG, WebP, DNG ... The type is only stored. */
const IMAGE_TYPE_PATTERN = /^image\/[a-z0-9][a-z0-9.+-]{0,63}$/;
export const isReplicaContentType = (value: unknown): value is string =>
  typeof value === 'string' && IMAGE_TYPE_PATTERN.test(value);

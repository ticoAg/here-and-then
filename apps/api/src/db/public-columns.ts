import { computePublicFields, type PrivacyZone, type PublicFields } from '@hereandthen/core';
import type { CloudPhotoRow } from './schema';

/** The `pub_*` columns for a `PublicFields`. */
export function toPublicColumns(f: PublicFields) {
  return {
    pubVisible: f.visible,
    pubLat: f.lat,
    pubLng: f.lng,
    pubApprox: f.approx,
    pubHeadingDeg: f.headingDeg,
    pubTakenAt: f.takenAt,
    pubTakenOffsetMin: f.takenOffsetMin,
    pubTakenDate: f.takenDate,
    pubMake: f.make,
    pubModel: f.model,
    pubFocalLengthMm: f.focalLengthMm,
  };
}

/**
 * The `pub_*` columns of a stored photo for the owner's current (not deleted) zones. A deleted
 * photo is never visible. Use it when a photo is written, when the owner's zones change (for all
 * of the owner's public photos), and when serving a public photo to check it again.
 */
export function publicColumnsFor(
  photo: Pick<
    CloudPhotoRow,
    | 'storageState'
    | 'replicaState'
    | 'lat'
    | 'lng'
    | 'correctedLat'
    | 'correctedLng'
    | 'headingDeg'
    | 'correctedHeadingDeg'
    | 'takenAt'
    | 'takenOffsetMin'
    | 'make'
    | 'model'
    | 'focalLengthMm'
    | 'publicLocation'
    | 'publicHeading'
    | 'publicTime'
    | 'publicDevice'
    | 'deletedAt'
  >,
  zones: readonly PrivacyZone[],
) {
  const fields = photo.deletedAt === null ? computePublicFields(photo, zones) : null;
  return toPublicColumns(
    fields ?? {
      visible: false,
      lat: null,
      lng: null,
      approx: false,
      headingDeg: null,
      takenAt: null,
      takenOffsetMin: null,
      takenDate: null,
      make: null,
      model: null,
      focalLengthMm: null,
    },
  );
}

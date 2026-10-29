import type { PrivacyZone } from '@hereandthen/core';

import {
  cloudPhotos,
  createDb,
  privacyZones,
  publicColumnsFor,
  type NewCloudPhoto,
} from '../src/db';
import type { Bindings } from '../src/index';

type Env = Pick<Bindings, 'DB'>;

/** The taken-at of the fixture photos: 2026-10-28 03:15:59 UTC, 12:15 in Tokyo (UTC+9). */
export const TAKEN_AT = Date.UTC(2026, 9, 28, 3, 15, 59);

/** A photo that is on the public map: exact position, date only, direction shown, device hidden. */
export function basePhoto(ownerId: string, id: string, patch: Partial<NewCloudPhoto> = {}) {
  return {
    id,
    ownerId,
    lat: 35.6586,
    lng: 139.7454,
    headingDeg: 90.5,
    takenAt: TAKEN_AT,
    takenOffsetMin: 540,
    make: 'Google',
    model: 'Pixel 9',
    focalLengthMm: 6.9,
    width: 4000,
    height: 3000,
    orientation: 1,
    correctedLat: null,
    correctedLng: null,
    correctedHeadingDeg: null,
    storageState: 'cloudPublic',
    replicaState: 'uploaded',
    replicaQuality: 'original',
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    publicSize: 'long2048',
    updatedAt: 1,
    deletedAt: null,
    blobKey: `${ownerId}/${id}`,
    serverSeq: 0,
    ...patch,
  } satisfies NewCloudPhoto;
}

/**
 * Inserts a photo the way the push endpoint stores it: the `pub_*` columns come from
 * `publicColumnsFor` with the given zones. `patch` overrides source columns first, then `pub`
 * overrides the derived columns (to make a stale row).
 */
export async function addPhoto(
  env: Env,
  ownerId: string,
  id: string,
  patch: Partial<NewCloudPhoto> = {},
  options: { zones?: PrivacyZone[]; pub?: Partial<NewCloudPhoto> } = {},
) {
  const row = basePhoto(ownerId, id, patch);
  const pub = publicColumnsFor(
    {
      ...row,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
      headingDeg: row.headingDeg ?? null,
      takenAt: row.takenAt ?? null,
      takenOffsetMin: row.takenOffsetMin ?? null,
      make: row.make ?? null,
      model: row.model ?? null,
      focalLengthMm: row.focalLengthMm ?? null,
      correctedLat: row.correctedLat ?? null,
      correctedLng: row.correctedLng ?? null,
      correctedHeadingDeg: row.correctedHeadingDeg ?? null,
      publicLocation: row.publicLocation ?? null,
      publicHeading: row.publicHeading ?? null,
      publicTime: row.publicTime ?? null,
      publicDevice: row.publicDevice ?? null,
      deletedAt: row.deletedAt ?? null,
    },
    options.zones ?? [],
  );
  await createDb(env.DB)
    .insert(cloudPhotos)
    .values({ ...row, ...pub, ...options.pub });
}

export async function addZone(
  env: Env,
  ownerId: string,
  zone: PrivacyZone & { id?: string; deletedAt?: number | null },
) {
  await createDb(env.DB)
    .insert(privacyZones)
    .values({
      id: zone.id ?? crypto.randomUUID(),
      ownerId,
      name: '家',
      kind: 'home',
      lat: zone.lat,
      lng: zone.lng,
      radiusM: zone.radiusM,
      updatedAt: 1,
      deletedAt: zone.deletedAt ?? null,
      serverSeq: 0,
    });
}

export async function clearPhotosAndZones(env: Env) {
  const db = createDb(env.DB);
  await db.delete(cloudPhotos);
  await db.delete(privacyZones);
}

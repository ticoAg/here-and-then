import { env } from 'cloudflare:workers';
import type {
  SyncPhotoRow,
  SyncPrivacyZoneRow,
  SyncPullResponse,
  SyncPushResponse,
} from '@hereandthen/core';

import app from '../src/index';
import { bearer } from './helpers';

// Helpers of the Cloud tests: rows as the app sends them and calls of the endpoints.

export function photo(id: string, over: Partial<SyncPhotoRow> = {}): SyncPhotoRow {
  return {
    id,
    lat: 35.68,
    lng: 139.76,
    headingDeg: 90,
    takenAt: Date.UTC(2026, 9, 1, 3, 0, 0),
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
    updatedAt: Date.now() - 1000,
    deletedAt: null,
    ...over,
  };
}

export function zone(id: string, over: Partial<SyncPrivacyZoneRow> = {}): SyncPrivacyZoneRow {
  return {
    id,
    name: '家',
    kind: 'home',
    lat: 35.68,
    lng: 139.76,
    radiusM: 300,
    updatedAt: Date.now() - 1000,
    deletedAt: null,
    ...over,
  };
}

/** Options for a photo that went through the publish confirmation. */
export const publicOptions = {
  publicLocation: 'exact',
  publicHeading: true,
  publicTime: 'date',
  publicDevice: false,
  publicSize: 'long2048',
  publishedAt: Date.now() - 2000,
} satisfies Partial<SyncPhotoRow>;

type CloudEnv = typeof env;

export function call(
  token: string,
  path: string,
  body?: unknown,
  opts: { env?: CloudEnv; method?: string } = {},
) {
  return app.request(
    path,
    {
      method: opts.method ?? 'POST',
      headers: { ...bearer(token), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    opts.env ?? env,
  );
}

export async function push(
  token: string,
  rows: { photos?: SyncPhotoRow[]; privacyZones?: SyncPrivacyZoneRow[] },
): Promise<SyncPushResponse> {
  const res = await call(token, '/cloud/sync/push', {
    photos: rows.photos ?? [],
    privacyZones: rows.privacyZones ?? [],
  });
  expectOk(res);
  return (await res.json()) as SyncPushResponse;
}

export async function pull(
  token: string,
  cursor: string | null = null,
  limit?: number,
): Promise<SyncPullResponse> {
  const res = await call(token, '/cloud/sync/pull', { cursor, limit });
  expectOk(res);
  return (await res.json()) as SyncPullResponse;
}

function expectOk(res: Response) {
  if (res.status !== 200) throw new Error(`unexpected status ${res.status}`);
}

/** Puts an object where a confirmed upload would have left it. */
export async function putReplica(ownerId: string, photoId: string, bytes = 1234) {
  await env.PHOTOS.put(`${ownerId}/${photoId}`, new Uint8Array(bytes));
}

/** The environment without the R2 S3 secrets: uploads go through the Worker. */
export const withoutR2Secrets = (): CloudEnv =>
  Object.assign(Object.create(env) as CloudEnv, {
    R2_ACCESS_KEY_ID: '',
    R2_SECRET_ACCESS_KEY: '',
  });

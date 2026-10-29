import { REPLICA_QUALITIES, type ReplicaQuality, type SyncPhotoRow } from '@hereandthen/core';
import { and, eq, isNull, ne } from 'drizzle-orm';

import {
  bumpServerSeq,
  cloudPhotos,
  createDb,
  currentServerSeq,
  privacyZones,
  publicColumnsFor,
  type CloudPhotoRow,
} from '../db';
import {
  blobKeyFor,
  isValidId,
  isReplicaContentType,
  REPLICA_MAX_BYTES,
  toSyncPhoto,
} from './convert';
import { signBlobToken, verifyBlobToken } from './blob-token';
import { presignReplicaPut, r2CredentialsOf, type R2Credentials } from './presign';

// The Cloud replica of a photo: the app asks for an upload URL, PUTs the file there, then confirms
// (docs/tech-stack.md 7.3). The object is `<user id>/<photo id>` in the `PHOTOS` bucket. Deleting
// a replica needs no endpoint of its own: pushing the photo as local only (or deleted) deletes it.

/** How long an upload URL works. */
export const UPLOAD_URL_TTL_SECONDS = 15 * 60;

export type ReplicaEnv = R2Credentials & {
  DB: D1Database;
  PHOTOS: R2Bucket;
  BETTER_AUTH_SECRET?: string;
  PUBLIC_BASE_URL?: string;
};

export type UploadUrlResponse = {
  url: string;
  method: 'PUT';
  /** Send these headers with the PUT, and no others that change the body. */
  headers: Record<string, string>;
  /** UTC ms. */
  expiresAt: number;
};

export type ReplicaConfirmResponse = { photo: SyncPhotoRow };

type Failure = { status: 400 | 404 | 409 | 422 | 503; body: { error: string } };
type Outcome<T> = { status: 200; body: T } | Failure;

const fail = (status: Failure['status'], error: string): Failure => ({ status, body: { error } });

async function ownedPhoto(env: ReplicaEnv, userId: string, photoId: string) {
  if (!isValidId(photoId)) return null;
  const db = createDb(env.DB);
  const row = await db
    .select()
    .from(cloudPhotos)
    .where(and(eq(cloudPhotos.id, photoId), eq(cloudPhotos.ownerId, userId)))
    .get();
  return row ?? null;
}

const isGone = (row: CloudPhotoRow) => row.storageState === 'localOnly' || row.deletedAt !== null;

/**
 * `POST /cloud/photos/:id/upload-url`, body `{ bytes, contentType? }`. The row has to be pushed
 * already, be the caller's, and not be local only. With the R2 S3 secrets the URL is a presigned
 * R2 PUT; without them it is this Worker's `PUT /cloud/blobs/:token`.
 */
export async function createUploadUrl(
  env: ReplicaEnv,
  userId: string,
  photoId: string,
  body: unknown,
  origin: string,
  now: number,
): Promise<Outcome<UploadUrlResponse>> {
  const input = (body ?? {}) as { bytes?: unknown; contentType?: unknown };
  const bytes = input.bytes;
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
    return fail(400, 'invalid_bytes');
  }
  if (bytes > REPLICA_MAX_BYTES) return fail(422, 'too_large');
  const contentType = input.contentType ?? 'image/jpeg';
  if (!isReplicaContentType(contentType)) {
    return fail(400, 'invalid_content_type');
  }

  const row = await ownedPhoto(env, userId, photoId);
  if (!row) return fail(404, 'not_found');
  if (isGone(row)) return fail(409, 'not_cloud');

  const key = blobKeyFor(userId, photoId);
  const expiresAt = now + UPLOAD_URL_TTL_SECONDS * 1000;
  const headers = { 'Content-Type': contentType };

  const credentials = r2CredentialsOf(env);
  if (credentials) {
    const url = await presignReplicaPut(credentials, key, new Date(now), UPLOAD_URL_TTL_SECONDS);
    return { status: 200, body: { url, method: 'PUT', headers, expiresAt } };
  }
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) return fail(503, 'upload_unavailable');
  const token = await signBlobToken(secret, {
    u: userId,
    k: key,
    n: bytes,
    t: contentType,
    e: expiresAt,
  });
  const base = (env.PUBLIC_BASE_URL ?? origin).replace(/\/+$/, '');
  return {
    status: 200,
    body: { url: `${base}/cloud/blobs/${token}`, method: 'PUT', headers, expiresAt },
  };
}

/**
 * `PUT /cloud/blobs/:token`: the fallback upload. The token is the credential. The row has to be
 * a live Cloud row of the token's user when the body is written (a photo that turned local only
 * or was deleted since the URL was issued gets `409 not_cloud` and no object), and again right
 * after (a push that deleted the replica meanwhile must not be undone by a late write). The body
 * streams into the bucket; a length that differs from the one the token was made for is refused.
 */
export async function putBlob(env: ReplicaEnv, token: string, request: Request, now: number) {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) return Response.json({ error: 'upload_unavailable' }, { status: 503 });
  const payload = await verifyBlobToken(secret, token, now);
  if (!payload) return Response.json({ error: 'invalid_token' }, { status: 403 });
  const length = Number(request.headers.get('Content-Length'));
  if (!request.body || !Number.isInteger(length) || length !== payload.n) {
    return Response.json({ error: 'length_mismatch' }, { status: 400 });
  }
  const notCloud = () => Response.json({ error: 'not_cloud' }, { status: 409 });
  const prefix = `${payload.u}/`;
  const photoId = payload.k.startsWith(prefix) ? payload.k.slice(prefix.length) : '';
  const isLive = async () => {
    const row = await ownedPhoto(env, payload.u, photoId);
    return row !== null && !isGone(row);
  };
  if (!(await isLive())) return notCloud();
  const stored = await env.PHOTOS.put(payload.k, request.body, {
    httpMetadata: { contentType: payload.t },
  });
  if (stored.size !== payload.n) {
    await env.PHOTOS.delete(payload.k);
    return Response.json({ error: 'length_mismatch' }, { status: 400 });
  }
  if (!(await isLive())) {
    await env.PHOTOS.delete(payload.k);
    return notCloud();
  }
  return Response.json({ ok: true });
}

/** Times the confirm tries again on a row that a push changed under it. */
const CONFIRM_ATTEMPTS = 3;

/**
 * `POST /cloud/photos/:id/replica`, body `{ quality, bytes? }`: the app finished the PUT. Looks at
 * the object, and when it is there and plausible records `replica_state = uploaded`, quality and
 * size, derives the public columns again (a published photo becomes visible now) and takes the
 * next `server_seq`. `updated_at` stays as the client wrote it. A photo that is not a live Cloud
 * row (turned local only, deleted, or never pushed) gets its object deleted and a 409 / 404.
 *
 * The write is guarded by the `server_seq` of the row it was derived from: a push that landed
 * meanwhile is never overwritten with columns computed from the older row. On a lost race the
 * row is read again and the confirm is derived from the fresh one.
 */
export async function confirmReplica(
  env: ReplicaEnv,
  userId: string,
  photoId: string,
  body: unknown,
): Promise<Outcome<ReplicaConfirmResponse>> {
  const input = (body ?? {}) as { quality?: unknown; bytes?: unknown };
  const quality = (REPLICA_QUALITIES as readonly unknown[]).includes(input.quality)
    ? (input.quality as ReplicaQuality)
    : null;
  if (!quality) return fail(400, 'invalid_quality');
  if (
    input.bytes !== undefined &&
    (typeof input.bytes !== 'number' || !Number.isInteger(input.bytes))
  ) {
    return fail(400, 'invalid_bytes');
  }

  const db = createDb(env.DB);
  const key = blobKeyFor(userId, photoId);
  for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt++) {
    const row = await ownedPhoto(env, userId, photoId);
    // The key is the caller's own, so whatever object sits there belongs to a row that is not
    // (or no longer) a live Cloud row: it must not outlive the confirm.
    if (!row || isGone(row)) {
      if (isValidId(photoId)) await env.PHOTOS.delete(key);
      return row ? fail(409, 'not_cloud') : fail(404, 'not_found');
    }
    const head = await env.PHOTOS.head(key);
    if (!head) return fail(409, 'not_uploaded');
    if (head.size < 1 || head.size > REPLICA_MAX_BYTES) {
      await env.PHOTOS.delete(key);
      return fail(422, 'invalid_size');
    }
    if (input.bytes !== undefined && input.bytes !== head.size) return fail(409, 'size_mismatch');

    const zones = await db
      .select({ lat: privacyZones.lat, lng: privacyZones.lng, radiusM: privacyZones.radiusM })
      .from(privacyZones)
      .where(and(eq(privacyZones.ownerId, userId), isNull(privacyZones.deletedAt)));
    const uploaded = { ...row, replicaState: 'uploaded' as const };
    const [, written] = await db.batch([
      bumpServerSeq(db),
      db
        .update(cloudPhotos)
        .set({
          replicaState: 'uploaded',
          replicaQuality: quality,
          replicaBytes: head.size,
          blobKey: key,
          ...publicColumnsFor(uploaded, zones),
          serverSeq: currentServerSeq,
        })
        .where(
          and(
            eq(cloudPhotos.id, photoId),
            eq(cloudPhotos.ownerId, userId),
            ne(cloudPhotos.storageState, 'localOnly'),
            isNull(cloudPhotos.deletedAt),
            eq(cloudPhotos.serverSeq, row.serverSeq),
          ),
        )
        .returning(),
    ]);
    const updated = written[0];
    if (updated) return { status: 200, body: { photo: toSyncPhoto(updated) } };
    // Lost the race: a push changed (or turned off) the row since it was read. Start over from it.
  }
  return fail(409, 'conflict');
}

import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { SyncPhotoRow } from '@hereandthen/core';
import app from '../src/index';
import { cloudPhotos, createDb } from '../src/db';
import { call, photo, publicOptions, pull, push, withoutR2Secrets, zone } from './cloud-fixtures';
import { createTestUser } from './helpers';

type UploadUrl = {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: number;
};

const bytes = (n: number) => new Uint8Array(n).fill(7);
const stored = (id: string) =>
  createDb(env.DB).select().from(cloudPhotos).where(eq(cloudPhotos.id, id)).get();

async function uploadUrl(token: string, id: string, n: number, e = withoutR2Secrets()) {
  const res = await call(token, `/cloud/photos/${id}/upload-url`, { bytes: n }, { env: e });
  return { res, body: (await res.json()) as UploadUrl };
}

/** PUTs to the Worker's own upload URL (a full URL, or just its path). */
function put(url: string, body: Uint8Array, headers: Record<string, string> = {}) {
  return app.request(
    url.startsWith('/') ? url : new URL(url).pathname,
    { method: 'PUT', body, headers: { 'Content-Length': String(body.length), ...headers } },
    withoutR2Secrets(),
  );
}

const confirm = (token: string, id: string, body: unknown = { quality: 'original' }) =>
  call(token, `/cloud/photos/${id}/replica`, body);

describe('upload URL', () => {
  it('presigns an R2 PUT when the S3 secrets are set', async () => {
    const { token, userId } = await createTestUser(env);
    await push(token, { photos: [photo('r-presign')] });
    const { res, body } = await uploadUrl(token, 'r-presign', 1000, env);
    expect(res.status).toBe(200);
    expect(body.method).toBe('PUT');
    expect(body.headers).toEqual({ 'Content-Type': 'image/jpeg' });
    const url = new URL(body.url);
    expect(url.host).toBe('test-account.r2.cloudflarestorage.com');
    expect(url.pathname).toBe(`/hereandthen-photos-dev/${userId}/r-presign`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(body.expiresAt).toBeGreaterThan(Date.now());
  });

  it('falls back to a Worker URL without the S3 secrets', async () => {
    const { token } = await createTestUser(env);
    await push(token, { photos: [photo('r-fallback')] });
    const { res, body } = await uploadUrl(token, 'r-fallback', 1000);
    expect(res.status).toBe(200);
    expect(body.url).toMatch(/\/cloud\/blobs\/[\w-]+\.[\w-]+$/);
  });

  it('needs an existing photo of the caller that is not local only', async () => {
    const owner = await createTestUser(env);
    const stranger = await createTestUser(env);
    await push(owner.token, {
      photos: [photo('r-mine'), photo('r-local', { updatedAt: Date.now() - 5000 })],
    });
    await push(owner.token, {
      photos: [
        photo('r-local', {
          storageState: 'localOnly',
          replicaState: 'pendingDelete',
          updatedAt: Date.now() - 1000,
        }),
      ],
    });
    expect((await uploadUrl(owner.token, 'r-unknown', 10)).res.status).toBe(404);
    expect((await uploadUrl(stranger.token, 'r-mine', 10)).res.status).toBe(404);
    const local = await uploadUrl(owner.token, 'r-local', 10);
    expect(local.res.status).toBe(409);
    expect(local.body).toEqual({ error: 'not_cloud' });
  });

  it('validates the request', async () => {
    const { token } = await createTestUser(env);
    await push(token, { photos: [photo('r-valid')] });
    const post = (body: unknown) => call(token, '/cloud/photos/r-valid/upload-url', body);
    expect((await post({})).status).toBe(400);
    expect((await post({ bytes: 0 })).status).toBe(400);
    expect((await post({ bytes: 1.5 })).status).toBe(400);
    expect((await post({ bytes: 10, contentType: 'text/html' })).status).toBe(400);
    expect((await post({ bytes: 10 ** 10 })).status).toBe(422);
    expect((await post({ bytes: 10, contentType: 'image/heic' })).status).toBe(200);
  });
});

describe('upload, confirm and publish', () => {
  it('uploads through the Worker, confirms, and makes a published photo visible', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('r-flow', {
      storageState: 'cloudPublic',
      replicaState: 'pendingUpload',
      ...publicOptions,
    });
    await push(token, { photos: [p] });
    expect(await stored(p.id)).toMatchObject({ replicaState: 'pendingUpload', pubVisible: false });

    const data = bytes(4321);
    const { body } = await uploadUrl(token, p.id, data.length);
    const uploaded = await put(body.url, data, body.headers);
    expect(uploaded.status).toBe(200);
    expect((await env.PHOTOS.head(`${userId}/${p.id}`))?.size).toBe(4321);

    const before = (await pull(token)).cursor;
    const res = await confirm(token, p.id, { quality: 'long2048', bytes: 4321 });
    expect(res.status).toBe(200);
    const { photo: confirmed } = (await res.json()) as { photo: SyncPhotoRow };
    expect(confirmed).toMatchObject({
      replicaState: 'uploaded',
      replicaQuality: 'long2048',
      replicaBytes: 4321,
      updatedAt: p.updatedAt,
    });
    expect(await stored(p.id)).toMatchObject({
      replicaState: 'uploaded',
      replicaQuality: 'long2048',
      replicaBytes: 4321,
      blobKey: `${userId}/${p.id}`,
      pubVisible: true,
      pubLat: 35.68,
    });
    // Other devices pick the change up through the cursor.
    const changed = await pull(token, before);
    expect(changed.photos.map((x) => x.id)).toEqual([p.id]);
    expect(changed.photos[0]?.replicaState).toBe('uploaded');
  });

  it('keeps a photo in a privacy zone invisible after the confirm', async () => {
    const { token } = await createTestUser(env);
    const p = photo('r-zone', { storageState: 'cloudPublic', ...publicOptions });
    await push(token, { photos: [p], privacyZones: [zone('r-zone-home')] });
    const { body } = await uploadUrl(token, p.id, 100);
    await put(body.url, bytes(100));
    expect((await confirm(token, p.id)).status).toBe(200);
    expect(await stored(p.id)).toMatchObject({ replicaState: 'uploaded', pubVisible: false });
  });

  it('refuses the PUT with a wrong length, a bad token or an expired token', async () => {
    const { token } = await createTestUser(env);
    await push(token, { photos: [photo('r-guard')] });
    const { body } = await uploadUrl(token, 'r-guard', 100);

    const wrongLength = await put(body.url, bytes(99));
    expect(wrongLength.status).toBe(400);
    const tampered = await put(`${body.url}x`, bytes(100));
    expect(tampered.status).toBe(403);
    const noSignature = await put(body.url.split('.')[0]!, bytes(100));
    expect(noSignature.status).toBe(403);

    const { signBlobToken } = await import('../src/cloud/blob-token');
    const expired = await signBlobToken(env.BETTER_AUTH_SECRET, {
      u: 'u',
      k: 'u/r-guard',
      n: 100,
      t: 'image/jpeg',
      e: Date.now() - 1,
    });
    expect((await put(`/cloud/blobs/${expired}`, bytes(100))).status).toBe(403);
    expect(await env.PHOTOS.head('u/r-guard')).toBeNull();
  });

  it('confirms only what is really there', async () => {
    const { token, userId } = await createTestUser(env);
    await push(token, { photos: [photo('r-confirm')] });
    expect((await confirm(token, 'r-confirm')).status).toBe(409); // nothing uploaded yet
    expect((await confirm(token, 'r-unknown')).status).toBe(404);
    expect((await confirm(token, 'r-confirm', { quality: 'huge' })).status).toBe(400);

    await env.PHOTOS.put(`${userId}/r-confirm`, bytes(50));
    const mismatch = await confirm(token, 'r-confirm', { quality: 'original', bytes: 51 });
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: 'size_mismatch' });
    expect(await stored('r-confirm')).toMatchObject({ replicaState: 'pendingUpload' });
    expect((await confirm(token, 'r-confirm', { quality: 'original', bytes: 50 })).status).toBe(
      200,
    );
  });

  it('does not confirm for another user', async () => {
    const owner = await createTestUser(env);
    const stranger = await createTestUser(env);
    await push(owner.token, { photos: [photo('r-theirs')] });
    await env.PHOTOS.put(`${owner.userId}/r-theirs`, bytes(10));
    expect((await confirm(stranger.token, 'r-theirs')).status).toBe(404);
    expect(await stored('r-theirs')).toMatchObject({ replicaState: 'pendingUpload' });
  });

  it('deletes the object and answers 409 when the photo turned local only meanwhile', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('r-late', { updatedAt: Date.now() - 5000 });
    await push(token, { photos: [p] });
    const { body } = await uploadUrl(token, p.id, 20);
    await push(token, {
      photos: [
        {
          ...p,
          storageState: 'localOnly',
          replicaState: 'pendingDelete',
          updatedAt: Date.now() - 1000,
        },
      ],
    });
    await put(body.url, bytes(20)); // the upload that was in flight
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).not.toBeNull();
    const res = await confirm(token, p.id);
    expect(res.status).toBe(409);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
    expect(await stored(p.id)).toMatchObject({ storageState: 'localOnly', replicaState: 'none' });
    expect((await uploadUrl(token, p.id, 20)).res.status).toBe(409);
  });
});

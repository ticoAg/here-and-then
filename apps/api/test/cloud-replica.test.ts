import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { SyncPhotoRow } from '@hereandthen/core';
import { signBlobToken } from '../src/cloud/blob-token';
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

  it('signs tokens with a key derived from the secret, not with the secret itself', async () => {
    const { token, userId } = await createTestUser(env);
    await push(token, { photos: [photo('r-key')] });
    const { body } = await uploadUrl(token, 'r-key', 100);
    const issued = body.url.split('/').pop()!;
    const [payload] = issued.split('.');

    const hmac = async (key: ArrayBuffer | Uint8Array, data: string) => {
      const k = await crypto.subtle.importKey(
        'raw',
        key,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const sig = new Uint8Array(
        await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)),
      );
      return btoa(String.fromCharCode(...sig))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    };
    const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
    const derived = await crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, [
        'sign',
      ]),
      new TextEncoder().encode('hereandthen/blob-token/v1'),
    );
    // The issued signature is the one made with the derived key ...
    expect(issued).toBe(`${payload}.${await hmac(derived, payload!)}`);
    // ... and a signature made with the raw secret (the old scheme) is refused.
    const old = `${payload}.${await hmac(secret, payload!)}`;
    expect((await put(`/cloud/blobs/${old}`, bytes(100))).status).toBe(403);
    expect(await env.PHOTOS.head(`${userId}/r-key`)).toBeNull();
    expect((await put(`/cloud/blobs/${issued}`, bytes(100))).status).toBe(200);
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
    // The upload that was in flight through the Worker is refused and leaves nothing behind ...
    const late = await put(body.url, bytes(20));
    expect(late.status).toBe(409);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
    // ... while a presigned PUT straight to R2 cannot be refused: the confirm cleans it up.
    await env.PHOTOS.put(`${userId}/${p.id}`, bytes(20));
    const res = await confirm(token, p.id);
    expect(res.status).toBe(409);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
    expect(await stored(p.id)).toMatchObject({ storageState: 'localOnly', replicaState: 'none' });
    expect((await uploadUrl(token, p.id, 20)).res.status).toBe(409);
  });
});

/** An environment whose bucket runs hooks after the `head` / `put` calls of the code under test. */
function racing(hooks: {
  head?: () => Promise<void>;
  put?: () => Promise<void>;
}): ReturnType<typeof withoutR2Secrets> {
  const base = withoutR2Secrets();
  const bucket = base.PHOTOS;
  const wrapped = {
    head: async (key: string) => {
      const result = await bucket.head(key);
      await hooks.head?.();
      return result;
    },
    put: async (...args: Parameters<R2Bucket['put']>) => {
      const result = await bucket.put(...args);
      await hooks.put?.();
      return result;
    },
    delete: (keys: string | string[]) => bucket.delete(keys),
    get: (key: string) => bucket.get(key),
  } as unknown as R2Bucket;
  return Object.assign(Object.create(base) as typeof base, { PHOTOS: wrapped });
}

/** What another device's push does to a stored row: new values and a new `server_seq`. */
async function pushedMeanwhile(id: string, set: Partial<typeof cloudPhotos.$inferInsert>) {
  const db = createDb(env.DB);
  const row = (await db.select().from(cloudPhotos).where(eq(cloudPhotos.id, id)).get())!;
  await db
    .update(cloudPhotos)
    .set({ ...set, serverSeq: row.serverSeq + 1000 })
    .where(eq(cloudPhotos.id, id));
}

describe('late uploads', () => {
  it('refuses the fallback PUT for a photo that is local only, deleted or unknown', async () => {
    const { token, userId } = await createTestUser(env);
    await push(token, { photos: [photo('r-lu-local'), photo('r-lu-deleted')] });
    const urls = [
      (await uploadUrl(token, 'r-lu-local', 10)).body.url,
      (await uploadUrl(token, 'r-lu-deleted', 10)).body.url,
    ];
    const now = Date.now();
    await push(token, {
      photos: [
        photo('r-lu-local', {
          storageState: 'localOnly',
          replicaState: 'pendingDelete',
          updatedAt: now,
        }),
        photo('r-lu-deleted', { deletedAt: now, updatedAt: now }),
      ],
    });
    for (const url of urls) {
      const res = await put(url, bytes(10));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'not_cloud' });
    }
    expect(await env.PHOTOS.head(`${userId}/r-lu-local`)).toBeNull();
    expect(await env.PHOTOS.head(`${userId}/r-lu-deleted`)).toBeNull();
  });

  it('refuses a token for a row that does not exist or belongs to someone else', async () => {
    const owner = await createTestUser(env);
    const stranger = await createTestUser(env);
    await push(owner.token, { photos: [photo('r-lu-theirs')] });
    const secret = env.BETTER_AUTH_SECRET!;
    const sign = (u: string, k: string) =>
      signBlobToken(secret, { u, k, n: 10, t: 'image/jpeg', e: Date.now() + 60_000 });
    for (const token of [
      await sign(stranger.userId, `${stranger.userId}/r-lu-nothing`),
      await sign(stranger.userId, `${stranger.userId}/r-lu-theirs`),
      await sign(stranger.userId, 'somewhere/else'),
    ]) {
      expect((await put(`/cloud/blobs/${token}`, bytes(10))).status).toBe(409);
    }
    expect((await env.PHOTOS.list({ prefix: stranger.userId })).objects).toEqual([]);
    expect(await env.PHOTOS.head(`${owner.userId}/r-lu-theirs`)).toBeNull();
  });

  it('takes back an object written by a PUT that raced with the replica deletion', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('r-lu-race', { updatedAt: Date.now() - 5000 });
    await push(token, { photos: [p] });
    const { body } = await uploadUrl(token, p.id, 10);
    const res = await app.request(
      new URL(body.url).pathname,
      { method: 'PUT', body: bytes(10), headers: { 'Content-Length': '10' } },
      racing({
        put: () => pushedMeanwhile(p.id, { storageState: 'localOnly', replicaState: 'none' }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
  });

  it('deletes the object when a confirm finds no row', async () => {
    const { token, userId } = await createTestUser(env);
    await env.PHOTOS.put(`${userId}/r-lu-unknown`, bytes(10));
    expect((await confirm(token, 'r-lu-unknown')).status).toBe(404);
    expect(await env.PHOTOS.head(`${userId}/r-lu-unknown`)).toBeNull();
  });

  it('deletes the object when the row turns local only while the confirm runs', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('r-lu-confirm', { updatedAt: Date.now() - 5000 });
    await push(token, { photos: [p] });
    await env.PHOTOS.put(`${userId}/${p.id}`, bytes(10));
    const res = await call(
      token,
      `/cloud/photos/${p.id}/replica`,
      { quality: 'original' },
      {
        env: racing({
          head: () => pushedMeanwhile(p.id, { storageState: 'localOnly', replicaState: 'none' }),
        }),
      },
    );
    expect(res.status).toBe(409);
    expect(await env.PHOTOS.head(`${userId}/${p.id}`)).toBeNull();
    expect(await stored(p.id)).toMatchObject({ storageState: 'localOnly', replicaState: 'none' });
  });
});

describe('confirm against a concurrent push', () => {
  it('derives the public columns from the row the push left, not from the one it read', async () => {
    const { token, userId } = await createTestUser(env);
    const p = photo('r-race-pub', {
      storageState: 'cloudPublic',
      replicaState: 'pendingUpload',
      ...publicOptions,
      updatedAt: Date.now() - 5000,
    });
    await push(token, { photos: [p] });
    await env.PHOTOS.put(`${userId}/${p.id}`, bytes(10));
    let once = true;
    const res = await call(
      token,
      `/cloud/photos/${p.id}/replica`,
      { quality: 'original' },
      {
        env: racing({
          head: async () => {
            if (!once) return;
            once = false;
            // The owner switches to the ~500 m location on another device.
            await pushedMeanwhile(p.id, { publicLocation: 'approx500m' });
          },
        }),
      },
    );
    expect(res.status).toBe(200);
    const row = await stored(p.id);
    expect(row).toMatchObject({
      publicLocation: 'approx500m',
      replicaState: 'uploaded',
      pubVisible: true,
      pubApprox: true,
    });
    expect(row?.pubLat).not.toBe(35.68);
    const body = (await res.json()) as { photo: SyncPhotoRow };
    expect(body.photo.publicLocation).toBe('approx500m');
  });
});

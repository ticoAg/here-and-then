import { env, exports } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AppEnv } from '../src/index';
import { createPublicRoutes } from '../src/public/routes';
import { createTestUser } from './helpers';
import { addPhoto, addZone, clearPhotosAndZones } from './public-fixtures';

// A replica as stored in R2: any bytes, the fake Images binding never decodes them.
const RAW = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2, 3, 4, 5, 6, 7, 8]);
const OUTPUT = new Uint8Array([0x52, 0x49, 0x46, 0x46, 9, 9, 9]);

type Call = {
  input: Uint8Array;
  transforms: ImageTransform[];
  output: ImageOutputOptions | null;
};

/**
 * A stand-in for the Images binding that records what the route asks for and answers with
 * `OUTPUT`. The real binding needs Cloudflare's image pipeline; its behaviour is documented in
 * src/public/image.ts and cannot be run here.
 */
function fakeImages(options: { fail?: boolean } = {}) {
  const calls: Call[] = [];
  const binding = {
    input(stream: ReadableStream<Uint8Array>) {
      const call: Call = { input: new Uint8Array(), transforms: [], output: null };
      calls.push(call);
      const read = new Response(stream).arrayBuffer().then((b) => (call.input = new Uint8Array(b)));
      const transformer = {
        transform(t: ImageTransform) {
          call.transforms.push(t);
          return transformer;
        },
        async output(o: ImageOutputOptions) {
          await read;
          if (options.fail) throw new Error('not an image');
          call.output = o;
          return {
            image: () => new Response(OUTPUT).body!,
            contentType: () => o.format,
            response: () => new Response(OUTPUT),
          };
        },
      };
      return transformer;
    },
  } as unknown as ImagesBinding;
  return { binding, calls };
}

function appWith(images: ImagesBinding | undefined) {
  const app = new Hono<AppEnv>();
  app.route('/public', createPublicRoutes({ images: () => images }));
  return app;
}

const get = (app: Hono<AppEnv>, path: string) => app.request(path, {}, env);
const bytes = async (res: Response) => new Uint8Array(await res.arrayBuffer());

async function putReplica(ownerId: string, id: string) {
  await env.PHOTOS.put(`${ownerId}/${id}`, RAW);
}

beforeEach(async () => {
  await clearPhotosAndZones(env);
});

describe('GET /public/photos/:id/image', () => {
  it('answers 404 without any detail for an unknown id, a private photo and a withdrawn one', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'private', { storageState: 'cloudPrivate' });
    await addPhoto(env, userId, 'pending', { replicaState: 'pendingUpload' });
    await addPhoto(env, userId, 'deleted', { deletedAt: 3 });
    for (const id of ['private', 'pending', 'deleted']) await putReplica(userId, id);
    const fake = fakeImages();
    const app = appWith(fake.binding);

    const bodies = new Set<string>();
    for (const id of ['nope', 'private', 'pending', 'deleted']) {
      const res = await get(app, `/public/photos/${id}/image?variant=display`);
      expect(res.status).toBe(404);
      bodies.add(await res.text());
    }
    // The four causes cannot be told apart.
    expect(bodies.size).toBe(1);
    expect(fake.calls).toHaveLength(0);
  });

  it('answers 404 for a photo that is public in its columns but inside a privacy zone now', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'stale');
    await putReplica(userId, 'stale');
    await addZone(env, userId, { lat: 35.6586, lng: 139.7454, radiusM: 100 });
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/stale/image');
    expect(res.status).toBe(404);
    expect(fake.calls).toHaveLength(0);
  });

  it('answers 404 when the replica object is missing', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'no-object');
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/no-object/image');
    expect(res.status).toBe(404);
    expect(fake.calls).toHaveLength(0);
  });

  it('sends the replica through the Images transform and returns only the transformed bytes', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'ok');
    await putReplica(userId, 'ok');
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/ok/image?variant=display');

    expect(res.status).toBe(200);
    expect(await bytes(res)).toEqual(OUTPUT);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    // §7.3 promises a withdrawn photo is gone from caches after ten minutes: nothing may extend it.
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=600');
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.input).toEqual(RAW);
    // A format without EXIF: no metadata is carried over (see src/public/image.ts).
    expect(fake.calls[0]?.output?.format).toBe('image/webp');
    expect(fake.calls[0]?.transforms).toEqual([{ width: 2048, height: 2048, fit: 'scale-down' }]);
  });

  it('defaults to the display variant', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'dflt');
    await putReplica(userId, 'dflt');
    const fake = fakeImages();
    expect((await get(appWith(fake.binding), '/public/photos/dflt/image')).status).toBe(200);
    expect(fake.calls[0]?.transforms[0]).toMatchObject({ width: 2048 });
  });

  it('makes a 320 px thumbnail for the thumb variant', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'th', { publicSize: 'original' });
    await putReplica(userId, 'th');
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/th/image?variant=thumb');
    expect(res.status).toBe(200);
    expect(fake.calls[0]?.transforms).toEqual([{ width: 320, height: 320, fit: 'scale-down' }]);
  });

  it('keeps the size of the replica when the owner published the original', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'orig', { publicSize: 'original', replicaQuality: 'original' });
    await putReplica(userId, 'orig');
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/orig/image?variant=display');
    expect(res.status).toBe(200);
    // Still re-encoded (that is what drops the metadata), but not resized.
    expect(fake.calls[0]?.transforms).toEqual([]);
    expect(fake.calls[0]?.output?.format).toBe('image/webp');
  });

  it('caps an "original" publication at 2048 px when the replica is a 2048 px copy', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'capped', { publicSize: 'original', replicaQuality: 'long2048' });
    await putReplica(userId, 'capped');
    const fake = fakeImages();
    await get(appWith(fake.binding), '/public/photos/capped/image?variant=display');
    expect(fake.calls[0]?.transforms).toEqual([{ width: 2048, height: 2048, fit: 'scale-down' }]);
  });

  it('rejects an unknown variant', async () => {
    const fake = fakeImages();
    const res = await get(appWith(fake.binding), '/public/photos/x/image?variant=full');
    expect(res.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it('answers 503 without an Images binding and never returns the raw object', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'raw');
    await putReplica(userId, 'raw');
    const res = await get(appWith(undefined), '/public/photos/raw/image');
    expect(res.status).toBe(503);
    expect(await bytes(res)).not.toEqual(RAW);
  });

  it('answers 502 when the transform fails and never falls back to the raw object', async () => {
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'bad');
    await putReplica(userId, 'bad');
    const res = await get(appWith(fakeImages({ fail: true }).binding), '/public/photos/bad/image');
    expect(res.status).toBe(502);
    expect(await bytes(res)).not.toEqual(RAW);
  });
});

describe('the Worker', () => {
  it('re-encodes a real image with the local Images binding', async () => {
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      ),
      (c) => c.charCodeAt(0),
    );
    const { userId } = await createTestUser(env);
    await addPhoto(env, userId, 'real');
    await env.PHOTOS.put(`${userId}/real`, png);
    const res = await exports.default.fetch(
      new Request('http://example.com/public/photos/real/image?variant=thumb'),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    const out = await bytes(res);
    expect(new TextDecoder().decode(out.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(out.slice(8, 12))).toBe('WEBP');
    expect(out).not.toEqual(png);
  });

  it('serves the public routes from the real app', async () => {
    const list = await exports.default.fetch(
      new Request('http://example.com/public/photos?bbox=0,0,1,1'),
    );
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ photos: [], total: 0, photographers: 0, truncated: false });

    const image = await exports.default.fetch(
      new Request('http://example.com/public/photos/unknown/image'),
    );
    expect(image.status).toBe(404);
  });
});

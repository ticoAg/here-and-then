import { parsePublicPhotosQuery, PUBLIC_IMAGE_VARIANTS } from '@hereandthen/core';
import { Hono } from 'hono';

import { createDb } from '../db';
import type { AppEnv } from '../index';
import { defaultImages, servePublicImage, type ImagesProvider } from './image';
import { listPublicPhotos } from './photos';

export type { ImagesProvider } from './image';

/** The listing may be cached briefly; a withdrawn photo disappears from it within seconds. */
export const LIST_CACHE_CONTROL = 'public, max-age=30';

/**
 * The public routes, mounted at `/public` (no login): the photo listing of the public map and the
 * image of a public photo. Everything that leaves here has been through the public rules:
 * `computePublicFields` runs again on the stored columns and the owner's current privacy zones, and
 * only its (public) values are sent. `images` lets tests replace the Images binding.
 */
export function createPublicRoutes(options: { images?: ImagesProvider } = {}) {
  const images = options.images ?? defaultImages;
  const app = new Hono<AppEnv>();

  app.get('/photos', async (c) => {
    const query = parsePublicPhotosQuery(new URL(c.req.url).searchParams);
    if (!query) return c.json({ error: 'invalid_query' }, 400);
    const body = await listPublicPhotos(createDb(c.env.DB), query);
    return c.json(body, 200, { 'Cache-Control': LIST_CACHE_CONTROL });
  });

  app.get('/photos/:id/image', async (c) => {
    const raw = c.req.query('variant') ?? 'display';
    const variant = PUBLIC_IMAGE_VARIANTS.find((v) => v === raw);
    if (!variant) return c.json({ error: 'invalid_variant' }, 400);
    return servePublicImage({
      db: createDb(c.env.DB),
      photos: c.env.PHOTOS,
      images: images(c.env),
      id: c.req.param('id'),
      variant,
    });
  });

  return app;
}

export const publicRoutes = createPublicRoutes();

import {
  effectivePublicSize,
  PUBLIC_DISPLAY_LONG_EDGE,
  PUBLIC_THUMB_LONG_EDGE,
  type PublicImageVariant,
} from '@hereandthen/core';
import { and, eq } from 'drizzle-orm';

import { cloudPhotos, type Db } from '../db';
import { isPubliclyVisible, loadZonesByOwner } from './visibility';

// `GET /public/photos/:id/image?variant=thumb|display`: the only way a photo's pixels leave the
// server. The replica in R2 is never returned as it is: it always goes through the Images binding
// and comes out as a re-encoded image without any metadata.
//
// Why WebP: the binding's output options have no `metadata` switch (that exists for the URL form
// of Cloudflare Images). Cloudflare documents that for every output format except JPEG all
// metadata is discarded, and that JPEG keeps the EXIF copyright tag by default; WebP therefore
// guarantees that no EXIF (GPS position, time, device, serial numbers) and no copyright string
// is passed on. EXIF rotation is applied to the pixels before the metadata is dropped.

export const IMAGE_OUTPUT = { format: 'image/webp', thumbQuality: 80, displayQuality: 85 } as const;

/**
 * Public images may be cached by clients and the edge. Withdrawing a photo takes effect once the
 * cached copy expires, so the lifetime is short: ten minutes, and nothing that serves a copy
 * after that (no `stale-while-revalidate`, which would add its own window on top). The
 * transformation itself is billed per unique image and parameters, not per request.
 */
export const IMAGE_CACHE_CONTROL = 'public, max-age=600';

/** Where the image route gets the Images binding; tests inject a fake through this. */
export type ImagesProvider = (env: { IMAGES?: ImagesBinding }) => ImagesBinding | undefined;

export const defaultImages: ImagesProvider = (env) => env.IMAGES;

const notFound = () => Response.json({ error: 'not_found' }, { status: 404 });

/** Long edge of a variant in px, or null for "as stored" (a `display` image of the original size). */
export function variantLongEdge(
  variant: PublicImageVariant,
  published: {
    publicSize: 'long2048' | 'original' | null;
    replicaQuality: 'original' | 'long2048' | null;
  },
): number | null {
  if (variant === 'thumb') return PUBLIC_THUMB_LONG_EDGE;
  const size = effectivePublicSize(published.publicSize ?? 'long2048', published.replicaQuality);
  return size === 'long2048' ? PUBLIC_DISPLAY_LONG_EDGE : null;
}

export async function servePublicImage(args: {
  db: Db;
  photos: R2Bucket;
  images: ImagesBinding | undefined;
  id: string;
  variant: PublicImageVariant;
}): Promise<Response> {
  const { db, photos, id, variant } = args;
  if (id === '' || id.length > 128) return notFound();

  // Same answer for "no such photo", "not public" and "inside a privacy zone": no detail.
  const row = await db
    .select()
    .from(cloudPhotos)
    .where(and(eq(cloudPhotos.id, id), eq(cloudPhotos.pubVisible, true)))
    .get();
  if (!row || !row.blobKey) return notFound();
  const zones = (await loadZonesByOwner(db, [row.ownerId])).get(row.ownerId) ?? [];
  if (!isPubliclyVisible(row, zones)) return notFound();

  // Without the binding there is nothing safe to return: never fall back to the raw object.
  if (!args.images) return Response.json({ error: 'images_unavailable' }, { status: 503 });

  const object = await photos.get(row.blobKey);
  if (!object) return notFound();

  const longEdge = variantLongEdge(variant, row);
  try {
    let pipeline = args.images.input(object.body);
    if (longEdge !== null) {
      // A box of `longEdge` x `longEdge` that the image fits into, never enlarged.
      pipeline = pipeline.transform({ width: longEdge, height: longEdge, fit: 'scale-down' });
    }
    const result = await pipeline.output({
      format: IMAGE_OUTPUT.format,
      quality: variant === 'thumb' ? IMAGE_OUTPUT.thumbQuality : IMAGE_OUTPUT.displayQuality,
    });
    return new Response(result.image(), {
      headers: {
        'Content-Type': result.contentType(),
        'Cache-Control': IMAGE_CACHE_CONTROL,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // Typically a replica the binding cannot read (not an image, or over its 20 MB input limit).
    console.error('public image transform failed', id, variant, error);
    return Response.json({ error: 'transform_failed' }, { status: 502 });
  }
}

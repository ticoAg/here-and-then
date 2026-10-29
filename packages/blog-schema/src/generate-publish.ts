import {
  countStricterPublic,
  previewPublish,
  type NamedPrivacyZone,
  type PublicOptions,
  type PublishPhoto,
  type PublishPreview,
  type ReplicaQuality,
} from '@hereandthen/core';
import type { BlogDoc } from './doc';
import { collectPhotoIds } from './collect';
import { toPublicDoc } from './public';
import { extractStops } from './stops';

// The numbers of the blog's publish confirmation (prototype 26): what publishing would do right
// now. Pure, so the page only words them.

/** The photos a blog publishes: those its document shows, and its cover. */
export function blogPhotoIds(doc: BlogDoc, coverPhotoId: string | null): string[] {
  const ids = collectPhotoIds(doc);
  return coverPhotoId !== null && !ids.includes(coverPhotoId) ? [...ids, coverPhotoId] : ids;
}

export type BlogPublishPreview = {
  /** Days of the blog. */
  days: number;
  /** Stops of the public route: cards inside a privacy zone are not on it. */
  stops: number;
  /** Stops left off the route because they are inside a privacy zone. */
  stopsInZones: number;
  /** The blog's photos that exist. */
  photos: number;
  /**
   * Of those, photos without a position. The Worker serves only located photos, so they are not
   * in the public blog; `photoPlan` leaves them out and the page says so.
   */
  withoutPosition: number;
  /**
   * What publishing does to the located photos (the same plan as the photo confirmation page).
   * Its `publishable` is the number that become public in the blog.
   */
  photoPlan: PublishPreview;
  /**
   * Photos that are public already and get stricter choices from this blog (never looser):
   * `PublishPhoto.publicChoices` must be set for them.
   */
  stricter: number;
};

export function previewBlogPublish(args: {
  doc: BlogDoc;
  /** The blog's photos that still exist, as the storage planner reads them. */
  photos: readonly PublishPhoto[];
  zones: readonly NamedPrivacyZone[];
  options: PublicOptions;
  /** The 「Cloud 副本画质」 setting that photos without a copy are uploaded with. */
  newReplicaQuality: ReplicaQuality;
}): BlogPublishPreview {
  const all = extractStops(args.doc).length;
  const publicStops = extractStops(
    toPublicDoc(args.doc, {
      visiblePhotoIds: [],
      zones: args.zones,
      options: args.options,
    }),
  ).length;
  const located = args.photos.filter((p) => p.point !== null);
  return {
    days: args.doc.content.length,
    stops: publicStops,
    stopsInZones: Math.max(0, all - publicStops),
    photos: args.photos.length,
    withoutPosition: args.photos.length - located.length,
    photoPlan: previewPublish({
      photos: located,
      zones: args.zones,
      newReplicaQuality: args.newReplicaQuality,
    }),
    stricter: countStricterPublic(args.photos, args.options),
  };
}

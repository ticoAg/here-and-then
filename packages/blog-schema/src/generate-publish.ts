import {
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
  /** What publishing does to those photos (the same plan as the photo confirmation page). */
  photoPlan: PublishPreview;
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
  return {
    days: args.doc.content.length,
    stops: publicStops,
    stopsInZones: Math.max(0, all - publicStops),
    photos: args.photos.length,
    photoPlan: previewPublish({
      photos: args.photos,
      zones: args.zones,
      newReplicaQuality: args.newReplicaQuality,
    }),
  };
}

import { mediaFiles } from '@/platform/media-files';
import { createVideoThumbnail } from '@/platform/video';

import { videoRel, videoThumbRel } from './media-paths';
import type { StagedVideo } from './VideoPanel';

/**
 * Takes a video that is in the app cache (from the camera or the picker) into the note's folder
 * in the document directory and makes its thumbnail. The files of a previous take are removed.
 * `knownDurationMs` is used when the player cannot tell the length.
 */
export async function stageVideo(args: {
  noteId: string;
  cacheUri: string;
  knownDurationMs: number | null;
  previous: StagedVideo | null;
}): Promise<StagedVideo> {
  const stamp = Date.now();
  const mediaRef = videoRel(args.noteId, stamp);
  await mediaFiles.moveInto(args.cacheUri, mediaRef);

  const thumb = await createVideoThumbnail(mediaFiles.uriOf(mediaRef));
  let thumbRef: string | null = null;
  if (thumb) {
    const target = videoThumbRel(args.noteId, stamp);
    try {
      await mediaFiles.moveInto(thumb.uri, target);
      thumbRef = target;
    } catch {
      thumbRef = null;
    }
  }

  if (args.previous) {
    mediaFiles.remove(args.previous.mediaRef);
    if (args.previous.thumbRef) mediaFiles.remove(args.previous.thumbRef);
  }
  return { mediaRef, thumbRef, durationMs: thumb?.durationMs ?? args.knownDurationMs };
}

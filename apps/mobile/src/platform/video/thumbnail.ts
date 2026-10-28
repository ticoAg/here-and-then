import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createVideoPlayer } from 'expo-video';

import type { VideoThumbnail } from './types';

const READY_TIMEOUT_MS = 8_000;
const THUMB_WIDTH = 512;

/**
 * A JPEG still from a local video, taken half a second in (the first frame is often black), and
 * the video's length. expo-video hands out the frame as an in-memory image, so expo-image-manipulator
 * writes it to a file. Resolves to null when the video cannot be decoded.
 */
export async function createVideoThumbnail(videoUri: string): Promise<VideoThumbnail | null> {
  const player = createVideoPlayer({ uri: videoUri });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('video did not load')), READY_TIMEOUT_MS);
      const sub = player.addListener('statusChange', ({ status, error }) => {
        if (status === 'readyToPlay') {
          clearTimeout(timer);
          sub.remove();
          resolve();
        } else if (status === 'error') {
          clearTimeout(timer);
          sub.remove();
          reject(new Error(error?.message ?? 'video error'));
        }
      });
      if (player.status === 'readyToPlay') {
        clearTimeout(timer);
        sub.remove();
        resolve();
      }
    });
    const durationS = player.duration;
    const at = durationS > 1 ? 0.5 : 0;
    const [frame] = await player.generateThumbnailsAsync(at, { maxWidth: THUMB_WIDTH });
    if (!frame) return null;
    const image = await ImageManipulator.manipulate(frame).renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    return {
      uri: saved.uri,
      durationMs: Number.isFinite(durationS) && durationS > 0 ? Math.round(durationS * 1000) : null,
    };
  } catch {
    return null;
  } finally {
    player.release();
  }
}

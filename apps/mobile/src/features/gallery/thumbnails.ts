import { useEffect, useState } from 'react';

import { mediaIndex, type PhotoRef } from '@/platform/media-index';

/**
 * Thumbnails for the gallery grid and the timeline.
 *
 * The platform adapter writes JPEGs to the app cache and returns their `file://` URI; expo-image
 * keeps its own memory and disk cache on top. What this module adds is pacing, because a fast
 * scroll over 20,000 photos would otherwise ask for hundreds of thumbnails at once:
 * - a cell asks only when it is mounted, and a cell that scrolls away before its turn withdraws
 *   the request (FlashList unmounts or recycles cells that leave the viewport);
 * - at most `MAX_CONCURRENT` run at the same time, newest request first, so what is on screen now
 *   goes before what was on screen a moment ago;
 * - resolved URIs are remembered (LRU), so scrolling back is instant and does not touch native code.
 */

/** Long side in px. One size for the grid and the timeline, so both share the cache. */
export const THUMB_SIZE = 256;

const MAX_CONCURRENT = 4;
const MAX_REMEMBERED = 4000;

const remembered = new Map<string, string>();

type Job = {
  key: string;
  ref: PhotoRef;
  /** Cells waiting for this thumbnail. */
  waiters: number;
  started: boolean;
  promise: Promise<string>;
  resolve: (uri: string) => void;
  reject: (e: unknown) => void;
};

const jobs = new Map<string, Job>();
/** Jobs that have not started, oldest first. */
let queue: Job[] = [];
let running = 0;

const keyOf = (ref: PhotoRef) => `${ref.sourceKind}|${ref.sourceId}`;

function remember(key: string, uri: string) {
  remembered.delete(key);
  remembered.set(key, uri);
  if (remembered.size > MAX_REMEMBERED) {
    const oldest = remembered.keys().next().value;
    if (oldest !== undefined) remembered.delete(oldest);
  }
}

function pump() {
  while (running < MAX_CONCURRENT) {
    const job = queue.pop();
    if (!job) return;
    job.started = true;
    running += 1;
    mediaIndex
      .getThumbnailUri(job.ref, THUMB_SIZE)
      .then((uri) => {
        remember(job.key, uri);
        job.resolve(uri);
      }, job.reject)
      .finally(() => {
        running -= 1;
        jobs.delete(job.key);
        pump();
      });
  }
}

/** The thumbnail URI if it is already known, without any native call. */
export function peekThumbnail(ref: PhotoRef): string | undefined {
  const key = keyOf(ref);
  const uri = remembered.get(key);
  if (uri !== undefined) {
    remember(key, uri); // refresh its place in the LRU order
  }
  return uri;
}

/** Asks for a thumbnail. Call `cancel` when the result is no longer needed. */
function requestThumbnail(ref: PhotoRef): { promise: Promise<string>; cancel: () => void } {
  const key = keyOf(ref);
  let job = jobs.get(key);
  if (!job) {
    let resolve!: (uri: string) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Waiters who cancelled never see a rejection; do not report it as unhandled.
    promise.catch(() => undefined);
    job = { key, ref, waiters: 0, started: false, promise, resolve, reject };
    jobs.set(key, job);
    queue.push(job);
  } else if (!job.started) {
    // Asked again: it is wanted now, so it moves to the front of the line.
    queue = queue.filter((j) => j !== job);
    queue.push(job);
  }
  job.waiters += 1;
  pump();
  const mine = job;
  let cancelled = false;
  return {
    promise: mine.promise,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      mine.waiters -= 1;
      if (mine.waiters === 0 && !mine.started) {
        queue = queue.filter((j) => j !== mine);
        jobs.delete(mine.key);
        mine.reject(new Error('cancelled'));
      }
    },
  };
}

export type ThumbnailState =
  { status: 'ready'; uri: string } | { status: 'loading' } | { status: 'failed' };

/**
 * The thumbnail of one photo: `ready` with a `file://` URI, `loading`, or `failed` (the original
 * and its cached thumbnail are both gone or unreadable; the cell shows a placeholder).
 */
export function useThumbnail(ref: PhotoRef): ThumbnailState {
  const { sourceKind, sourceId } = ref;
  const key = keyOf({ sourceKind, sourceId });
  const [resolved, setResolved] = useState<{ key: string; state: ThumbnailState } | null>(null);

  useEffect(() => {
    const photo = { sourceKind, sourceId };
    if (peekThumbnail(photo)) return;
    const k = keyOf(photo);
    let alive = true;
    const { promise, cancel } = requestThumbnail(photo);
    promise.then(
      (uri) => alive && setResolved({ key: k, state: { status: 'ready', uri } }),
      () => alive && setResolved({ key: k, state: { status: 'failed' } }),
    );
    return () => {
      alive = false;
      cancel();
    };
  }, [sourceKind, sourceId]);

  // Derived during render, so a recycled cell never shows the previous photo's thumbnail.
  const known = peekThumbnail({ sourceKind, sourceId });
  if (known) return { status: 'ready', uri: known };
  if (resolved && resolved.key === key) return resolved.state;
  return { status: 'loading' };
}

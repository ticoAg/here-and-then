import {
  replicaResizePlan,
  resizeToFit,
  type ReplicaFailureKind,
  type ReplicaJob,
} from '@hereandthen/db';
import type { ReplicaQuality } from '@hereandthen/core';
import { Directory, File, Paths, UploadTask, UploadType } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { UploadTarget } from './cloud-api';

// Makes the file that goes to the Cloud and puts it on the upload URL. Android only for now: the
// original is addressed through its content URI, built from the index (`sourceId` is never a URI).
// Not exercised by tests: it needs a device.

/** The file cannot be produced. `kind` says whether waiting would help. */
export class ReplicaSourceError extends Error {
  readonly kind: ReplicaFailureKind;
  readonly code: string;

  constructor(kind: ReplicaFailureKind, code: string) {
    super(code);
    this.name = 'ReplicaSourceError';
    this.kind = kind;
    this.code = code;
  }
}

/** The server (or R2) answered the PUT with an error status. */
export class UploadStatusError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`upload ${status}`);
    this.name = 'UploadStatusError';
    this.status = status;
  }
}

/** `content://` URI of the original, or null when it cannot be derived. */
export function originalUri(
  job: Pick<ReplicaJob, 'sourceKind' | 'sourceId' | 'grantRef'>,
): string | null {
  if (job.sourceKind === 'mediastore') {
    // `<volume>:<_ID>` -> content://media/<volume>/images/media/<_ID>
    const i = job.sourceId.lastIndexOf(':');
    if (i <= 0) return null;
    return `content://media/${job.sourceId.slice(0, i)}/images/media/${job.sourceId.slice(i + 1)}`;
  }
  if (job.sourceKind === 'folder' && job.grantRef) {
    // `<authority>/<documentId>` inside the folder's tree: <tree>/document/<documentId>
    const i = job.sourceId.indexOf('/');
    if (i <= 0) return null;
    return `${job.grantRef.replace(/\/+$/, '')}/document/${encodeURIComponent(job.sourceId.slice(i + 1))}`;
  }
  return null;
}

const UNAVAILABLE_CODE = {
  missing: 'originalMissing',
  noAccess: 'originalNoAccess',
  cloudOnly: 'originalCloudOnly',
} as const;

export type PreparedReplica = {
  file: File;
  bytes: number;
  contentType: string;
  quality: ReplicaQuality;
  /** Deletes the temporary files. Always call it. */
  cleanup: () => void;
};

function tempDir(): Directory {
  const dir = new Directory(Paths.cache, 'cloud-upload');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function deleteQuietly(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The cache directory is cleaned by the system anyway.
  }
}

/**
 * The file to upload for a queued photo, in a temporary place. `original`: the original file as it
 * is. `long2048`: a JPEG with the long edge at 2048 px (smaller pictures are sent unchanged).
 * Throws `ReplicaSourceError`: `unavailable` when the original cannot be read at all.
 */
export async function prepareReplica(
  job: ReplicaJob,
  quality: ReplicaQuality,
): Promise<PreparedReplica> {
  if (job.sourceStatus !== 'available') {
    throw new ReplicaSourceError('unavailable', UNAVAILABLE_CODE[job.sourceStatus]);
  }
  const uri = originalUri(job);
  if (!uri) throw new ReplicaSourceError('unavailable', 'originalUnreadable');
  const source = new File(uri);
  if (!source.exists) throw new ReplicaSourceError('unavailable', 'originalMissing');

  const temp: string[] = [];
  const cleanup = () => temp.forEach(deleteQuietly);
  try {
    // A copy in the cache: the upload needs a file of known length, and the image manipulator
    // works on file URIs.
    const copy = new File(tempDir(), `${job.id}.src`);
    await source.copy(copy, { overwrite: true });
    temp.push(copy.uri);
    const originalType = source.type || 'image/jpeg';

    let file = copy;
    let contentType = originalType;
    if (quality === 'long2048') {
      const resized = await resizeLongEdge(job, copy.uri);
      if (resized) {
        temp.push(resized);
        file = new File(resized);
        contentType = 'image/jpeg';
      }
    }
    const bytes = file.size;
    if (bytes <= 0) throw new ReplicaSourceError('unavailable', 'originalUnreadable');
    return { file, bytes, contentType, quality, cleanup };
  } catch (error) {
    cleanup();
    if (error instanceof ReplicaSourceError) throw error;
    // The copy failed. A file that is gone or unreadable will not come back by waiting.
    if (!source.exists) throw new ReplicaSourceError('unavailable', 'originalMissing');
    throw new ReplicaSourceError(
      'transient',
      error instanceof Error ? error.message : 'prepareFailed',
    );
  }
}

/**
 * Re-encodes the picture with its long edge at 2048 px, and returns the file's URI; null when the
 * picture is small enough to go as it is. The image manipulator turns the picture upright, so
 * the size from the index is turned the same way; a result that is still too big (wrong guess
 * about the orientation) is resized once more from the real size.
 */
async function resizeLongEdge(job: ReplicaJob, uri: string): Promise<string | null> {
  const plan = replicaResizePlan(job);
  if (plan.kind === 'keep') return null;
  try {
    let step: { uri: string; width: number; height: number };
    if (plan.kind === 'resize') {
      const context = ImageManipulator.manipulate(uri);
      context.resize('width' in plan ? { width: plan.width } : { height: plan.height });
      const image = await context.renderAsync();
      step = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
    } else {
      // No size in the index: look at the decoded picture.
      const image = await ImageManipulator.manipulate(uri).renderAsync();
      const fit = resizeToFit(image.width, image.height);
      if (!fit) return null;
      const context = ImageManipulator.manipulate(image);
      context.resize(fit);
      step = await (
        await context.renderAsync()
      ).saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.9,
      });
    }
    const again = resizeToFit(step.width, step.height);
    if (!again) return step.uri;
    const context = ImageManipulator.manipulate(step.uri);
    context.resize(again);
    const second = await (
      await context.renderAsync()
    ).saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.9,
    });
    deleteQuietly(step.uri);
    return second.uri;
  } catch (error) {
    // Cannot decode (a format the device does not know): the original is as good as lost for a resize.
    throw new ReplicaSourceError(
      'unavailable',
      error instanceof Error ? `convertFailed: ${error.message}` : 'convertFailed',
    );
  }
}

/** PUTs the file to the URL the Worker gave. Rejects with `UploadStatusError` for a non-2xx answer. */
export async function putReplica(target: UploadTarget, prepared: PreparedReplica): Promise<void> {
  const task = new UploadTask(prepared.file, target.url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: target.headers,
    mimeType: prepared.contentType,
    sessionType: 'foreground',
  });
  const result = await task.uploadAsync();
  if (result.status < 200 || result.status >= 300) throw new UploadStatusError(result.status);
}

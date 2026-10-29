import {
  markReplicaUploaded,
  recordReplicaFailure,
  replicaJobsQuery,
  replicaRetryDelayMs,
  uploadGate,
  type ReplicaFailureKind,
  type ReplicaJob,
} from '@hereandthen/db';

import { db } from '@/db';
import { useSettings } from '@/features/sources/settings-store';
import { network } from '@/platform/network';

import { CloudHttpError, CloudNetworkError, confirmReplica, requestUploadUrl } from './cloud-api';
import { setCloudStatus } from './cloud-status';
import {
  prepareReplica,
  putReplica,
  ReplicaSourceError,
  UploadStatusError,
} from './replica-source';

// The replica upload queue: photos with `replica_state = pendingUpload` are produced, put on the
// URL the Worker gives, confirmed, and marked `uploaded`. Failures are counted per photo
// (`replica_attempts`): transient ones are retried later with a growing delay, the others (and
// the fifth transient one in a row) end in `failed`, which `retryReplica` can queue again.

const BATCH = 20;

/** When a photo may be tried again after a transient failure. Memory only: a restart tries at once. */
const retryAt = new Map<string, number>();

export type QueueOptions = {
  now: () => number;
  isCancelled: () => boolean;
  /** Called between photos; the engine pushes changes made meanwhile there. */
  between: () => Promise<void>;
};

export type QueueResult = {
  uploaded: number;
  /** Why the queue stopped before it was empty: no network, mobile data only, or an auth error. */
  blocked: 'offline' | 'waitingForWifi' | 'unauthorized' | null;
  /** Milliseconds until the first photo that waits for its retry may be tried; null if none. */
  retryInMs: number | null;
};

export async function runUploadQueue(ownerId: string, options: QueueOptions): Promise<QueueResult> {
  const result: QueueResult = { uploaded: 0, blocked: null, retryInMs: null };
  const skipped = new Set<string>();
  for (;;) {
    if (options.isCancelled()) return result;
    const gate = uploadGate({
      wifiOnly: useSettings.getState().cloudWifiOnly,
      network: await network.getNetworkState(),
    });
    setCloudStatus({ offline: gate === 'offline', pausedForWifi: gate === 'waitingForWifi' });
    if (gate !== 'ok') {
      result.blocked = gate;
      return result;
    }

    const now = options.now();
    const pushedAt = useSettings.getState().syncPushedAt;
    let next: ReplicaJob | undefined;
    for (const job of replicaJobsQuery(db, { ownerId, limit: BATCH + skipped.size }).all()) {
      if (skipped.has(job.id)) continue;
      const wait = (retryAt.get(job.id) ?? 0) - now;
      if (wait > 0) {
        result.retryInMs = Math.min(result.retryInMs ?? wait, wait);
        skipped.add(job.id);
        continue;
      }
      // The row has to be on the server before an upload URL can be asked for it.
      if (job.updatedAt > pushedAt) {
        skipped.add(job.id);
        continue;
      }
      next = job;
      break;
    }
    if (!next) return result;

    skipped.add(next.id);
    setCloudStatus({ uploading: true });
    try {
      const outcome = await uploadOne(next);
      if (outcome === 'unauthorized') {
        result.blocked = 'unauthorized';
        return result;
      }
      if (outcome === 'uploaded') result.uploaded += 1;
      if (outcome === 'offline') {
        result.blocked = 'offline';
        return result;
      }
    } finally {
      setCloudStatus({ uploading: false });
    }
    await options.between();
  }
}

type Outcome = 'uploaded' | 'skipped' | 'failed' | 'offline' | 'unauthorized';

async function uploadOne(job: ReplicaJob): Promise<Outcome> {
  const quality = job.replicaQuality ?? useSettings.getState().cloudReplicaQuality;
  let prepared: Awaited<ReturnType<typeof prepareReplica>> | null = null;
  try {
    prepared = await prepareReplica(job, quality);
    const target = await requestUploadUrl(job.id, {
      bytes: prepared.bytes,
      contentType: prepared.contentType,
    });
    await putReplica(target, prepared);
    await confirmReplica(job.id, { quality, bytes: prepared.bytes });
    retryAt.delete(job.id);
    // False when the photo turned local only meanwhile: its pending deletion removes the object.
    return markReplicaUploaded(db, { id: job.id, quality, bytes: prepared.bytes })
      ? 'uploaded'
      : 'skipped';
  } catch (error) {
    return handleFailure(job, error);
  } finally {
    prepared?.cleanup();
  }
}

async function handleFailure(job: ReplicaJob, error: unknown): Promise<Outcome> {
  if (error instanceof CloudHttpError) {
    if (error.status === 401) return 'unauthorized';
    // The photo is not a Cloud photo on the server (any more): its own state is being fixed.
    if (error.code === 'not_cloud') return 'skipped';
  }
  const failure = classify(error);
  // Without a connection nothing is the photo's fault: do not count it.
  if (failure.network && !(await network.getNetworkState()).connected) return 'offline';
  const recorded = recordReplicaFailure(db, {
    id: job.id,
    error: failure.code,
    kind: failure.kind,
  });
  if (recorded?.state === 'pendingUpload') {
    retryAt.set(job.id, Date.now() + replicaRetryDelayMs(recorded.attempts));
  } else {
    retryAt.delete(job.id);
  }
  return 'failed';
}

function classify(error: unknown): { kind: ReplicaFailureKind; code: string; network: boolean } {
  if (error instanceof ReplicaSourceError) {
    return { kind: error.kind, code: error.code, network: false };
  }
  if (error instanceof CloudHttpError) {
    const refused = error.status === 413 || error.status === 422 || error.status === 400;
    return {
      kind: refused ? 'rejected' : 'transient',
      code: error.code ?? `http${error.status}`,
      network: false,
    };
  }
  if (error instanceof UploadStatusError) {
    // 403 is an expired or refused URL: a new one is asked for next time.
    return {
      kind: error.status === 413 ? 'rejected' : 'transient',
      code: `upload${error.status}`,
      network: false,
    };
  }
  const isNetwork = error instanceof CloudNetworkError;
  return {
    kind: 'transient',
    code: isNetwork ? 'network' : error instanceof Error ? error.message.slice(0, 120) : 'unknown',
    network: true,
  };
}

/** Forgets the retry delays (the user asked to retry, or signed in as someone else). */
export function clearRetryDelays() {
  retryAt.clear();
}

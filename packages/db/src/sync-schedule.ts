// The pure decisions of the Cloud sync engine (apps/mobile/src/features/cloud): when to try again,
// how far a push has got, how big a replica is made, and which new photos the automatic Cloud
// sync takes. They live here, away from React Native, so they have tests.

// ---- retry and backoff ----------------------------------------------------------------------

/** Waiting time after the Nth failed sync pass in a row (1 = the first failure). */
export function syncBackoffMs(failures: number, jitter = 0.5): number {
  const base = 5_000;
  const cap = 5 * 60_000;
  const exponent = Math.max(0, Math.min(failures, 16) - 1);
  const delay = Math.min(cap, base * 2 ** exponent);
  // +-20 percent, so several devices do not retry in step. `jitter` is a number in [0, 1).
  return Math.round(delay * (0.8 + 0.4 * jitter));
}

/**
 * Waiting time before the next upload attempt of a photo, after `attempts` failures (>= 1):
 * 30 seconds, doubling, at most 30 minutes.
 */
export function replicaRetryDelayMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts, 12) - 1);
  return Math.min(30 * 60_000, 30_000 * 2 ** exponent);
}

/**
 * Why an upload did not work:
 * - `unavailable`: the original cannot be read (missing, access lost, only in the cloud). Waiting
 *   will not help; the photo fails at once.
 * - `rejected`: the server refused the replica for good (too large, wrong type).
 * - `transient`: network, server error, a refused or expired storage URL. The photo stays queued
 *   (`pendingUpload`) and is tried again later, however often it fails: an outage must not turn
 *   the whole queue into `failed`.
 */
export type ReplicaFailureKind = 'unavailable' | 'rejected' | 'transient';

/**
 * What to do with a photo after a failed upload attempt: `attempts` counts this failure. Only
 * `unavailable` and `rejected` give up (`failed`); a transient failure keeps the photo queued and
 * the retry delay (`replicaRetryDelayMs`) grows with `attempts`.
 */
export function replicaFailureOutcome(
  previousAttempts: number,
  kind: ReplicaFailureKind,
): { attempts: number; state: 'pendingUpload' | 'failed' } {
  const attempts = previousAttempts + 1;
  return { attempts, state: kind === 'transient' ? 'pendingUpload' : 'failed' };
}

/** `waiting` means: do not upload now, and the reason. */
export function uploadGate(args: {
  wifiOnly: boolean;
  network: { connected: boolean; wifi: boolean };
}): 'ok' | 'offline' | 'waitingForWifi' {
  if (!args.network.connected) return 'offline';
  if (args.wifiOnly && !args.network.wifi) return 'waitingForWifi';
  return 'ok';
}

// ---- how far a push has got -----------------------------------------------------------------

/**
 * Tracks one push pass so `syncPushedAt` only moves over rows that are settled. Rows are pushed
 * in `(updated_at, id)` order in pages. `syncPushedAt` may rise to a value when every row with an
 * `updated_at` up to it was accepted (or refused for good, or came back stale), and never past
 * - a row the server did not settle (clock skew: pushed again next time),
 * - the start of the pass: a write during the push has `updated_at` after it, so it is not
 *   skipped, even if it shares the millisecond of a pushed row,
 * - the last row of a full page: rows with the same `updated_at` may still be waiting on the
 *   next page.
 */
export function createPushProgress(args: { pushedAt: number; passStartedAt: number }) {
  let maxSettled = -1;
  let blocked = Number.POSITIVE_INFINITY;
  return {
    /** A row that is done: accepted, refused as invalid, or replaced by the server's row. */
    settled(updatedAt: number) {
      maxSettled = Math.max(maxSettled, updatedAt);
    },
    /** A row that has to be pushed again later. */
    unsettled(updatedAt: number) {
      blocked = Math.min(blocked, updatedAt);
    },
    /**
     * The value to store. `lastUpdatedAt` is the `updated_at` of the last row of the page; pass
     * `null` once the pass has no more rows.
     */
    pushedAt(lastUpdatedAt: number | null): number {
      const reach = lastUpdatedAt === null ? maxSettled : lastUpdatedAt - 1;
      return Math.max(args.pushedAt, Math.min(reach, blocked - 1, args.passStartedAt - 1));
    },
  };
}

// ---- the replica image ----------------------------------------------------------------------

/** Long edge of a `long2048` replica. */
export const REPLICA_LONG_EDGE = 2048;

/**
 * Whether and how a `long2048` replica has to be resized. The index keeps the size as the file
 * records it; with EXIF orientation 5 to 8 the picture is shown turned, so width and height swap.
 * `resize` has the one side to give to the image manipulator, the other follows the aspect ratio.
 * `unknown`: the file has no size in the index; look at the decoded image instead.
 */
export function replicaResizePlan(
  size: { width: number | null; height: number | null; orientation: number | null },
  maxEdge: number = REPLICA_LONG_EDGE,
):
  | { kind: 'keep' }
  | { kind: 'resize'; width: number }
  | { kind: 'resize'; height: number }
  | { kind: 'unknown' } {
  const { width, height, orientation } = size;
  if (width == null || height == null || width <= 0 || height <= 0) return { kind: 'unknown' };
  const turned = orientation != null && orientation >= 5 && orientation <= 8;
  const shownWidth = turned ? height : width;
  const shownHeight = turned ? width : height;
  if (Math.max(shownWidth, shownHeight) <= maxEdge) return { kind: 'keep' };
  return shownWidth >= shownHeight
    ? { kind: 'resize', width: maxEdge }
    : { kind: 'resize', height: maxEdge };
}

/** The side to resize for a decoded image of the given size, or null when it is small enough. */
export function resizeToFit(
  width: number,
  height: number,
  maxEdge: number = REPLICA_LONG_EDGE,
): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= maxEdge) return null;
  return width >= height ? { width: maxEdge } : { height: maxEdge };
}

// ---- new photos for the automatic sync ------------------------------------------------------

/**
 * The smallest UUIDv7 that was made at `ms` or later. Photo ids are UUIDv7 (time first), so
 * `id >= uuidV7Floor(scanStart)` selects the photos a scan has added: ids of photos that were
 * already in the index are older.
 */
export function uuidV7Floor(ms: number): string {
  const hex = Math.max(0, Math.floor(ms)).toString(16).padStart(12, '0').slice(-12);
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
}

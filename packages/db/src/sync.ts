import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  lwwWinner,
  type ReplicaQuality,
  type SyncPhotoRow,
  type SyncPrivacyZoneRow,
} from '@hereandthen/core';
import { chunked, SQL_IN_CHUNK, type SyncSqliteDb } from './db-types';
import { photoRecords, privacyZones, sources, type PrivacyZoneRow } from './schema';
import { replicaWorkSql } from './storage';
import { replicaFailureOutcome, type ReplicaFailureKind } from './sync-schedule';

export * from './sync-schedule';

// Rows to and from the wire (`SyncPhotoRow` / `SyncPrivacyZoneRow` of @hereandthen/core). The
// wire types list the only fields that may leave the device; these mappers copy exactly those and
// nothing else. Source references, trip / event / POI links, and the local bookkeeping
// (`replica_error`, `replica_attempts`) never appear here. Below the mappers are the queries of
// the sync engine (apps/mobile/src/features/cloud): what to push, how pulled rows are applied, and
// the bookkeeping of the replica upload queue.

export type PhotoRecordRow = typeof photoRecords.$inferSelect;

export function toSyncPhotoRow(r: PhotoRecordRow): SyncPhotoRow {
  return {
    id: r.id,
    lat: r.lat,
    lng: r.lng,
    headingDeg: r.headingDeg,
    takenAt: r.takenAt,
    takenOffsetMin: r.takenOffsetMin,
    make: r.make,
    model: r.model,
    focalLengthMm: r.focalLengthMm,
    width: r.width,
    height: r.height,
    orientation: r.orientation,
    correctedLat: r.correctedLat,
    correctedLng: r.correctedLng,
    correctedHeadingDeg: r.correctedHeadingDeg,
    correctedPlaceName: r.correctedPlaceName,
    headingReviewed: r.headingReviewed,
    storageState: r.storageState,
    replicaState: r.replicaState,
    replicaQuality: r.replicaQuality,
    replicaBytes: r.replicaBytes,
    publicLocation: r.publicLocation,
    publicHeading: r.publicHeading,
    publicTime: r.publicTime,
    publicDevice: r.publicDevice,
    publicSize: r.publicSize,
    publishedAt: r.publishedAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  };
}

export function toSyncPrivacyZoneRow(r: PrivacyZoneRow): SyncPrivacyZoneRow {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    lat: r.lat,
    lng: r.lng,
    radiusM: r.radiusM,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  };
}

// ---- push -----------------------------------------------------------------------------------

const c = photoRecords;
const z = privacyZones;

/** Position in the push order `(updated_at, id)`. `id: null` is "everything after this time". */
export type PushCursor = { updatedAt: number; id: string | null };

function afterCursor(
  updatedAt: typeof c.updatedAt | typeof z.updatedAt,
  idColumn: typeof c.id | typeof z.id,
  cursor: PushCursor,
) {
  return cursor.id === null
    ? gt(updatedAt, cursor.updatedAt)
    : or(
        gt(updatedAt, cursor.updatedAt),
        and(eq(updatedAt, cursor.updatedAt), gt(idColumn, cursor.id)),
      );
}

/**
 * Every unowned photo and privacy zone belongs to the signed-in user (decision 2 of docs/tech-stack
 * 7.3, and the same for rows made after the first sign-in: no feature sets an owner when it
 * creates a row). Cloud photos and zones get `updated_at = max(updated_at, now)` so that the push
 * cannot skip them. Rows with another owner are not touched. Call it inside a transaction.
 */
export function claimUnownedForSync(
  db: SyncSqliteDb,
  ownerId: string,
  now: number,
): { photos: number; privacyZones: number } {
  const photos = db
    .update(c)
    .set({
      ownerId,
      updatedAt: sql`CASE WHEN ${c.storageState} <> 'localOnly' THEN max(${c.updatedAt}, ${now}) ELSE ${c.updatedAt} END`,
    })
    .where(isNull(c.ownerId))
    .run().changes as number;
  const zones = db
    .update(z)
    .set({ ownerId, updatedAt: sql`max(${z.updatedAt}, ${now})` })
    .where(isNull(z.ownerId))
    .run().changes as number;
  return { photos, privacyZones: zones };
}

/**
 * The photos to push, oldest change first: the user's Cloud photos changed after `after`, and
 * photos set to local only whose replica is still to be deleted (the server needs to hear that).
 * Photos that never were Cloud photos are not sent.
 */
export function photosToPushQuery(
  db: SyncSqliteDb,
  args: { ownerId: string; after: PushCursor; limit: number },
) {
  return db
    .select()
    .from(c)
    .where(
      and(
        eq(c.ownerId, args.ownerId),
        or(ne(c.storageState, 'localOnly'), eq(c.replicaState, 'pendingDelete')),
        afterCursor(c.updatedAt, c.id, args.after),
      ),
    )
    .orderBy(asc(c.updatedAt), asc(c.id))
    .limit(args.limit);
}

/** The user's privacy zones changed after `after`, deleted ones included. */
export function privacyZonesToPushQuery(
  db: SyncSqliteDb,
  args: { ownerId: string; after: PushCursor; limit: number },
) {
  return db
    .select()
    .from(z)
    .where(and(eq(z.ownerId, args.ownerId), afterCursor(z.updatedAt, z.id, args.after)))
    .orderBy(asc(z.updatedAt), asc(z.id))
    .limit(args.limit);
}

/**
 * Photos whose replica deletion the server has heard of: `replica_state` becomes `none` and the
 * quality and size are cleared. Only a row that is unchanged since the pushed version
 * (`updatedAt`) and still waits for the deletion is touched, so a later change of mind is not
 * lost. `updated_at` is not bumped: this is bookkeeping, the server already has the same state.
 * Returns how many rows were settled.
 */
export function settleReplicaDeletes(
  db: SyncSqliteDb,
  pushed: readonly { id: string; updatedAt: number }[],
): number {
  let settled = 0;
  for (const p of pushed) {
    settled += db
      .update(c)
      .set({
        replicaState: 'none',
        replicaQuality: null,
        replicaBytes: null,
        replicaError: null,
        replicaAttempts: 0,
      })
      .where(and(eq(c.id, p.id), eq(c.replicaState, 'pendingDelete'), eq(c.updatedAt, p.updatedAt)))
      .run().changes as number;
  }
  return settled;
}

// ---- pull -----------------------------------------------------------------------------------

function sameFields<T extends object>(a: T, b: T): boolean {
  return (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);
}

/**
 * Applies photo rows from the server (a pull, or the server row of a stale push). A row is used
 * only for a photo this device has and the user owns, and only when it wins over the local row
 * (`lwwWinner`; an identical row changes nothing). The replica bookkeeping that stays on the
 * device (`replica_error`, `replica_attempts`) restarts when the replica state changes. Call it
 * inside a transaction. Returns the ids that were changed.
 */
export function applyRemotePhotos(
  db: SyncSqliteDb,
  ownerId: string,
  rows: readonly SyncPhotoRow[],
): string[] {
  const changed: string[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const ids of chunked([...byId.keys()], SQL_IN_CHUNK)) {
    const locals = db
      .select()
      .from(c)
      .where(and(eq(c.ownerId, ownerId), inArray(c.id, ids)))
      .all();
    for (const local of locals) {
      const remote = byId.get(local.id);
      if (!remote) continue;
      const localRow = toSyncPhotoRow(local);
      if (sameFields(localRow, remote) || lwwWinner(localRow, remote) !== 'remote') continue;
      const replicaChanged = localRow.replicaState !== remote.replicaState;
      db.update(c)
        .set({
          lat: remote.lat,
          lng: remote.lng,
          headingDeg: remote.headingDeg,
          takenAt: remote.takenAt,
          takenOffsetMin: remote.takenOffsetMin,
          make: remote.make,
          model: remote.model,
          focalLengthMm: remote.focalLengthMm,
          width: remote.width,
          height: remote.height,
          orientation: remote.orientation,
          correctedLat: remote.correctedLat,
          correctedLng: remote.correctedLng,
          correctedHeadingDeg: remote.correctedHeadingDeg,
          correctedPlaceName: remote.correctedPlaceName,
          headingReviewed: remote.headingReviewed,
          storageState: remote.storageState,
          replicaState: remote.replicaState,
          replicaQuality: remote.replicaQuality,
          replicaBytes: remote.replicaBytes,
          publicLocation: remote.publicLocation,
          publicHeading: remote.publicHeading,
          publicTime: remote.publicTime,
          publicDevice: remote.publicDevice,
          publicSize: remote.publicSize,
          publishedAt: remote.publishedAt,
          updatedAt: remote.updatedAt,
          deletedAt: remote.deletedAt,
          ...(replicaChanged && { replicaError: null, replicaAttempts: 0 }),
        })
        .where(eq(c.id, local.id))
        .run();
      changed.push(local.id);
    }
  }
  return changed;
}

/**
 * Applies privacy zone rows from the server: a zone this device does not know is inserted (unless
 * it is already deleted), a known one changes when the server row wins. Zones of another owner
 * are left alone. Call it inside a transaction, then `enforcePrivacyZones` with the active zones.
 * Returns how many zones were inserted or changed.
 */
export function applyRemoteZones(
  db: SyncSqliteDb,
  ownerId: string,
  rows: readonly SyncPrivacyZoneRow[],
): number {
  let changed = 0;
  for (const remote of rows) {
    const local: PrivacyZoneRow | undefined = db
      .select()
      .from(z)
      .where(eq(z.id, remote.id))
      .all()[0];
    if (!local) {
      if (remote.deletedAt !== null) continue;
      db.insert(z)
        .values({ ...remote, ownerId })
        .run();
      changed += 1;
      continue;
    }
    if (local.ownerId !== ownerId) continue;
    const localRow = toSyncPrivacyZoneRow(local);
    if (sameFields(localRow, remote) || lwwWinner(localRow, remote) !== 'remote') continue;
    db.update(z)
      .set({
        name: remote.name,
        kind: remote.kind,
        lat: remote.lat,
        lng: remote.lng,
        radiusM: remote.radiusM,
        updatedAt: remote.updatedAt,
        deletedAt: remote.deletedAt,
      })
      .where(eq(z.id, remote.id))
      .run();
    changed += 1;
  }
  return changed;
}

// ---- the replica upload queue ---------------------------------------------------------------

/**
 * The user's photos waiting for their replica upload, oldest change first. Photos set to local
 * only or deleted meanwhile are left out. Includes `replicaWorkSql` so that the partial index
 * of the queue is used. `after` continues behind a photo already looked at (queue order is
 * `(updated_at, id)`), so a caller that skips photos does not read them again.
 */
export function replicaJobsQuery(
  db: SyncSqliteDb,
  args: { ownerId: string; limit: number; after?: { updatedAt: number; id: string } },
) {
  return db
    .select({
      id: c.id,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      sourceStatus: c.sourceStatus,
      replicaQuality: c.replicaQuality,
      width: c.width,
      height: c.height,
      orientation: c.orientation,
      replicaAttempts: c.replicaAttempts,
      updatedAt: c.updatedAt,
      /** Folder photos: the access grant of the folder (a SAF tree URI), to build the file's URI. */
      grantRef: sources.grantRef,
    })
    .from(c)
    .leftJoin(sources, eq(sources.id, c.dataSourceId))
    .where(
      and(
        replicaWorkSql,
        eq(c.replicaState, 'pendingUpload'),
        eq(c.ownerId, args.ownerId),
        ne(c.storageState, 'localOnly'),
        isNull(c.deletedAt),
        args.after && afterCursor(c.updatedAt, c.id, args.after),
      ),
    )
    .orderBy(asc(c.updatedAt), asc(c.id))
    .limit(args.limit);
}

/** One row of `replicaJobsQuery`. */
export type ReplicaJob =
  ReturnType<typeof replicaJobsQuery> extends { all(): (infer R)[] } ? R : never;

/**
 * The replica is on the server: `uploaded`, with its quality and size. Only a photo that still
 * waits for the upload (or already shows `uploaded`, a pulled row came first) is changed; one that
 * turned local only meanwhile keeps `pendingDelete`. Returns whether the photo is `uploaded`.
 * `updated_at` is not bumped: the server holds the same state, set by the confirm call.
 */
export function markReplicaUploaded(
  db: SyncSqliteDb,
  args: { id: string; quality: ReplicaQuality; bytes: number },
): boolean {
  const changes = db
    .update(c)
    .set({
      replicaState: 'uploaded',
      replicaQuality: args.quality,
      replicaBytes: args.bytes,
      replicaError: null,
      replicaAttempts: 0,
    })
    .where(
      and(
        eq(c.id, args.id),
        inArray(c.replicaState, ['pendingUpload', 'uploaded']),
        ne(c.storageState, 'localOnly'),
      ),
    )
    .run().changes as number;
  return changes > 0;
}

/**
 * Records a failed upload attempt: counts it, stores the error for the retry list, and decides
 * whether the photo gives up (`failed`) or stays `pendingUpload` (`replicaFailureOutcome`).
 * Only a photo that still waits for the upload is changed; null when it does not.
 */
export function recordReplicaFailure(
  db: SyncSqliteDb,
  args: { id: string; error: string; kind: ReplicaFailureKind },
): { attempts: number; state: 'pendingUpload' | 'failed' } | null {
  const row = db
    .select({ attempts: c.replicaAttempts })
    .from(c)
    .where(and(eq(c.id, args.id), eq(c.replicaState, 'pendingUpload')))
    .all()[0];
  if (!row) return null;
  const outcome = replicaFailureOutcome(row.attempts, args.kind);
  db.update(c)
    .set({
      replicaState: outcome.state,
      replicaAttempts: outcome.attempts,
      replicaError: args.error,
    })
    .where(and(eq(c.id, args.id), eq(c.replicaState, 'pendingUpload')))
    .run();
  return outcome;
}

/**
 * "Retry" for photos whose upload gave up: back to `pendingUpload` with a fresh count and
 * `updated_at = now` (so the push carries the new state). Pass the ids to retry, or leave them out
 * for all of the user's failed photos. Photos of another account are left alone. The planner
 * cannot do this (`failed` to the same target is `unchanged`). Returns how many were queued.
 */
export function retryFailedReplicas(
  db: SyncSqliteDb,
  args: { ownerId: string; ids?: readonly string[]; now: number },
): number {
  const base = and(
    or(isNull(c.ownerId), eq(c.ownerId, args.ownerId)),
    eq(c.replicaState, 'failed'),
    ne(c.storageState, 'localOnly'),
    isNull(c.deletedAt),
  );
  const set = {
    replicaState: 'pendingUpload' as const,
    replicaError: null,
    replicaAttempts: 0,
    updatedAt: args.now,
  };
  if (!args.ids) return db.update(c).set(set).where(base).run().changes as number;
  let queued = 0;
  for (const ids of chunked(args.ids, SQL_IN_CHUNK)) {
    queued += db
      .update(c)
      .set(set)
      .where(and(base, inArray(c.id, ids)))
      .run().changes as number;
  }
  return queued;
}

/** Counts for the status the screens show: waiting uploads, failed ones, deletions to confirm. */
export function replicaCountsQuery(db: SyncSqliteDb, ownerId: string) {
  return db
    .select({
      pendingUpload: sql<number>`coalesce(sum(${c.replicaState} = 'pendingUpload' AND ${c.storageState} <> 'localOnly' AND ${c.deletedAt} IS NULL), 0)`,
      failed: sql<number>`coalesce(sum(${c.replicaState} = 'failed' AND ${c.storageState} <> 'localOnly' AND ${c.deletedAt} IS NULL), 0)`,
      pendingDelete: sql<number>`coalesce(sum(${c.replicaState} = 'pendingDelete'), 0)`,
    })
    .from(c)
    .where(and(replicaWorkSql, eq(c.ownerId, ownerId)));
}

// ---- automatic sync -------------------------------------------------------------------------

/**
 * Photos a scan has just added that "新照片自动同步到 Cloud" takes: not deleted, local only,
 * without a replica, original readable, and an id at or after `sinceId` (`uuidV7Floor` of the scan
 * start). Photos the user already decided about are older, so they are not in the result.
 */
export function autoSyncCandidatesQuery(db: SyncSqliteDb, sinceId: string) {
  return db
    .select({ id: c.id })
    .from(c)
    .where(
      and(
        isNull(c.deletedAt),
        eq(c.storageState, 'localOnly'),
        eq(c.replicaState, 'none'),
        eq(c.sourceStatus, 'available'),
        sql`${c.id} >= ${sinceId}`,
      ),
    );
}

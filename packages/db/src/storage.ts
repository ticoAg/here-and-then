import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  narrowPublicOptions,
  narrowsPublicOptions,
  planStorageChange,
  planZoneEnforcement,
  type PrivacyZone,
  type PublicOptions,
  type StoragePlan,
  type StorageState as PlannedStorageState,
  type StoredPublicOptions,
  type TransitionPhoto,
  type TransitionSummary,
} from '@hereandthen/core';
import { chunked, SQL_IN_CHUNK, type SyncSqliteDb } from './db-types';
import { effectiveLatSql, effectiveLngSql } from './effective';
import {
  events,
  notePhotos,
  notes,
  photoRecords,
  pois,
  privacyZones,
  sources,
  trips,
  type ReplicaState,
  type StorageState,
} from './schema';

// Storage state of photos (local only / Cloud private / Cloud public) and the Cloud copy behind it.
//
// The rule: UI changes `storage_state` ONLY through `applyStorageChange`, with a plan made by
// `planStorageChange` of @hereandthen/core. It sets the intent (`storage_state`) and queues the
// work (`replica_state` = pendingUpload / pendingDelete); the sync engine reacts to those and
// finishes the copy. The original file is never touched.

const c = photoRecords;

/**
 * Rows whose Cloud copy has work to do (`pendingUpload`, `pendingDelete`, `failed`). The upload
 * queue partial index only serves queries that include this condition.
 */
export const replicaWorkSql = sql`${c.replicaState} NOT IN ('none', 'uploaded')`;

/** Counts for the three cards of the permissions screen (12), over photos that are not deleted. */
export type StorageSummary = Record<StorageState, number> & { total: number };

export function storageSummaryQuery(db: SyncSqliteDb) {
  return db
    .select({
      total: count(),
      localOnly: sql<number>`coalesce(sum(${c.storageState} = 'localOnly'), 0)`,
      cloudPrivate: sql<number>`coalesce(sum(${c.storageState} = 'cloudPrivate'), 0)`,
      cloudPublic: sql<number>`coalesce(sum(${c.storageState} = 'cloudPublic'), 0)`,
    })
    .from(c)
    .where(isNull(c.deletedAt));
}

/** What `planStorageChange` needs for the given photos: state and effective position. */
export function transitionPhotosQuery(db: SyncSqliteDb, ids: readonly string[]) {
  return db
    .select({
      id: c.id,
      storageState: c.storageState,
      replicaState: c.replicaState,
      lat: effectiveLatSql,
      lng: effectiveLngSql,
    })
    .from(c)
    .where(and(isNull(c.deletedAt), inArray(c.id, [...ids])));
}

type TransitionRow = {
  id: string;
  storageState: StorageState;
  replicaState: ReplicaState;
  lat: number | null;
  lng: number | null;
};

/** Row of `transitionPhotosQuery` to the planner's input. */
export function toTransitionPhoto(row: TransitionRow): TransitionPhoto {
  return {
    id: row.id,
    storageState: row.storageState,
    replicaState: row.replicaState,
    point: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
  };
}

/** Runs `transitionPhotosQuery` in chunks. Order follows `ids`; unknown or deleted ids are left out. */
export function loadTransitionPhotos(db: SyncSqliteDb, ids: readonly string[]): TransitionPhoto[] {
  const found = new Map<string, TransitionPhoto>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    for (const row of transitionPhotosQuery(db, chunk).all()) {
      found.set(row.id, toTransitionPhoto(row));
    }
  }
  return ids.flatMap((id) => {
    const photo = found.get(id);
    return photo ? [photo] : [];
  });
}

/** Cloud public photos with a position: the ones a new or changed privacy zone may affect. */
export function publicLocatedPhotosQuery(db: SyncSqliteDb) {
  return db
    .select({
      id: c.id,
      storageState: c.storageState,
      replicaState: c.replicaState,
      lat: effectiveLatSql,
      lng: effectiveLngSql,
    })
    .from(c)
    .where(
      and(
        isNull(c.deletedAt),
        eq(c.storageState, 'cloudPublic'),
        sql`${effectiveLatSql} IS NOT NULL AND ${effectiveLngSql} IS NOT NULL`,
      ),
    );
}

/**
 * Writes a plan made by `planStorageChange` for photos that are not deleted. Call it inside a
 * transaction. For every photo the plan changes (not `unchanged` / `skippedPrivacyZone`):
 * - `storage_state`, `replica_state` and `updated_at` are set;
 * - a photo that newly needs a copy (`pendingUpload`, not already queued) gets `replica_quality`
 *   from the plan and a cleared `replica_error` / `replica_attempts`;
 * - publishing (`publish`, `uploadAndPublish`) stores the plan's public options and `published_at`;
 *   they are kept when the photo is made private again.
 * Returns the number of photos written. The summary for the user is `plan.summary`.
 */
export function applyStorageChange(db: SyncSqliteDb, plan: StoragePlan, now: number): number {
  const options = plan.publicOptions;
  // One UPDATE per (target state, replica state, publishes) combination, in chunks of ids.
  const groups = new Map<
    string,
    {
      storageState: PlannedStorageState;
      replicaState: ReplicaState;
      publish: boolean;
      ids: string[];
    }
  >();
  for (const p of plan.photos) {
    if (p.action === 'unchanged' || p.action === 'skippedPrivacyZone') continue;
    const publish = p.action === 'publish' || p.action === 'uploadAndPublish';
    const key = `${p.storageState}|${p.replicaState}|${publish}`;
    const group = groups.get(key) ?? {
      storageState: p.storageState,
      replicaState: p.replicaState,
      publish,
      ids: [],
    };
    group.ids.push(p.id);
    groups.set(key, group);
  }

  let written = 0;
  for (const g of groups.values()) {
    const newCopy = g.replicaState === 'pendingUpload';
    for (const ids of chunked(g.ids, SQL_IN_CHUNK)) {
      db.update(c)
        .set({
          storageState: g.storageState,
          replicaState: g.replicaState,
          updatedAt: now,
          ...(newCopy && {
            // Keep the queue entry of a photo that already waits for its upload as it is.
            replicaQuality: sql`CASE WHEN ${c.replicaState} = 'pendingUpload' THEN ${c.replicaQuality} ELSE ${plan.replicaQuality} END`,
            replicaError: sql`CASE WHEN ${c.replicaState} = 'pendingUpload' THEN ${c.replicaError} ELSE NULL END`,
            replicaAttempts: sql`CASE WHEN ${c.replicaState} = 'pendingUpload' THEN ${c.replicaAttempts} ELSE 0 END`,
          }),
          ...(g.publish &&
            options && {
              publicLocation: options.location,
              publicHeading: options.heading,
              publicTime: options.time,
              publicDevice: options.device,
              publicSize: options.size,
              publishedAt: now,
            }),
        })
        .where(and(isNull(c.deletedAt), inArray(c.id, ids)))
        .run();
      written += ids.length;
    }
  }
  return written;
}

/**
 * Plans and applies a storage change for the given photo ids in one go (loads their state and
 * position, plans, writes). The plan is returned for the summary message.
 */
export function changeStorage(
  db: SyncSqliteDb,
  args: Omit<Parameters<typeof planStorageChange>[0], 'photos'> & {
    ids: readonly string[];
    now: number;
  },
): StoragePlan {
  const { ids, now, ...rest } = args;
  const plan = planStorageChange({ ...rest, photos: loadTransitionPhotos(db, ids) });
  applyStorageChange(db, plan, now);
  return plan;
}

export type { TransitionSummary };

/**
 * Splits photo ids by who may change them: `own` are photos without an owner or owned by
 * `ownerId`, `foreign` belong to another account (the second account on the same phone). Photos
 * that are deleted or unknown are in neither. With `ownerId = null` (signed out) only photos
 * without an owner are `own`. The sync engine never pushes a foreign photo, so a Cloud change
 * queued for one would never run.
 */
export function splitByOwner(
  db: SyncSqliteDb,
  ids: readonly string[],
  ownerId: string | null,
): { own: string[]; foreign: string[] } {
  const rows = new Map<string, string | null>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    for (const r of db
      .select({ id: c.id, ownerId: c.ownerId })
      .from(c)
      .where(and(isNull(c.deletedAt), inArray(c.id, chunk)))
      .all()) {
      rows.set(r.id, r.ownerId);
    }
  }
  const own: string[] = [];
  const foreign: string[] = [];
  for (const id of ids) {
    if (!rows.has(id)) continue;
    const owner = rows.get(id) ?? null;
    (owner === null || owner === ownerId ? own : foreign).push(id);
  }
  return { own, foreign };
}

/**
 * `changeStorage` for the photos `ownerId` may change (`splitByOwner`). Photos of another account
 * are left as they are; `foreign` says how many (tell the user). `plan.summary.total` counts only
 * the photos that were planned.
 */
export function changeOwnStorage(
  db: SyncSqliteDb,
  args: Parameters<typeof changeStorage>[1] & { ownerId: string | null },
): { plan: StoragePlan; foreign: number } {
  const { ownerId, ids, ...rest } = args;
  const { own, foreign } = splitByOwner(db, ids, ownerId);
  return { plan: changeStorage(db, { ...rest, ids: own }), foreign: foreign.length };
}

/**
 * First sign-in (decision 2): every local row without an owner now belongs to `ownerId`. Call it
 * inside a transaction, after sign-in. Rows with another owner are not touched. `localOnly`
 * photos get an owner too but are never pushed (the push query selects `storage_state <>
 * 'localOnly'`). Claimed photos that are already Cloud photos, and all claimed privacy zones, get
 * `updated_at = now` so that the next push picks them up. Returns the rows claimed.
 */
export function claimUnowned(
  db: SyncSqliteDb,
  ownerId: string,
  now: number,
): { photoRecords: number; privacyZones: number; other: number } {
  const photos = db
    .update(c)
    .set({
      ownerId,
      updatedAt: sql`CASE WHEN ${c.storageState} <> 'localOnly' THEN ${now} ELSE ${c.updatedAt} END`,
    })
    .where(isNull(c.ownerId))
    .run().changes as number;
  const zones = db
    .update(privacyZones)
    .set({ ownerId, updatedAt: now })
    .where(isNull(privacyZones.ownerId))
    .run().changes as number;
  const other =
    (db.update(sources).set({ ownerId }).where(isNull(sources.ownerId)).run().changes as number) +
    (db.update(trips).set({ ownerId }).where(isNull(trips.ownerId)).run().changes as number) +
    (db.update(events).set({ ownerId }).where(isNull(events.ownerId)).run().changes as number) +
    (db.update(pois).set({ ownerId }).where(isNull(pois.ownerId)).run().changes as number) +
    (db.update(notes).set({ ownerId }).where(isNull(notes.ownerId)).run().changes as number) +
    (db.update(notePhotos).set({ ownerId }).where(isNull(notePhotos.ownerId)).run()
      .changes as number);
  return { photoRecords: photos, privacyZones: zones, other };
}

/**
 * After a zone was added or changed (decision 6): every Cloud public photo that now lies inside a
 * zone becomes Cloud private at once, replica kept. Pass all current zones. Call it inside a
 * transaction. Returns how many photos were taken off the public map (tell the user).
 */
export function enforcePrivacyZones(
  db: SyncSqliteDb,
  zones: readonly PrivacyZone[],
  now: number,
): number {
  if (zones.length === 0) return 0;
  const photos = publicLocatedPhotosQuery(db).all().map(toTransitionPhoto);
  const plan = planZoneEnforcement(photos, zones);
  applyStorageChange(db, plan, now);
  return plan.summary.unpublish;
}

/** The public choices stored on photos, by id (deleted and unknown ids left out). */
export function publicChoicesOf(
  db: SyncSqliteDb,
  ids: readonly string[],
): Map<string, StoredPublicOptions & { storageState: StorageState }> {
  const out = new Map<string, StoredPublicOptions & { storageState: StorageState }>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    for (const r of db
      .select({
        id: c.id,
        storageState: c.storageState,
        location: c.publicLocation,
        heading: c.publicHeading,
        time: c.publicTime,
        device: c.publicDevice,
        size: c.publicSize,
      })
      .from(c)
      .where(and(isNull(c.deletedAt), inArray(c.id, chunk)))
      .all()) {
      const { id, ...choices } = r;
      out.set(id, choices);
    }
  }
  return out;
}

/**
 * Re-publishing a blog (docs/tech-stack.md 7.4, decision 6): photos of the blog that are public
 * already are `unchanged` for `planStorageChange`, so the choices of the blog's publish page would
 * never reach them. This applies them where they narrow what the photo shows (`narrowPublicOptions`:
 * per field the more private of the two) and never widens. A narrowed photo gets `updated_at = now`
 * so the next push carries it. Only photos `ownerId` may change (`splitByOwner`), and only Cloud
 * public ones. Call it inside a transaction. Returns how many photos got stricter settings (tell
 * the user).
 */
export function narrowOwnPublicPhotos(
  db: SyncSqliteDb,
  args: { ids: readonly string[]; options: PublicOptions; ownerId: string | null; now: number },
): number {
  const { own } = splitByOwner(db, args.ids, args.ownerId);
  const choices = publicChoicesOf(db, own);
  let narrowed = 0;
  for (const [id, current] of choices) {
    if (current.storageState !== 'cloudPublic') continue;
    const next = narrowPublicOptions(current, args.options);
    if (!narrowsPublicOptions(current, args.options)) continue;
    db.update(c)
      .set({
        publicLocation: next.location,
        publicHeading: next.heading,
        publicTime: next.time,
        publicDevice: next.device,
        publicSize: next.size,
        updatedAt: args.now,
      })
      .where(and(isNull(c.deletedAt), eq(c.id, id), eq(c.storageState, 'cloudPublic')))
      .run();
    narrowed += 1;
  }
  return narrowed;
}

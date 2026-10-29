import {
  lwwWinner,
  parseSyncPhotoRow,
  parseSyncPrivacyZoneRow,
  SYNC_MAX_CLOCK_SKEW_MS,
  SYNC_PULL_DEFAULT_LIMIT,
  SYNC_PULL_MAX_LIMIT,
  SYNC_PUSH_MAX_BLOGS,
  SYNC_PUSH_MAX_ROWS,
  type PrivacyZone,
  type SyncPhotoRow,
  type SyncPrivacyZoneRow,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncRejection,
} from '@hereandthen/core';
import type { BatchItem } from 'drizzle-orm/batch';
import { and, asc, eq, getTableColumns, gt, inArray, isNull, or, sql } from 'drizzle-orm';

import {
  blogs,
  bumpServerSeq,
  cloudPhotos,
  createDb,
  currentServerSeq,
  privacyZones,
  publicColumnsFor,
  readServerSeq,
  type CloudPhotoRow,
  type Db,
  type PrivacyZoneRow,
} from '../db';
import { toSyncBlog } from '../blogs/convert';
import { pushBlogRows } from '../blogs/push';
import { recomputeBlogColumns } from '../blogs/store';
import { blobKeyFor, isValidId, sameRow, toSyncPhoto, toSyncZone } from './convert';

// The sync endpoints (docs/tech-stack.md 7.3, 「同步模型」): `POST /cloud/sync/push` and
// `POST /cloud/sync/pull`. Everything is scoped by the signed-in user.

/** Statements per `db.batch`: 2 per row (the counter bump and the write). */
const ROWS_PER_BATCH = 50;
/** Ids per `IN (...)` lookup; D1 allows 100 bound parameters per statement. */
const LOOKUP_CHUNK = 80;
/** Blogs per pull page at most (their documents are large). */
const PULL_BLOGS_PER_PAGE = 5;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type BatchStatements = [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]];
async function runBatch(db: Db, statements: BatchItem<'sqlite'>[]) {
  if (statements.length > 0) await db.batch(statements as BatchStatements);
}

/** `excluded.<column>` for every column of a table except those in `skip`: the upsert's SET list. */
function excludedColumns<T extends Record<string, { name: string }>>(
  columns: T,
  skip: readonly string[],
): Record<string, ReturnType<typeof sql.raw>> {
  const set: Record<string, ReturnType<typeof sql.raw>> = {};
  for (const [key, column] of Object.entries(columns)) {
    if (!skip.includes(key)) set[key] = sql.raw(`excluded."${column.name}"`);
  }
  return set;
}

const photoColumns = getTableColumns(cloudPhotos);
const zoneColumns = getTableColumns(privacyZones);

type PushContext = {
  DB: D1Database;
  PHOTOS: R2Bucket;
};

export type PushResult =
  { status: 200; body: SyncPushResponse } | { status: 400 | 413; body: { error: string } };

/** The `id` of a row that failed validation, for the rejection entry; empty if it has none. */
function rawId(value: unknown): string {
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : '';
}

async function loadZones(db: Db, ids: readonly string[]): Promise<Map<string, PrivacyZoneRow>> {
  const found = new Map<string, PrivacyZoneRow>();
  for (const part of chunks(ids, LOOKUP_CHUNK)) {
    for (const row of await db.select().from(privacyZones).where(inArray(privacyZones.id, part))) {
      found.set(row.id, row);
    }
  }
  return found;
}

async function loadPhotos(db: Db, ids: readonly string[]): Promise<Map<string, CloudPhotoRow>> {
  const found = new Map<string, CloudPhotoRow>();
  for (const part of chunks(ids, LOOKUP_CHUNK)) {
    for (const row of await db.select().from(cloudPhotos).where(inArray(cloudPhotos.id, part))) {
      found.set(row.id, row);
    }
  }
  return found;
}

/** The owner's current zones, as the pure rules take them. */
async function activeZonesOf(db: Db, ownerId: string): Promise<PrivacyZone[]> {
  const rows = await db
    .select({ lat: privacyZones.lat, lng: privacyZones.lng, radiusM: privacyZones.radiusM })
    .from(privacyZones)
    .where(and(eq(privacyZones.ownerId, ownerId), isNull(privacyZones.deletedAt)));
  return rows;
}

/** Rounds of `recomputePublicColumns` on rows that a push changed under it. */
const RECOMPUTE_ROUNDS = 3;

/**
 * Derives the `pub_*` columns of all the owner's photos again after their zones changed. Only
 * photos that are or could become public are looked at. These columns are not part of the wire
 * rows, so no `server_seq` is spent on them.
 *
 * Each update is guarded by the `server_seq` of the row it was computed from, so a push or a
 * replica confirm that lands meanwhile (and derived its own `pub_*` columns) is never overwritten
 * with columns of the older row. A row that lost the race is read again and recomputed from the
 * fresh row; after `RECOMPUTE_ROUNDS` rounds it is left to the write that won. Returns how many
 * rows were updated.
 */
export async function recomputePublicColumns(db: Db, ownerId: string): Promise<number> {
  const zones = await activeZonesOf(db, ownerId);
  let pending = await db
    .select()
    .from(cloudPhotos)
    .where(
      and(
        eq(cloudPhotos.ownerId, ownerId),
        or(eq(cloudPhotos.storageState, 'cloudPublic'), eq(cloudPhotos.pubVisible, true)),
      ),
    );
  let written = 0;
  for (let round = 0; round < RECOMPUTE_ROUNDS && pending.length > 0; round++) {
    const lost: string[] = [];
    for (const part of chunks(pending, 100)) {
      const changed = part.filter((photo) => {
        const columns = publicColumnsFor(photo, zones);
        return !sameRow(columns, pick(photo, columns));
      });
      if (changed.length === 0) continue;
      const results = (await db.batch(
        changed.map((photo) =>
          db
            .update(cloudPhotos)
            .set(publicColumnsFor(photo, zones))
            .where(and(eq(cloudPhotos.id, photo.id), eq(cloudPhotos.serverSeq, photo.serverSeq)))
            .returning({ id: cloudPhotos.id }),
        ) as unknown as BatchStatements,
      )) as unknown as { id: string }[][];
      changed.forEach((photo, i) => {
        if (results[i]?.length) written += 1;
        else lost.push(photo.id);
      });
    }
    pending = [];
    for (const ids of chunks(lost, LOOKUP_CHUNK)) {
      pending.push(...(await db.select().from(cloudPhotos).where(inArray(cloudPhotos.id, ids))));
    }
  }
  return written;
}

function pick<T extends object, K extends object>(from: T, shape: K): K {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(shape)) out[key] = (from as Record<string, unknown>)[key];
  return out as K;
}

// ---- clock skew and withdrawals -------------------------------------------------------------

/**
 * A pushed photo row that gives the public less than the stored one: a public photo that stops
 * being public, a photo that is deleted, or one that becomes local only (its replica goes).
 */
function narrowsPhoto(stored: SyncPhotoRow, incoming: SyncPhotoRow): boolean {
  const storedPublic = stored.deletedAt === null && stored.storageState === 'cloudPublic';
  const incomingPublic = incoming.deletedAt === null && incoming.storageState === 'cloudPublic';
  return (
    (storedPublic && !incomingPublic) ||
    (stored.deletedAt === null && incoming.deletedAt !== null) ||
    (stored.storageState !== 'localOnly' && incoming.storageState === 'localOnly')
  );
}

/**
 * A pushed zone row that protects more than the stored one: a zone that is added again after it
 * was deleted, or the same place with a larger radius. (A zone that moves or shrinks, or is
 * deleted, exposes something and stays an ordinary last-write-wins change.)
 */
function narrowsZone(stored: SyncPrivacyZoneRow, incoming: SyncPrivacyZoneRow): boolean {
  if (incoming.deletedAt !== null) return false;
  if (stored.deletedAt !== null) return true;
  return (
    incoming.lat === stored.lat && incoming.lng === stored.lng && incoming.radiusM > stored.radiusM
  );
}

/**
 * Whether a row that lost last-write-wins is still taken because it narrows exposure. A device
 * whose clock runs ahead must not be able to undo a withdrawal made on a device with a correct
 * one, so such a row wins when its `updatedAt` is no more than `SYNC_MAX_CLOCK_SKEW_MS` behind the
 * stored one. It is stored as `max(incoming, stored + 1)`: newer than the stored row, so that
 * `lwwWinner` on every device (the pushing one too, on its pull) adopts it.
 */
function narrowingUpdatedAt(
  stored: { updatedAt: number },
  incoming: { updatedAt: number },
): number | null {
  if (incoming.updatedAt < stored.updatedAt - SYNC_MAX_CLOCK_SKEW_MS) return null;
  return Math.max(incoming.updatedAt, stored.updatedAt + 1);
}

type Normalized = {
  row: SyncPhotoRow;
  blobKey: string | null;
  /** The replica object has to go (local only, deleted). */
  deleteBlob: boolean;
};

/**
 * What the server stores for a pushed photo. The client may not claim a replica: `uploaded` is
 * set by the confirm endpoint, or verified against the bucket here; a push never lowers an
 * `uploaded` replica that the confirm endpoint set (a push built before the confirm would).
 */
async function normalizePhoto(
  bucket: R2Bucket,
  ownerId: string,
  row: SyncPhotoRow,
  stored: CloudPhotoRow | undefined,
): Promise<Normalized> {
  if (row.storageState === 'localOnly' || row.deletedAt !== null) {
    return {
      row: { ...row, replicaState: 'none', replicaQuality: null, replicaBytes: null },
      blobKey: null,
      deleteBlob: true,
    };
  }
  const key = blobKeyFor(ownerId, row.id);
  if (stored?.replicaState === 'uploaded') {
    // Keep what the confirm endpoint recorded, whatever state the client had when it pushed.
    return {
      row: {
        ...row,
        replicaState: 'uploaded',
        replicaQuality: stored.replicaQuality,
        replicaBytes: stored.replicaBytes,
      },
      blobKey: key,
      deleteBlob: false,
    };
  }
  if (row.replicaState === 'uploaded') {
    const head = await bucket.head(key);
    if (head) {
      return {
        row: {
          ...row,
          replicaState: 'uploaded',
          replicaQuality: row.replicaQuality ?? 'original',
          replicaBytes: head.size,
        },
        blobKey: key,
        deleteBlob: false,
      };
    }
    return {
      row: { ...row, replicaState: 'pendingUpload', replicaBytes: null },
      blobKey: null,
      deleteBlob: false,
    };
  }
  return {
    row: {
      ...row,
      replicaState: row.replicaState === 'pendingDelete' ? 'none' : row.replicaState,
      replicaQuality: row.replicaState === 'pendingDelete' ? null : row.replicaQuality,
      replicaBytes: null,
    },
    blobKey: null,
    deleteBlob: false,
  };
}

function photoUpsert(
  db: Db,
  ownerId: string,
  n: Normalized,
  zones: readonly PrivacyZone[],
): BatchItem<'sqlite'> {
  const values = {
    ...n.row,
    ownerId,
    blobKey: n.blobKey,
    ...publicColumnsFor(n.row, zones),
    serverSeq: currentServerSeq,
  };
  return db
    .insert(cloudPhotos)
    .values(values)
    .onConflictDoUpdate({
      target: cloudPhotos.id,
      set: excludedColumns(photoColumns, ['id', 'ownerId']),
      // A row id that belongs to someone else is never overwritten.
      setWhere: eq(cloudPhotos.ownerId, ownerId),
    });
}

function zoneUpsert(db: Db, ownerId: string, row: SyncPrivacyZoneRow): BatchItem<'sqlite'> {
  return db
    .insert(privacyZones)
    .values({ ...row, ownerId, serverSeq: currentServerSeq })
    .onConflictDoUpdate({
      target: privacyZones.id,
      set: excludedColumns(zoneColumns, ['id', 'ownerId']),
      setWhere: eq(privacyZones.ownerId, ownerId),
    });
}

/**
 * `POST /cloud/sync/push`. Zones first (and the public columns of the owner's photos follow the
 * new zones), then photos. Each row is judged on its own: owner guard, clock, last write wins
 * against the stored row. Accepted rows get the next `server_seq` in the same batch as their write.
 */
export async function pushRows(
  env: PushContext,
  userId: string,
  body: unknown,
  now: number,
): Promise<PushResult> {
  const input = body as { photos?: unknown; privacyZones?: unknown; blogs?: unknown } | null;
  if (!input || !Array.isArray(input.photos) || !Array.isArray(input.privacyZones)) {
    return { status: 400, body: { error: 'invalid_body' } };
  }
  // `blogs` (M4) is optional: a client of M3 does not send it and does not get it back.
  if (input.blogs !== undefined && !Array.isArray(input.blogs)) {
    return { status: 400, body: { error: 'invalid_body' } };
  }
  const blogRows: unknown[] = input.blogs ?? [];
  if (
    input.photos.length + input.privacyZones.length > SYNC_PUSH_MAX_ROWS ||
    blogRows.length > SYNC_PUSH_MAX_BLOGS
  ) {
    return { status: 413, body: { error: 'too_many_rows' } };
  }

  const db = createDb(env.DB);
  const response: SyncPushResponse = {
    accepted: { photos: [], privacyZones: [] },
    rejected: { photos: [], privacyZones: [] },
  };
  const futureLimit = now + SYNC_MAX_CLOCK_SKEW_MS;
  const fromTheFuture = (r: { updatedAt: number; deletedAt: number | null }) =>
    r.updatedAt > futureLimit || (r.deletedAt !== null && r.deletedAt > futureLimit);

  // ---- privacy zones --------------------------------------------------------------------------
  const zoneRows: SyncPrivacyZoneRow[] = [];
  for (const raw of input.privacyZones) {
    const row = parseSyncPrivacyZoneRow(raw);
    if (!row || !isValidId(row.id)) {
      response.rejected.privacyZones.push({ id: rawId(raw), reason: 'invalid' });
    } else if (fromTheFuture(row)) {
      response.rejected.privacyZones.push({ id: row.id, reason: 'clockSkew' });
    } else {
      zoneRows.push(row);
    }
  }
  const storedZones = await loadZones(
    db,
    zoneRows.map((z) => z.id),
  );
  const zoneWrites: BatchItem<'sqlite'>[][] = [];
  for (let row of zoneRows) {
    const stored = storedZones.get(row.id);
    if (stored && stored.ownerId !== userId) {
      response.rejected.privacyZones.push({ id: row.id, reason: 'invalid' });
      continue;
    }
    if (stored) {
      const current = toSyncZone(stored);
      if (sameRow(current, row)) {
        response.accepted.privacyZones.push(row.id);
        continue;
      }
      if (lwwWinner(current, row) === 'local') {
        const updatedAt = narrowsZone(current, row) ? narrowingUpdatedAt(current, row) : null;
        if (updatedAt === null) {
          response.rejected.privacyZones.push({ id: row.id, reason: 'stale', server: current });
          continue;
        }
        row = { ...row, updatedAt };
      }
    }
    zoneWrites.push([bumpServerSeq(db), zoneUpsert(db, userId, row)]);
    // A later copy of the same id in this request is judged against this one.
    storedZones.set(row.id, { ...row, ownerId: userId, serverSeq: 0 });
    response.accepted.privacyZones.push(row.id);
  }
  for (const part of chunks(zoneWrites, ROWS_PER_BATCH)) await runBatch(db, part.flat());
  if (zoneWrites.length > 0) {
    await recomputePublicColumns(db, userId);
    // A zone can cover a stop of a public blog (or stop covering it): its route follows.
    await recomputeBlogColumns(db, userId, await activeZonesOf(db, userId));
  }

  // ---- photos ---------------------------------------------------------------------------------
  const photoRows: SyncPhotoRow[] = [];
  for (const raw of input.photos) {
    const row = parseSyncPhotoRow(raw);
    if (!row || !isValidId(row.id)) {
      response.rejected.photos.push({ id: rawId(raw), reason: 'invalid' });
    } else if (fromTheFuture(row)) {
      response.rejected.photos.push({ id: row.id, reason: 'clockSkew' });
    } else {
      photoRows.push(row);
    }
  }
  const storedPhotos = await loadPhotos(
    db,
    photoRows.map((p) => p.id),
  );
  const zones = await activeZonesOf(db, userId);
  const photoWrites: BatchItem<'sqlite'>[][] = [];
  const blobsToDelete: string[] = [];
  for (const row of photoRows) {
    const stored = storedPhotos.get(row.id);
    if (stored && stored.ownerId !== userId) {
      response.rejected.photos.push({ id: row.id, reason: 'invalid' });
      continue;
    }
    let normalized = await normalizePhoto(env.PHOTOS, userId, row, stored);
    if (!stored && normalized.deleteBlob) {
      // A photo that never was in the Cloud and is local only (or deleted) again: there is
      // nothing to keep, and its metadata should not reach the server. Only a stray object goes.
      blobsToDelete.push(blobKeyFor(userId, row.id));
      response.accepted.photos.push(row.id);
      continue;
    }
    if (stored) {
      const current = toSyncPhoto(stored);
      if (sameRow(current, normalized.row)) {
        response.accepted.photos.push(row.id);
        continue;
      }
      if (lwwWinner(current, normalized.row) === 'local') {
        const updatedAt = narrowsPhoto(current, normalized.row)
          ? narrowingUpdatedAt(current, normalized.row)
          : null;
        if (updatedAt === null) {
          const rejection: SyncRejection<SyncPhotoRow> = {
            id: row.id,
            reason: 'stale',
            server: current,
          };
          response.rejected.photos.push(rejection);
          continue;
        }
        normalized = { ...normalized, row: { ...normalized.row, updatedAt } };
      }
    }
    photoWrites.push([bumpServerSeq(db), photoUpsert(db, userId, normalized, zones)]);
    if (normalized.deleteBlob) blobsToDelete.push(blobKeyFor(userId, row.id));
    storedPhotos.set(row.id, {
      ...normalized.row,
      ownerId: userId,
      blobKey: normalized.blobKey,
      serverSeq: 0,
      ...publicColumnsFor(normalized.row, zones),
    });
    response.accepted.photos.push(row.id);
  }
  // The objects go first: if the write fails the client pushes the same rows again.
  if (blobsToDelete.length > 0) await env.PHOTOS.delete(blobsToDelete);
  for (const part of chunks(photoWrites, ROWS_PER_BATCH)) await runBatch(db, part.flat());

  // ---- blogs (M4) -----------------------------------------------------------------------------
  if (input.blogs !== undefined) {
    await pushBlogRows({ db, userId, now, zones, narrowingUpdatedAt }, blogRows, response);
  }
  return { status: 200, body: response };
}

// ---- pull -----------------------------------------------------------------------------------

export type PullResult =
  { status: 200; body: SyncPullResponse } | { status: 400; body: { error: string } };

/**
 * `POST /cloud/sync/pull`: the owner's rows after `cursor` in `server_seq` order. A page holds at
 * most `limit` rows of both tables together. When nothing is left the cursor moves to the latest
 * number handed out (read before the rows, so every row up to it was already visible).
 */
export async function pullRows(db: Db, userId: string, body: unknown): Promise<PullResult> {
  const input = (body ?? {}) as { cursor?: unknown; limit?: unknown };
  let after = 0;
  if (input.cursor !== undefined && input.cursor !== null && input.cursor !== '') {
    if (typeof input.cursor !== 'string' || !/^\d{1,15}$/.test(input.cursor)) {
      return { status: 400, body: { error: 'invalid_cursor' } };
    }
    after = Number(input.cursor);
  }
  let limit = SYNC_PULL_DEFAULT_LIMIT;
  if (input.limit !== undefined) {
    if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1) {
      return { status: 400, body: { error: 'invalid_limit' } };
    }
    limit = Math.min(input.limit, SYNC_PULL_MAX_LIMIT);
  }

  const latest = await readServerSeq(db);
  const blogLimit = Math.min(limit, PULL_BLOGS_PER_PAGE);
  const [photos, zones, blogRows] = await Promise.all([
    db
      .select()
      .from(cloudPhotos)
      .where(and(eq(cloudPhotos.ownerId, userId), gt(cloudPhotos.serverSeq, after)))
      .orderBy(asc(cloudPhotos.serverSeq))
      .limit(limit + 1),
    db
      .select()
      .from(privacyZones)
      .where(and(eq(privacyZones.ownerId, userId), gt(privacyZones.serverSeq, after)))
      .orderBy(asc(privacyZones.serverSeq))
      .limit(limit + 1),
    // Blogs are large (up to 512 KiB of document each): a page holds only a few of them.
    db
      .select()
      .from(blogs)
      .where(and(eq(blogs.ownerId, userId), gt(blogs.serverSeq, after)))
      .orderBy(asc(blogs.serverSeq))
      .limit(blogLimit + 1),
  ]);
  // A table that has more rows than it was asked for ends the page at its first unsent row:
  // the cursor must not move past a row that was left out.
  let cutoff = Number.POSITIVE_INFINITY;
  if (photos.length > limit) cutoff = Math.min(cutoff, photos[limit]!.serverSeq);
  if (zones.length > limit) cutoff = Math.min(cutoff, zones[limit]!.serverSeq);
  if (blogRows.length > blogLimit) cutoff = Math.min(cutoff, blogRows[blogLimit]!.serverSeq);
  const merged = [
    ...photos.map((row) => ({ seq: row.serverSeq, photo: row })),
    ...zones.map((row) => ({ seq: row.serverSeq, zone: row })),
    ...blogRows.map((row) => ({ seq: row.serverSeq, blog: row })),
  ]
    .filter((entry) => entry.seq < cutoff)
    .sort((a, b) => a.seq - b.seq);
  const page = merged.slice(0, limit);
  const hasMore = merged.length > limit || cutoff !== Number.POSITIVE_INFINITY;
  const last = page.at(-1)?.seq ?? 0;
  // With rows left the cursor stops at the last row sent; otherwise everything up to the latest
  // number is known to this user.
  const cursor = hasMore ? last : Math.max(after, last, latest);

  return {
    status: 200,
    body: {
      photos: page.flatMap((p) => ('photo' in p ? [toSyncPhoto(p.photo)] : [])),
      privacyZones: page.flatMap((p) => ('zone' in p ? [toSyncZone(p.zone)] : [])),
      blogs: page.flatMap((p) => ('blog' in p ? [toSyncBlog(p.blog)] : [])),
      cursor: String(cursor),
      hasMore,
    },
  };
}

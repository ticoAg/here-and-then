import { count, desc, eq, inArray, sql, sum } from 'drizzle-orm';
import { chunked, SQL_IN_CHUNK, type AnySqliteDb, type Mode, type SyncSqliteDb } from './db-types';
import { receivedPhotos, type NewReceivedPhoto } from './schema';

// Photos received through P2P sharing (docs/tech-stack.md 7.5). They live apart from the photo
// index: nothing here touches `photo_records`. JS is the only writer.

/**
 * Rows per INSERT: a row binds 16 values (17 columns; `saved_to_library_at` is written as null),
 * and older SQLite builds allow 999 variables per statement: 50 rows are 800.
 */
export const RECEIVED_PHOTO_CHUNK_SIZE = 50;

/**
 * Inserts photos, ignoring one whose (session, item) is already stored: a resumed or repeated
 * download delivers a file again. Keep `rows.length` at or below `RECEIVED_PHOTO_CHUNK_SIZE`, or
 * use `insertReceivedPhotos`.
 */
export function insertReceivedPhotosQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  rows: readonly NewReceivedPhoto[],
) {
  return db
    .insert(receivedPhotos)
    .values([...rows])
    .onConflictDoNothing();
}

/** Writes rows in chunks. Call inside a transaction. */
export function insertReceivedPhotos(db: SyncSqliteDb, rows: readonly NewReceivedPhoto[]): void {
  for (let i = 0; i < rows.length; i += RECEIVED_PHOTO_CHUNK_SIZE) {
    insertReceivedPhotosQuery(db, rows.slice(i, i + RECEIVED_PHOTO_CHUNK_SIZE)).run();
  }
}

/** Every received photo, newest received first. */
export function receivedPhotosQuery(db: SyncSqliteDb) {
  return db
    .select()
    .from(receivedPhotos)
    .orderBy(desc(receivedPhotos.receivedAt), desc(receivedPhotos.id));
}

/** The photos of one share, in the order they were taken (undated last). */
export function receivedPhotosOfSessionQuery(db: SyncSqliteDb, sessionId: string) {
  return db
    .select()
    .from(receivedPhotos)
    .where(eq(receivedPhotos.sessionId, sessionId))
    .orderBy(
      sql`${receivedPhotos.takenAt} IS NULL`,
      receivedPhotos.takenAt,
      receivedPhotos.receivedAt,
      receivedPhotos.id,
    );
}

/** One received photo by id (`[]` if it was deleted). */
export function receivedPhotoQuery(db: SyncSqliteDb, id: string) {
  return db.select().from(receivedPhotos).where(eq(receivedPhotos.id, id));
}

/**
 * The shares in 收到的共享, newest first: one row per session with the sender's name, when the
 * last photo arrived, and how many photos and bytes are still kept.
 */
export function receivedSessionsQuery(db: SyncSqliteDb) {
  const lastAt = sql<number>`max(${receivedPhotos.receivedAt})`;
  return db
    .select({
      sessionId: receivedPhotos.sessionId,
      senderName: sql<string>`max(${receivedPhotos.senderName})`,
      receivedAt: lastAt,
      photoCount: count(),
      bytes: sql<number>`coalesce(${sum(receivedPhotos.bytes)}, 0)`.mapWith(Number),
    })
    .from(receivedPhotos)
    .groupBy(receivedPhotos.sessionId)
    .orderBy(desc(lastAt), desc(receivedPhotos.sessionId));
}

/** `[{ n }]`: how many received photos are kept. */
export function receivedPhotoCountQuery(db: SyncSqliteDb) {
  return db.select({ n: count() }).from(receivedPhotos);
}

/** The manifest item ids of a session that are already stored, to resume a download. */
export function receivedItemIdsQuery(db: SyncSqliteDb, sessionId: string) {
  return db
    .select({ itemId: receivedPhotos.itemId })
    .from(receivedPhotos)
    .where(eq(receivedPhotos.sessionId, sessionId));
}

/** Records that the receiver saved the photo to the system photo library. */
export function markSavedToLibraryQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  id: string,
  now: number,
) {
  return db.update(receivedPhotos).set({ savedToLibraryAt: now }).where(eq(receivedPhotos.id, id));
}

/** `[{ id, filePath }]`: the files to remove from disk before the rows are deleted. Keep `ids` below `SQL_IN_CHUNK`. */
export function receivedPhotoPathsQuery(db: SyncSqliteDb, ids: readonly string[]) {
  return db
    .select({ id: receivedPhotos.id, filePath: receivedPhotos.filePath })
    .from(receivedPhotos)
    .where(inArray(receivedPhotos.id, [...ids]));
}

/** Deletes rows (the receiver removed them). Keep `ids` below `SQL_IN_CHUNK`, or use `deleteReceivedPhotos`. */
export function deleteReceivedPhotosQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  ids: readonly string[],
) {
  return db.delete(receivedPhotos).where(inArray(receivedPhotos.id, [...ids]));
}

/**
 * Deletes rows and returns the paths of their files, which the caller then removes from disk.
 * Call inside a transaction.
 */
export function deleteReceivedPhotos(db: SyncSqliteDb, ids: readonly string[]): string[] {
  const paths: string[] = [];
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    for (const row of receivedPhotoPathsQuery(db, chunk).all()) paths.push(row.filePath);
    deleteReceivedPhotosQuery(db, chunk).run();
  }
  return paths;
}

/** Deletes every photo of a share; returns the file paths to remove. Call inside a transaction. */
export function deleteReceivedSession(db: SyncSqliteDb, sessionId: string): string[] {
  const ids = receivedPhotosOfSessionQuery(db, sessionId)
    .all()
    .map((r) => r.id);
  return deleteReceivedPhotos(db, ids);
}

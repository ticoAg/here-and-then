import type { NoteTripChoice } from '@hereandthen/core';
import { and, asc, desc, eq, getTableColumns, gte, isNull, sql } from 'drizzle-orm';
import type { SyncSqliteDb } from './db-types';
import { effectiveLatSql, effectiveLngSql } from './effective';
import {
  notePhotos,
  notes,
  photoRecords,
  pois,
  type LinkSource,
  type NewNote,
  type Note,
} from './schema';

// Quick notes and check-ins (issue #21): reading, writing and the offline POI pass. Query builders
// return drizzle queries; the write helpers take the synchronous driver (expo-sqlite) and are meant
// to be called inside `db.transaction`, as the other helpers are.

/** A note carries at most this many photos (one INSERT, well under the variable limit). */
export const MAX_NOTE_PHOTOS = 20;

/** One note with its place, for the detail screen. The place columns are null without a POI. */
export function noteDetailQuery(db: SyncSqliteDb, id: string) {
  return db
    .select({
      ...getTableColumns(notes),
      poiNames: pois.names,
      poiSubtitle: pois.subtitle,
      poiLat: pois.lat,
      poiLng: pois.lng,
    })
    .from(notes)
    .leftJoin(pois, eq(pois.id, notes.poiId))
    .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
    .limit(1);
}

/** The POI row behind a note's chip: names, subtitle and position. Zero or one row. */
export function notePoiQuery(db: SyncSqliteDb, poiId: string) {
  return db
    .select({
      id: pois.id,
      names: pois.names,
      subtitle: pois.subtitle,
      type: pois.type,
      lat: pois.lat,
      lng: pois.lng,
    })
    .from(pois)
    .where(and(eq(pois.id, poiId), isNull(pois.deletedAt)))
    .limit(1);
}

/**
 * Photos attached to a note, in display order, with what the screens need: the reference to ask
 * a thumbnail for, the capture time, and the position read from the original (`lat`, `lng`;
 * corrections do not count as evidence) next to the effective one.
 */
export function notePhotosQuery(db: SyncSqliteDb, noteId: string) {
  return db
    .select({
      id: photoRecords.id,
      position: notePhotos.position,
      sourceKind: photoRecords.sourceKind,
      sourceId: photoRecords.sourceId,
      sourceStatus: photoRecords.sourceStatus,
      takenAt: photoRecords.takenAt,
      width: photoRecords.width,
      height: photoRecords.height,
      lat: photoRecords.lat,
      lng: photoRecords.lng,
      effectiveLat: effectiveLatSql,
      effectiveLng: effectiveLngSql,
    })
    .from(notePhotos)
    .innerJoin(photoRecords, eq(photoRecords.id, notePhotos.photoRecordId))
    .where(
      and(
        eq(notePhotos.noteId, noteId),
        isNull(notePhotos.deletedAt),
        isNull(photoRecords.deletedAt),
      ),
    )
    .orderBy(asc(notePhotos.position), asc(photoRecords.id));
}

/**
 * Photos taken at or after `since` (UTC ms), newest first, at most `limit`: the "刚拍的" strip of an
 * image-and-text note. Only photos whose original is readable are offered.
 */
export function recentPhotosQuery(db: SyncSqliteDb, args: { since: number; limit: number }) {
  return db
    .select({
      id: photoRecords.id,
      sourceKind: photoRecords.sourceKind,
      sourceId: photoRecords.sourceId,
      takenAt: photoRecords.takenAt,
      /** As read from the original. */
      lat: photoRecords.lat,
      lng: photoRecords.lng,
    })
    .from(photoRecords)
    .where(
      and(
        isNull(photoRecords.deletedAt),
        eq(photoRecords.sourceStatus, 'available'),
        gte(photoRecords.takenAt, args.since),
      ),
    )
    .orderBy(desc(photoRecords.takenAt), desc(photoRecords.id))
    .limit(args.limit);
}

/**
 * The indexed photo behind an id the system photo picker reported (`assetId` of expo-image-picker,
 * the MediaStore `_ID`). MediaStore photos are indexed as `<volume>:<_ID>`, so the id matches the
 * part after the last colon. Zero rows when the picker gave no id or the photo is not indexed yet.
 */
export function photoByMediaStoreIdQuery(db: SyncSqliteDb, assetId: string) {
  // Digits only: the value goes into a LIKE pattern.
  const digits = /^\d{1,19}$/.test(assetId) ? assetId : null;
  return db
    .select({
      id: photoRecords.id,
      sourceKind: photoRecords.sourceKind,
      sourceId: photoRecords.sourceId,
      takenAt: photoRecords.takenAt,
      /** As read from the original. */
      lat: photoRecords.lat,
      lng: photoRecords.lng,
    })
    .from(photoRecords)
    .where(
      and(
        eq(photoRecords.sourceKind, 'mediastore'),
        isNull(photoRecords.deletedAt),
        digits ? sql`${photoRecords.sourceId} LIKE ${`%:${digits}`}` : sql`0`,
      ),
    )
    .limit(1);
}

/** What `insertNote` writes: a note row (all columns the caller wants set) and its photo ids in order. */
export type InsertNoteArgs = { note: NewNote; photoIds: readonly string[]; now: number };

/** Writes a note and its photo links. Call inside a transaction. */
export function insertNote(db: SyncSqliteDb, args: InsertNoteArgs): void {
  if (args.photoIds.length > MAX_NOTE_PHOTOS) {
    throw new RangeError(`a note holds at most ${MAX_NOTE_PHOTOS} photos`);
  }
  db.insert(notes).values(args.note).run();
  if (args.photoIds.length > 0) {
    db.insert(notePhotos)
      .values(
        args.photoIds.map((photoRecordId, position) => ({
          noteId: args.note.id,
          photoRecordId,
          position,
          updatedAt: args.now,
        })),
      )
      .run();
  }
}

/**
 * Edits the content: the text of a text or image-and-text note, or the transcript of a voice note
 * (with the language it was made in). A key left out (undefined) is not touched.
 */
export function updateNoteContentQuery(
  db: SyncSqliteDb,
  args: {
    id: string;
    body?: string | null;
    transcript?: string | null;
    transcriptLang?: string | null;
    now: number;
  },
) {
  const set: Partial<Note> = { updatedAt: args.now };
  if (args.body !== undefined) set.body = args.body;
  if (args.transcript !== undefined) set.transcript = args.transcript;
  if (args.transcriptLang !== undefined) set.transcriptLang = args.transcriptLang;
  return db
    .update(notes)
    .set(set)
    .where(and(eq(notes.id, args.id), isNull(notes.deletedAt)));
}

/**
 * Sets (or clears, with `poiId: null`) the place of a note. `source` is `manual` for the user's
 * pick and `auto` for the app's match. The check-in result travels with it: the caller decides
 * `onSite` and `checkInDistanceM` for the new place (see `decideOnSite` in the core package);
 * leave them undefined to keep the stored values. Setting a place ends the offline pending state.
 */
export function setNotePoiQuery(
  db: SyncSqliteDb,
  args: {
    id: string;
    poiId: string | null;
    source: LinkSource | null;
    onSite?: boolean;
    checkInDistanceM?: number | null;
    now: number;
  },
) {
  const set: Partial<Note> = {
    poiId: args.poiId,
    poiSource: args.poiId ? args.source : null,
    poiMatchPending: false,
    updatedAt: args.now,
  };
  if (args.onSite !== undefined) set.onSite = args.onSite;
  if (args.checkInDistanceM !== undefined) set.checkInDistanceM = args.checkInDistanceM;
  return db
    .update(notes)
    .set(set)
    .where(and(eq(notes.id, args.id), isNull(notes.deletedAt)));
}

/**
 * Applies a trip choice (`initialTripChoice`, `leaveTrip`, `joinTrip` of the core package) to a
 * stored note. The events of the trip are derived data: whoever calls this regenerates them.
 */
export function setNoteTripQuery(
  db: SyncSqliteDb,
  args: { id: string; choice: NoteTripChoice; now: number },
) {
  return db
    .update(notes)
    .set({
      tripId: args.choice.tripId,
      tripSource: args.choice.tripId ? (args.choice.tripSource ?? 'manual') : null,
      excludedTripId: args.choice.excludedTripId,
      updatedAt: args.now,
    })
    .where(and(eq(notes.id, args.id), isNull(notes.deletedAt)));
}

/**
 * Deletes a note (soft) together with its photo links. The photos themselves stay: they are the
 * user's gallery. The caller removes the note's media files.
 */
export function softDeleteNote(db: SyncSqliteDb, args: { id: string; now: number }): void {
  db.update(notePhotos)
    .set({ deletedAt: args.now, updatedAt: args.now })
    .where(and(eq(notePhotos.noteId, args.id), isNull(notePhotos.deletedAt)))
    .run();
  db.update(notes)
    .set({ deletedAt: args.now, updatedAt: args.now })
    .where(and(eq(notes.id, args.id), isNull(notes.deletedAt)))
    .run();
}

/** Remembers that the user linked a record to this place, which ranks it higher in the picker. */
export function notePoiUsedQuery(db: SyncSqliteDb, args: { poiId: string; now: number }) {
  return db.update(pois).set({ lastUsedAt: args.now }).where(eq(pois.id, args.poiId));
}

/**
 * Notes that were saved before their place could be matched (offline): `poiMatchPending` is set
 * and they have a position to match. Oldest first. Uses the partial index `notes_poi_pending`.
 * Notes without a position are not returned; `clearPendingWithoutPositionQuery` closes them.
 */
export function pendingPoiNotesQuery(db: SyncSqliteDb, limit = 20) {
  return db
    .select({
      id: notes.id,
      lat: notes.lat,
      lng: notes.lng,
      locationAccuracyM: notes.locationAccuracyM,
      locationSource: notes.locationSource,
      checkIn: notes.checkIn,
      tripId: notes.tripId,
      createdAt: notes.createdAt,
    })
    .from(notes)
    .where(
      and(
        sql`${notes.poiMatchPending} = 1`,
        isNull(notes.deletedAt),
        sql`${notes.lat} IS NOT NULL AND ${notes.lng} IS NOT NULL`,
      ),
    )
    .orderBy(asc(notes.createdAt), asc(notes.id))
    .limit(limit);
}

/**
 * Closes the pending state of a note after the match ran. With a place (`poiId`) it is linked as
 * an automatic match (and the check-in result is stored if given); without one the note simply has
 * no place. Does nothing to a note whose pending flag was already cleared (for example because the
 * user picked a place in the meantime) or that has a place.
 */
export function resolvePendingNotePoiQuery(
  db: SyncSqliteDb,
  args: {
    id: string;
    poiId: string | null;
    onSite?: boolean;
    checkInDistanceM?: number | null;
    now: number;
  },
) {
  const set: Partial<Note> = {
    poiMatchPending: false,
    updatedAt: args.now,
  };
  if (args.poiId) {
    set.poiId = args.poiId;
    set.poiSource = 'auto';
    if (args.onSite !== undefined) set.onSite = args.onSite;
    if (args.checkInDistanceM !== undefined) set.checkInDistanceM = args.checkInDistanceM;
  }
  return db
    .update(notes)
    .set(set)
    .where(
      and(
        eq(notes.id, args.id),
        sql`${notes.poiMatchPending} = 1`,
        isNull(notes.deletedAt),
        isNull(notes.poiId),
      ),
    );
}

/** Pending notes that have no position can never be matched: this ends their pending state. */
export function clearPendingWithoutPositionQuery(db: SyncSqliteDb, now: number) {
  return db
    .update(notes)
    .set({ poiMatchPending: false, updatedAt: now })
    .where(
      and(
        sql`${notes.poiMatchPending} = 1`,
        isNull(notes.deletedAt),
        sql`(${notes.lat} IS NULL OR ${notes.lng} IS NULL)`,
      ),
    );
}

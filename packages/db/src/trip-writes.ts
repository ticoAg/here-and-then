import { and, between, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { chunked, SQL_IN_CHUNK, type SyncSqliteDb } from './db-types';
import {
  events,
  notes,
  photoRecords,
  trackPoints,
  tripSuggestions,
  trips,
  type NewTrip,
  type TripStatus,
  type TripSuggestionStatus,
} from './schema';

// Writes of the trips feature. Every function returns drizzle queries and does not run them: the
// app runs them with `.run()` inside one `db.transaction`. Membership rules are the ones written
// on the `trips` table in schema.ts.
//
// `useLiveQuery` of expo-sqlite listens only to the table in the FROM clause, so a change to
// the photos or notes of a trip also touches the trip row (`touchTripQuery`) for the screens
// that list trips with their counts.

/** What the app runs inside a transaction: any drizzle insert, update or delete on the sync driver. */
export type Statement = { run(): unknown; toSQL(): { sql: string; params: unknown[] } };

export function insertTripQuery(db: SyncSqliteDb, trip: NewTrip) {
  return db.insert(trips).values(trip);
}

/** Sets the lifecycle state and the time range of a trip. `endAt` null reopens it. */
export function setTripStateQuery(
  db: SyncSqliteDb,
  args: {
    id: string;
    status: TripStatus;
    startAt?: number | null;
    endAt: number | null;
    now: number;
  },
) {
  return db
    .update(trips)
    .set({
      status: args.status,
      endAt: args.endAt,
      ...(args.startAt !== undefined && { startAt: args.startAt }),
      updatedAt: args.now,
    })
    .where(eq(trips.id, args.id));
}

/** Marks a trip as changed so that live queries over `trips` run again. */
export function touchTripQuery(db: SyncSqliteDb, tripId: string, now: number) {
  return db.update(trips).set({ updatedAt: now }).where(eq(trips.id, tripId));
}

// ---- membership -------------------------------------------------------------------------------

/**
 * Auto-assigns photos to a trip: photos captured in [`fromMs`, `toMs`] that are in no trip and
 * were not removed from this one. Sets `trip_source = 'auto'`. One statement; for photos taken
 * during travel mode (`autoAddPhotos`).
 */
export function autoAssignPhotosQuery(
  db: SyncSqliteDb,
  args: { tripId: string; fromMs: number; toMs: number; now: number },
) {
  const c = photoRecords;
  return db
    .update(c)
    .set({ tripId: args.tripId, tripSource: 'auto', updatedAt: args.now })
    .where(
      and(
        isNull(c.deletedAt),
        isNull(c.tripId),
        between(c.takenAt, args.fromMs, args.toMs),
        or(isNull(c.excludedTripId), ne(c.excludedTripId, args.tripId)),
      ),
    );
}

/** Auto-assigns notes and check-ins created in [`fromMs`, `toMs`] the same way. */
export function autoAssignNotesQuery(
  db: SyncSqliteDb,
  args: { tripId: string; fromMs: number; toMs: number; now: number },
) {
  const n = notes;
  return db
    .update(n)
    .set({ tripId: args.tripId, tripSource: 'auto', updatedAt: args.now })
    .where(
      and(
        isNull(n.deletedAt),
        isNull(n.tripId),
        between(n.createdAt, args.fromMs, args.toMs),
        or(isNull(n.excludedTripId), ne(n.excludedTripId, args.tripId)),
      ),
    );
}

/**
 * Manual add ("把过去的照片加入主题"): the photos join the trip with `trip_source = 'manual'`,
 * also when they belong to another trip. A removal of this trip is forgotten, and the link to an
 * event of the old trip is cleared (the trip's events are regenerated afterwards).
 */
export function addPhotosToTripQueries(
  db: SyncSqliteDb,
  args: { tripId: string; photoIds: readonly string[]; now: number },
) {
  const c = photoRecords;
  return chunked(args.photoIds, SQL_IN_CHUNK).map((ids) =>
    db
      .update(c)
      .set({
        tripId: args.tripId,
        tripSource: 'manual',
        excludedTripId: sql`CASE WHEN ${c.excludedTripId} = ${args.tripId} THEN NULL ELSE ${c.excludedTripId} END`,
        eventId: null,
        updatedAt: args.now,
      })
      .where(
        and(
          inArray(c.id, ids),
          isNull(c.deletedAt),
          or(isNull(c.tripId), ne(c.tripId, args.tripId)),
        ),
      ),
  );
}

/** Manual add of notes; see `addPhotosToTripQueries`. */
export function addNotesToTripQueries(
  db: SyncSqliteDb,
  args: { tripId: string; noteIds: readonly string[]; now: number },
) {
  const n = notes;
  return chunked(args.noteIds, SQL_IN_CHUNK).map((ids) =>
    db
      .update(n)
      .set({
        tripId: args.tripId,
        tripSource: 'manual',
        excludedTripId: sql`CASE WHEN ${n.excludedTripId} = ${args.tripId} THEN NULL ELSE ${n.excludedTripId} END`,
        eventId: null,
        updatedAt: args.now,
      })
      .where(
        and(
          inArray(n.id, ids),
          isNull(n.deletedAt),
          or(isNull(n.tripId), ne(n.tripId, args.tripId)),
        ),
      ),
  );
}

/**
 * Remove ("移出主题"): the photos leave their trip and remember it in `excluded_trip_id`, so
 * automatic assignment does not bring them back. Their event link is cleared.
 */
export function removePhotosFromTripQueries(
  db: SyncSqliteDb,
  args: { photoIds: readonly string[]; now: number },
) {
  const c = photoRecords;
  return chunked(args.photoIds, SQL_IN_CHUNK).map((ids) =>
    db
      .update(c)
      .set({
        excludedTripId: sql`${c.tripId}`,
        tripId: null,
        tripSource: null,
        eventId: null,
        updatedAt: args.now,
      })
      .where(and(inArray(c.id, ids), isNotNull(c.tripId))),
  );
}

/** Remove notes from their trip; see `removePhotosFromTripQueries`. */
export function removeNotesFromTripQueries(
  db: SyncSqliteDb,
  args: { noteIds: readonly string[]; now: number },
) {
  const n = notes;
  return chunked(args.noteIds, SQL_IN_CHUNK).map((ids) =>
    db
      .update(n)
      .set({
        excludedTripId: sql`${n.tripId}`,
        tripId: null,
        tripSource: null,
        eventId: null,
        updatedAt: args.now,
      })
      .where(and(inArray(n.id, ids), isNotNull(n.tripId))),
  );
}

// ---- events -----------------------------------------------------------------------------------

/** An event to store, with the records that belong to it. */
export type EventWrite = {
  id: string;
  poiId: string | null;
  startAt: number;
  endAt: number;
  centerLat: number | null;
  centerLng: number | null;
  orderIndex: number;
  day: number;
  photoIds: readonly string[];
  noteIds: readonly string[];
};

const EVENT_ROWS_PER_INSERT = 40;

/**
 * Replaces the generated events of a trip. In order: clear `event_id` of the records of the trip's
 * non-manual events, delete those events, insert the new ones and link their records. Manual
 * events (made or edited by the user) and the records in them are left alone; `reorder` renumbers
 * them so the route stays in time order across both kinds.
 */
export function replaceTripEventsQueries(
  db: SyncSqliteDb,
  args: {
    tripId: string;
    events: readonly EventWrite[];
    reorder?: readonly { id: string; orderIndex: number; day: number }[];
    now: number;
  },
) {
  const generated = sql`(SELECT ${events.id} FROM ${events} WHERE ${events.tripId} = ${args.tripId} AND ${events.manual} = 0)`;
  const queries: Statement[] = [
    db
      .update(photoRecords)
      .set({ eventId: null })
      .where(sql`${photoRecords.eventId} IN ${generated}`),
    db
      .update(notes)
      .set({ eventId: null })
      .where(sql`${notes.eventId} IN ${generated}`),
    db.delete(events).where(and(eq(events.tripId, args.tripId), eq(events.manual, false))),
  ];
  for (const rows of chunked(args.events, EVENT_ROWS_PER_INSERT)) {
    queries.push(
      db.insert(events).values(
        rows.map((e) => ({
          id: e.id,
          tripId: args.tripId,
          poiId: e.poiId,
          startAt: e.startAt,
          endAt: e.endAt,
          centerLat: e.centerLat,
          centerLng: e.centerLng,
          orderIndex: e.orderIndex,
          day: e.day,
          manual: false,
          updatedAt: args.now,
        })),
      ),
    );
  }
  for (const e of args.events) {
    for (const ids of chunked(e.photoIds, SQL_IN_CHUNK)) {
      queries.push(
        db.update(photoRecords).set({ eventId: e.id }).where(inArray(photoRecords.id, ids)),
      );
    }
    for (const ids of chunked(e.noteIds, SQL_IN_CHUNK)) {
      queries.push(db.update(notes).set({ eventId: e.id }).where(inArray(notes.id, ids)));
    }
  }
  for (const r of args.reorder ?? []) {
    queries.push(
      db
        .update(events)
        .set({ orderIndex: r.orderIndex, day: r.day, updatedAt: args.now })
        .where(eq(events.id, r.id)),
    );
  }
  queries.push(touchTripQuery(db, args.tripId, args.now));
  return queries;
}

// ---- track points -------------------------------------------------------------------------------

export type TrackPointWrite = {
  t: number;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
};

/** Rows per INSERT: 7 values each, kept under the 999 variable limit of older SQLite builds. */
const TRACK_ROWS_PER_INSERT = 100;

/** Stores recorded points; a point that is already stored (same trip and time) is skipped. */
export function insertTrackPointsQueries(
  db: SyncSqliteDb,
  args: { tripId: string; points: readonly TrackPointWrite[] },
) {
  return chunked(args.points, TRACK_ROWS_PER_INSERT).map((rows) =>
    db
      .insert(trackPoints)
      .values(
        rows.map((p) => ({
          tripId: args.tripId,
          t: p.t,
          lat: p.lat,
          lng: p.lng,
          accuracy: p.accuracyM,
          altitude: p.altitudeM,
          speed: p.speedMps,
        })),
      )
      .onConflictDoNothing(),
  );
}

// ---- suggestions --------------------------------------------------------------------------------

/** Remembers that the user ignored a suggestion, or turned it into a trip. */
export function decideSuggestionQuery(
  db: SyncSqliteDb,
  args: {
    id: string;
    status: TripSuggestionStatus;
    startAt: number;
    endAt: number;
    tripId: string | null;
    now: number;
  },
) {
  const row = {
    status: args.status,
    startAt: args.startAt,
    endAt: args.endAt,
    tripId: args.tripId,
    updatedAt: args.now,
  };
  return db
    .insert(tripSuggestions)
    .values({ id: args.id, ...row })
    .onConflictDoUpdate({ target: tripSuggestions.id, set: row });
}

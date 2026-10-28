import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  ne,
  or,
  sql,
  between,
} from 'drizzle-orm';
import type { SyncSqliteDb } from './db-types';
import { effectiveLatSql, effectiveLngSql } from './effective';
import { events, notes, photoRecords, pois, trackPoints, tripSuggestions, trips } from './schema';

// Reads of the trips feature: the trips page, the trip detail and the assignment of records.
// They build drizzle queries; the caller runs them (`.all()` or `useLiveQuery`). Writes are in
// trip-writes.ts.

/** One trip by id (deleted ones excluded): zero or one row. */
export function tripByIdQuery(db: SyncSqliteDb, id: string) {
  return db
    .select()
    .from(trips)
    .where(and(eq(trips.id, id), isNull(trips.deletedAt)))
    .limit(1);
}

const photosOfTrip = sql`SELECT count(*) FROM ${photoRecords} WHERE ${photoRecords.tripId} = ${trips.id} AND ${photoRecords.deletedAt} IS NULL`;
const notesOfTrip = sql`SELECT count(*) FROM ${notes} WHERE ${notes.tripId} = ${trips.id} AND ${notes.deletedAt} IS NULL`;
const eventsOfTrip = sql`SELECT count(*) FROM ${events} WHERE ${events.tripId} = ${trips.id} AND ${events.deletedAt} IS NULL`;
// The earliest photo of the trip is its cover.
const coverOfTrip = (column: 'source_kind' | 'source_id') =>
  sql.raw(
    `(SELECT "${column}" FROM "photo_records" WHERE "trip_id" = "trips"."id" AND "deleted_at" IS NULL ORDER BY "taken_at", "id" LIMIT 1)`,
  );

/**
 * Every non-deleted trip, newest start first, with the counts the trip list shows: photos,
 * notes, events ("places") and the source reference of the cover photo (the earliest photo of
 * the trip). Trips without a start time (not started) sort last.
 */
export function tripSummariesQuery(db: SyncSqliteDb) {
  return db
    .select({
      ...getTableColumns(trips),
      photoCount: sql<number>`(${photosOfTrip})`,
      noteCount: sql<number>`(${notesOfTrip})`,
      eventCount: sql<number>`(${eventsOfTrip})`,
      coverSourceKind: sql<string | null>`${coverOfTrip('source_kind')}`,
      coverSourceId: sql<string | null>`${coverOfTrip('source_id')}`,
    })
    .from(trips)
    .where(isNull(trips.deletedAt))
    .orderBy(sql`${trips.startAt} IS NULL`, desc(trips.startAt), desc(trips.id));
}

/** Photos of a trip in time order, with the effective position. Photos without a time come first. */
export function tripPhotosQuery(db: SyncSqliteDb, tripId: string) {
  const c = photoRecords;
  return db
    .select({
      id: c.id,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      sourceStatus: c.sourceStatus,
      takenAt: c.takenAt,
      takenOffsetMin: c.takenOffsetMin,
      lat: effectiveLatSql,
      lng: effectiveLngSql,
      poiId: c.poiId,
      eventId: c.eventId,
      tripSource: c.tripSource,
      placeName: c.correctedPlaceName,
    })
    .from(c)
    .where(and(eq(c.tripId, tripId), isNull(c.deletedAt)))
    .orderBy(asc(c.takenAt), asc(c.id));
}

/** Notes (and check-ins) of a trip in time order. */
export function tripNotesQuery(db: SyncSqliteDb, tripId: string) {
  const n = notes;
  return db
    .select({
      id: n.id,
      kind: n.kind,
      body: n.body,
      transcript: n.transcript,
      durationMs: n.durationMs,
      checkIn: n.checkIn,
      onSite: n.onSite,
      poiId: n.poiId,
      lat: n.lat,
      lng: n.lng,
      eventId: n.eventId,
      tripSource: n.tripSource,
      createdAt: n.createdAt,
    })
    .from(n)
    .where(and(eq(n.tripId, tripId), isNull(n.deletedAt)))
    .orderBy(asc(n.createdAt), asc(n.id));
}

/** Events of a trip in route order, with the place they are linked to. */
export function tripEventsQuery(db: SyncSqliteDb, tripId: string) {
  const e = events;
  return db
    .select({
      id: e.id,
      poiId: e.poiId,
      startAt: e.startAt,
      endAt: e.endAt,
      centerLat: e.centerLat,
      centerLng: e.centerLng,
      orderIndex: e.orderIndex,
      day: e.day,
      manual: e.manual,
      poiNames: pois.names,
      poiSubtitle: pois.subtitle,
      poiType: pois.type,
      poiLat: pois.lat,
      poiLng: pois.lng,
    })
    .from(e)
    .leftJoin(pois, eq(pois.id, e.poiId))
    .where(and(eq(e.tripId, tripId), isNull(e.deletedAt)))
    .orderBy(asc(e.orderIndex), asc(e.startAt));
}

/** Places by id, for event centers. At most `SQL_IN_CHUNK` ids per query. */
export function poisByIdsQuery(db: SyncSqliteDb, ids: readonly string[]) {
  return db
    .select({ id: pois.id, lat: pois.lat, lng: pois.lng, names: pois.names })
    .from(pois)
    .where(inArray(pois.id, [...ids]));
}

/** The recorded route of a trip in time order. */
export function trackPointsQuery(db: SyncSqliteDb, tripId: string) {
  const p = trackPoints;
  return db
    .select({ t: p.t, lat: p.lat, lng: p.lng, accuracyM: p.accuracy })
    .from(p)
    .where(eq(p.tripId, tripId))
    .orderBy(asc(p.t));
}

/**
 * The newest sign of life of a trip, as three timestamps (null when there is none), in one row (none for an unknown trip): the newest
 * photo's capture time, the newest note's creation time and the newest track point. The forgotten
 * travel mode check takes the maximum of these and the trip's start.
 */
export function tripLastActivityQuery(db: SyncSqliteDb, tripId: string) {
  return db
    .select({
      photoAt: sql<
        number | null
      >`(SELECT max(${photoRecords.takenAt}) FROM ${photoRecords} WHERE ${photoRecords.tripId} = ${tripId} AND ${photoRecords.deletedAt} IS NULL)`,
      noteAt: sql<
        number | null
      >`(SELECT max(${notes.createdAt}) FROM ${notes} WHERE ${notes.tripId} = ${tripId} AND ${notes.deletedAt} IS NULL)`,
      trackAt: sql<
        number | null
      >`(SELECT max(${trackPoints.t}) FROM ${trackPoints} WHERE ${trackPoints.tripId} = ${tripId})`,
    })
    .from(trips)
    .where(eq(trips.id, tripId));
}

/** Suggestions the user decided on (ignored or turned into a trip). */
export function decidedSuggestionsQuery(db: SyncSqliteDb) {
  return db.select().from(tripSuggestions);
}

/**
 * Photos that could be added to a trip by hand: captured in [`fromMs`, `toMs`] and not already in
 * that trip, newest first. Photos in another trip are included (a manual add may take them).
 */
export function tripCandidatePhotosQuery(
  db: SyncSqliteDb,
  args: { tripId: string; fromMs: number; toMs: number },
) {
  const c = photoRecords;
  return db
    .select({
      id: c.id,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      sourceStatus: c.sourceStatus,
      takenAt: c.takenAt,
      tripId: c.tripId,
    })
    .from(c)
    .where(
      and(
        isNull(c.deletedAt),
        between(c.takenAt, args.fromMs, args.toMs),
        or(isNull(c.tripId), ne(c.tripId, args.tripId)),
      ),
    )
    .orderBy(desc(c.takenAt), desc(c.id));
}

/** Number of non-deleted photos captured in a range that no trip contains, for the backfill preview. */
export function unassignedPhotoCountQuery(
  db: SyncSqliteDb,
  args: { fromMs: number; toMs: number },
) {
  const c = photoRecords;
  return db
    .select({ n: sql<number>`count(*)` })
    .from(c)
    .where(and(isNull(c.deletedAt), isNull(c.tripId), between(c.takenAt, args.fromMs, args.toMs)));
}

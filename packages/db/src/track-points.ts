import { and, asc, count, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { AnySqliteDb, Mode, SyncSqliteDb } from './db-types';
import { appSettings, trackPoints, trips } from './schema';

/** A point as delivered by the track-recorder module (structurally the same type). */
export type TrackPointInput = {
  /** UTC milliseconds of the fix. */
  t: number;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
};

/**
 * Rows per INSERT. A row binds 7 values and older SQLite builds allow 999 variables per
 * statement, so 100 rows (700 variables) is safe everywhere.
 */
export const TRACK_POINT_CHUNK_SIZE = 100;

/**
 * Insert-or-ignore by (trip, time): a point delivered twice, by the live event and again by the
 * drain after a restart, is stored once. Keep `points.length` at or below
 * `TRACK_POINT_CHUNK_SIZE`, or use `insertTrackPoints`.
 */
export function insertTrackPointsQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  tripId: string,
  points: readonly TrackPointInput[],
) {
  return db
    .insert(trackPoints)
    .values(
      points.map((p) => ({
        tripId,
        t: p.t,
        lat: p.lat,
        lng: p.lng,
        accuracy: p.accuracyM,
        altitude: p.altitudeM,
        speed: p.speedMps,
      })),
    )
    .onConflictDoNothing();
}

/** Writes points in chunks. Call inside a transaction. The trip must exist (foreign key). */
export function insertTrackPoints(
  db: SyncSqliteDb,
  tripId: string,
  points: readonly TrackPointInput[],
): number {
  for (let i = 0; i < points.length; i += TRACK_POINT_CHUNK_SIZE) {
    insertTrackPointsQuery(db, tripId, points.slice(i, i + TRACK_POINT_CHUNK_SIZE)).run();
  }
  return points.length;
}

/** The ids among `ids` that are trips (deleted or not). Points of other ids cannot be stored. */
export function existingTripIdsQuery(db: SyncSqliteDb, ids: readonly string[]) {
  return db
    .select({ id: trips.id })
    .from(trips)
    .where(inArray(trips.id, [...ids]));
}

/** The points of a trip in time order, optionally limited to `[from, to]` (UTC ms, inclusive). */
export function trackPointsQuery(
  db: SyncSqliteDb,
  tripId: string,
  range: { from?: number; to?: number } = {},
) {
  return db
    .select()
    .from(trackPoints)
    .where(
      and(
        eq(trackPoints.tripId, tripId),
        range.from === undefined ? undefined : gte(trackPoints.t, range.from),
        range.to === undefined ? undefined : lte(trackPoints.t, range.to),
      ),
    )
    .orderBy(asc(trackPoints.t));
}

/** `[{ n }]`: how many points a trip has. */
export function trackPointCountQuery(db: SyncSqliteDb, tripId: string) {
  return db.select({ n: count() }).from(trackPoints).where(eq(trackPoints.tripId, tripId));
}

/** `[{ t }]`: the time of the newest point of a trip, `t` null when it has none. */
export function lastTrackPointTimeQuery(db: SyncSqliteDb, tripId: string) {
  return db
    .select({ t: sql<number | null>`max(${trackPoints.t})` })
    .from(trackPoints)
    .where(eq(trackPoints.tripId, tripId));
}

/** Removes the recorded route of a trip. */
export function deleteTrackPointsQuery<M extends Mode>(db: AnySqliteDb<M>, tripId: string) {
  return db.delete(trackPoints).where(eq(trackPoints.tripId, tripId));
}

// Free-form JSON values in app_settings, for screens that keep a small state of their own (the S5
// benchmark's run). They are not part of `AppSettings`: `settingsFromRows` ignores their keys.

export function readRawSettingQuery(db: SyncSqliteDb, key: string) {
  return db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key));
}

/** Insert-or-replace the stored JSON text of `key`. */
export function writeRawSettingQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  key: string,
  value: string,
  now: number,
) {
  return db
    .insert(appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
}

export function deleteRawSettingQuery<M extends Mode>(db: AnySqliteDb<M>, key: string) {
  return db.delete(appSettings).where(eq(appSettings.key, key));
}

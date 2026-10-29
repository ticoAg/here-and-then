import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { SyncSqliteDb } from './db-types';
import { chunked, SQL_IN_CHUNK } from './db-types';
import { effectiveLatSql, effectiveLngSql } from './effective';
import { events, notes, photoRecords, pois, trips, type NoteKind } from './schema';

// What the blog draft generator reads about a trip (packages/blog-schema `buildBlogDraft`): the
// shapes below are the generator's `DraftEvent`, `DraftPhoto` and `DraftNote` plus the trip
// header. This package does not depend on blog-schema, so the shapes are repeated here and the
// app's glue checks at compile time that they fit. Executes its queries; call it outside or inside
// a transaction (reads only).

export type BlogSourcePlace = {
  provider: 'osm' | 'custom';
  providerId: string;
  names: Record<string, string> | null;
  kind: string | null;
  lat: number;
  lng: number;
};

export type BlogSourceEvent = {
  id: string;
  poiId: string | null;
  place: BlogSourcePlace | null;
  startAt: number;
  endAt: number;
  center: { lat: number; lng: number } | null;
  orderIndex: number;
  day: number;
};

export type BlogSourcePhoto = {
  id: string;
  takenAt: number | null;
  lat: number | null;
  lng: number | null;
  positionCorrected: boolean;
  headingDeg: number | null;
  eventId: string | null;
  poiId: string | null;
  placeName: string | null;
};

export type BlogSourceNote = {
  id: string;
  kind: NoteKind;
  /** The body, else the transcript of a voice note. */
  text: string | null;
  createdAt: number;
  lat: number | null;
  lng: number | null;
  eventId: string | null;
  checkIn: boolean;
  onSite: boolean;
};

export type BlogSource = {
  trip: { name: string; startAt: number | null; endAt: number | null };
  events: BlogSourceEvent[];
  photos: BlogSourcePhoto[];
  notes: BlogSourceNote[];
};

const c = photoRecords;

/** A trip's records for the draft generator; null when the trip does not exist (or was deleted). */
export function loadBlogSource(db: SyncSqliteDb, tripId: string): BlogSource | null {
  const trip = db
    .select({ name: trips.name, startAt: trips.startAt, endAt: trips.endAt })
    .from(trips)
    .where(and(eq(trips.id, tripId), isNull(trips.deletedAt)))
    .limit(1)
    .all()[0];
  if (!trip) return null;

  const e = events;
  const eventRows = db
    .select({
      id: e.id,
      poiId: e.poiId,
      startAt: e.startAt,
      endAt: e.endAt,
      centerLat: e.centerLat,
      centerLng: e.centerLng,
      orderIndex: e.orderIndex,
      day: e.day,
      provider: pois.provider,
      providerId: pois.providerId,
      names: pois.names,
      type: pois.type,
      poiLat: pois.lat,
      poiLng: pois.lng,
    })
    .from(e)
    .leftJoin(pois, eq(pois.id, e.poiId))
    .where(and(eq(e.tripId, tripId), isNull(e.deletedAt)))
    .orderBy(asc(e.orderIndex), asc(e.startAt))
    .all();

  const photoRows = db
    .select({
      id: c.id,
      takenAt: c.takenAt,
      lat: effectiveLatSql,
      lng: effectiveLngSql,
      correctedLat: c.correctedLat,
      correctedLng: c.correctedLng,
      headingDeg: c.headingDeg,
      correctedHeadingDeg: c.correctedHeadingDeg,
      eventId: c.eventId,
      poiId: c.poiId,
      placeName: c.correctedPlaceName,
    })
    .from(c)
    .where(and(eq(c.tripId, tripId), isNull(c.deletedAt)))
    .orderBy(asc(c.takenAt), asc(c.id))
    .all();

  const n = notes;
  const noteRows = db
    .select({
      id: n.id,
      kind: n.kind,
      body: n.body,
      transcript: n.transcript,
      createdAt: n.createdAt,
      lat: n.lat,
      lng: n.lng,
      eventId: n.eventId,
      checkIn: n.checkIn,
      onSite: n.onSite,
    })
    .from(n)
    .where(and(eq(n.tripId, tripId), isNull(n.deletedAt)))
    .orderBy(asc(n.createdAt), asc(n.id))
    .all();

  return {
    trip,
    events: eventRows.map((r) => ({
      id: r.id,
      poiId: r.poiId,
      place:
        r.poiId !== null && r.provider !== null && r.providerId !== null
          ? {
              provider: r.provider,
              providerId: r.providerId,
              names: r.names,
              kind: r.type,
              lat: r.poiLat as number,
              lng: r.poiLng as number,
            }
          : null,
      startAt: r.startAt,
      endAt: r.endAt,
      center:
        r.centerLat !== null && r.centerLng !== null
          ? { lat: r.centerLat, lng: r.centerLng }
          : null,
      orderIndex: r.orderIndex,
      day: r.day,
    })),
    photos: photoRows.map((r) => ({
      id: r.id,
      takenAt: r.takenAt,
      lat: r.lat,
      lng: r.lng,
      positionCorrected: r.correctedLat !== null && r.correctedLng !== null,
      headingDeg: r.correctedHeadingDeg ?? r.headingDeg,
      eventId: r.eventId,
      poiId: r.poiId,
      placeName: r.placeName,
    })),
    notes: noteRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      text: r.body?.trim() ? r.body : (r.transcript ?? null),
      createdAt: r.createdAt,
      lat: r.lat,
      lng: r.lng,
      eventId: r.eventId,
      checkIn: r.checkIn,
      onSite: r.onSite,
    })),
  };
}

export type BlogPhotoRef = {
  id: string;
  sourceKind: (typeof photoRecords.$inferSelect)['sourceKind'];
  sourceId: string;
  sourceStatus: (typeof photoRecords.$inferSelect)['sourceStatus'];
};

/**
 * The source references of photos by id, to ask for their thumbnails (the editor shows photos by
 * id). Deleted photos are left out; the result is in no particular order.
 */
export function blogPhotoRefs(db: SyncSqliteDb, ids: readonly string[]): BlogPhotoRef[] {
  const out: BlogPhotoRef[] = [];
  for (const part of chunked([...new Set(ids)], SQL_IN_CHUNK)) {
    out.push(
      ...db
        .select({
          id: c.id,
          sourceKind: c.sourceKind,
          sourceId: c.sourceId,
          sourceStatus: c.sourceStatus,
        })
        .from(c)
        .where(and(isNull(c.deletedAt), inArray(c.id, part)))
        .all(),
    );
  }
  return out;
}

/** Which of the ids are photos that still exist (not deleted); for counting what a blog shows. */
export function existingPhotoIds(db: SyncSqliteDb, ids: readonly string[]): Set<string> {
  const found = new Set<string>();
  for (const part of chunked([...new Set(ids)], SQL_IN_CHUNK)) {
    for (const row of db
      .select({ id: c.id })
      .from(c)
      .where(and(isNull(c.deletedAt), inArray(c.id, part)))
      .all()) {
      found.add(row.id);
    }
  }
  return found;
}

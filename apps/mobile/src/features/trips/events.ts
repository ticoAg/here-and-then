import {
  SQL_IN_CHUNK,
  chunked,
  poisByIdsQuery,
  replaceTripEventsQueries,
  tripByIdQuery,
  tripEventsQuery,
  tripNotesQuery,
  tripPhotosQuery,
  type EventWrite,
} from '@hereandthen/db';
import { segmentTripEvents, tripDayNumber, type EventItem } from '@hereandthen/core';

import { db } from '@/db';
import { newId } from '@/platform/ids';

import { deviceOffsetMin } from './format';

/**
 * Rebuilds the events of a trip from its photos and notes (docs: events are derived data).
 * Run after the membership of the trip changed and when the trip ends. Events marked `manual`
 * and the records in them are kept; M2 has no screen that makes manual events (merge and split
 * are left out), so in practice every event is regenerated.
 *
 * An event's center is the mean position of its records; an event without any position falls
 * back to the position of its place. Safe to call at any time and idempotent.
 */
export function regenerateTripEvents(tripId: string, now: number = Date.now()): void {
  const trip = tripByIdQuery(db, tripId).all()[0];
  if (!trip) return;
  const photos = tripPhotosQuery(db, tripId).all();
  const notes = tripNotesQuery(db, tripId).all();
  const existing = tripEventsQuery(db, tripId).all();
  const manualIds = new Set(existing.filter((e) => e.manual).map((e) => e.id));

  const items: EventItem[] = [];
  for (const p of photos) {
    if (p.takenAt == null || (p.eventId && manualIds.has(p.eventId))) continue;
    items.push({
      id: p.id,
      kind: 'photo',
      atMs: p.takenAt,
      location: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null,
      poiId: p.poiId,
      offsetMin: p.takenOffsetMin,
    });
  }
  for (const n of notes) {
    if (n.eventId && manualIds.has(n.eventId)) continue;
    items.push({
      id: n.id,
      kind: 'note',
      atMs: n.createdAt,
      location: n.lat != null && n.lng != null ? { lat: n.lat, lng: n.lng } : null,
      poiId: n.poiId,
    });
  }

  const startMs = trip.startAt ?? items.reduce((m, i) => Math.min(m, i.atMs), Infinity);
  const segmented = Number.isFinite(startMs) ? segmentTripEvents(items, startMs) : [];

  // Events with no position of their own take the position of their place.
  const needPlace = [
    ...new Set(segmented.flatMap((e) => (e.center === null && e.poiId ? [e.poiId] : []))),
  ];
  const placeAt = new Map<string, { lat: number; lng: number }>();
  for (const ids of chunked(needPlace, SQL_IN_CHUNK)) {
    for (const p of poisByIdsQuery(db, ids).all()) placeAt.set(p.id, { lat: p.lat, lng: p.lng });
  }

  // Generated and manual events share one numbering, in time order.
  type Slot = { startAt: number; generated: number | null; manualId: string | null };
  const slots: Slot[] = [
    ...segmented.map((e, i) => ({ startAt: e.startMs, generated: i, manualId: null })),
    ...existing
      .filter((e) => e.manual)
      .map((e) => ({ startAt: e.startAt, generated: null, manualId: e.id })),
  ].sort((a, b) => a.startAt - b.startAt);

  const writes: EventWrite[] = [];
  const reorder: { id: string; orderIndex: number; day: number }[] = [];
  slots.forEach((slot, orderIndex) => {
    if (slot.generated !== null) {
      const e = segmented[slot.generated]!;
      const center = e.center ?? (e.poiId ? (placeAt.get(e.poiId) ?? null) : null);
      writes.push({
        id: newId(),
        poiId: e.poiId,
        startAt: e.startMs,
        endAt: e.endMs,
        centerLat: center?.lat ?? null,
        centerLng: center?.lng ?? null,
        orderIndex,
        day: e.day,
        photoIds: e.photoIds,
        noteIds: e.noteIds,
      });
    } else {
      const m = existing.find((x) => x.id === slot.manualId)!;
      reorder.push({
        id: m.id,
        orderIndex,
        day: tripDayNumber(startMs, m.startAt, deviceOffsetMin(m.startAt)),
      });
    }
  });

  db.transaction((tx) => {
    for (const q of replaceTripEventsQueries(tx, { tripId, events: writes, reorder, now })) {
      q.run();
    }
  });
}

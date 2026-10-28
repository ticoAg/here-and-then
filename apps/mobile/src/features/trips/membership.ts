import {
  activeTripQuery,
  addNotesToTripQueries,
  addPhotosToTripQueries,
  autoAssignNotesQuery,
  autoAssignPhotosQuery,
  removeNotesFromTripQueries,
  removePhotosFromTripQueries,
  touchTripQuery,
} from '@hereandthen/db';

import { db } from '@/db';

import { regenerateTripEvents } from './events';

/**
 * Trip membership of photos and notes. This file is the public surface of the trips feature for
 * code that creates or changes records (the scan, the note screens):
 *
 * - `assignToActiveTrip()` after records appeared or changed. Photos and notes that fall inside
 *   the active trip and belong to no trip yet join it (`trip_source = 'auto'`), respecting
 *   `excluded_trip_id` and the trip's "auto-add photos" option. The scan calls it when it
 *   finishes; the notes feature may call it after saving a note that was created without a trip.
 * - `refreshTripEvents(tripId)` after a note was created, edited (position, place, check-in)
 *   or moved into or out of a trip, so the trip's events and route follow.
 * - `addPhotosToTrip`, `addNotesToTrip`, `removePhotosFromTrip`, `removeNotesFromTrip` for the
 *   user's own choices ("移出旅程", "加入过去的照片"). They regenerate the events themselves.
 *
 * A new note takes its trip from `useActiveTrip()` (`tripId`, `tripSource: 'auto'`,
 * `storageState: trip.defaultVisibility`) when the user did not choose otherwise.
 */

export type AssignResult = { tripId: string; photos: number; notes: number } | null;

/** Auto-assigns records to the active trip. Returns null when there is no active trip. */
export function assignToActiveTrip(now: number = Date.now()): AssignResult {
  const trip = activeTripQuery(db).all()[0];
  if (!trip || trip.startAt == null) return null;
  return assignToTrip(trip.id, {
    fromMs: trip.startAt,
    toMs: now,
    photos: trip.autoAddPhotos,
    now,
  });
}

/**
 * Auto-assigns records in [`fromMs`, `toMs`] to a trip; photos only when `photos` is true.
 * Regenerates the trip's events when anything joined. Used for travel mode (active trip), when
 * a trip ends (last pass over its range) and for a backfilled trip.
 */
export function assignToTrip(
  tripId: string,
  args: { fromMs: number; toMs: number; photos: boolean; now?: number },
): { tripId: string; photos: number; notes: number } {
  const now = args.now ?? Date.now();
  let photos = 0;
  let notes = 0;
  db.transaction((tx) => {
    const range = { tripId, fromMs: args.fromMs, toMs: args.toMs, now };
    if (args.photos) photos = autoAssignPhotosQuery(tx, range).run().changes;
    notes = autoAssignNotesQuery(tx, range).run().changes;
    if (photos + notes > 0) touchTripQuery(tx, tripId, now).run();
  });
  if (photos + notes > 0) regenerateTripEvents(tripId, now);
  return { tripId, photos, notes };
}

/** Rebuilds the events of a trip; see `regenerateTripEvents`. */
export function refreshTripEvents(tripId: string): void {
  regenerateTripEvents(tripId);
}

function change(
  tripId: string,
  build: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => void,
) {
  const now = Date.now();
  db.transaction((tx) => {
    build(tx);
    touchTripQuery(tx, tripId, now).run();
  });
  regenerateTripEvents(tripId, now);
}

/** "把过去的照片加入主题": manual add, also from another trip. */
export function addPhotosToTrip(tripId: string, photoIds: readonly string[]): void {
  if (photoIds.length === 0) return;
  const now = Date.now();
  change(tripId, (tx) => {
    for (const q of addPhotosToTripQueries(tx, { tripId, photoIds, now })) q.run();
  });
}

export function addNotesToTrip(tripId: string, noteIds: readonly string[]): void {
  if (noteIds.length === 0) return;
  const now = Date.now();
  change(tripId, (tx) => {
    for (const q of addNotesToTripQueries(tx, { tripId, noteIds, now })) q.run();
  });
}

/** "移出主题": the photos leave `tripId` and are not auto-assigned to it again. */
export function removePhotosFromTrip(tripId: string, photoIds: readonly string[]): void {
  if (photoIds.length === 0) return;
  const now = Date.now();
  change(tripId, (tx) => {
    for (const q of removePhotosFromTripQueries(tx, { photoIds, now })) q.run();
  });
}

export function removeNotesFromTrip(tripId: string, noteIds: readonly string[]): void {
  if (noteIds.length === 0) return;
  const now = Date.now();
  change(tripId, (tx) => {
    for (const q of removeNotesFromTripQueries(tx, { noteIds, now })) q.run();
  });
}

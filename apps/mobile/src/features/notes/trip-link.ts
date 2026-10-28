import { initialTripChoice, type NoteTripChoice } from '@hereandthen/core';

import {
  addNotesToTrip,
  refreshTripEvents,
  removeNotesFromTrip,
} from '@/features/trips/membership';

// The notes feature's side of trip membership. The rules live in the schema notes of `trips`, in
// `@hereandthen/core` (`note-membership.ts`, used by the form) and in the trips feature
// (`features/trips/membership.ts`, which writes the membership of stored notes and regenerates
// the derived events and route).

/**
 * The trip a new note starts in. A trip named by the caller (the note is opened from a trip card)
 * is a manual member; otherwise the active trip, as an automatic member. A note that is removed
 * from the trip in the form is saved with `excludedTripId`, which keeps automatic assignment from
 * bringing it back.
 */
export function resolveNoteTrip(args: {
  requestedTripId: string | null;
  activeTripId: string | null;
}): NoteTripChoice {
  return initialTripChoice(args);
}

/** A note was created or edited (position, place, check-in): its trip's events follow. */
export function afterNoteChanged(tripId: string | null): void {
  if (tripId) refreshTripEvents(tripId);
}

/** 加入旅程 for a stored note (manual; may take it from another trip). */
export function putNoteInTrip(noteId: string, tripId: string, leftTripId: string | null): void {
  addNotesToTrip(tripId, [noteId]);
  if (leftTripId && leftTripId !== tripId) refreshTripEvents(leftTripId);
}

/** 移出旅程 for a stored note: it is not auto-assigned to that trip again. */
export function takeNoteOutOfTrip(noteId: string, tripId: string): void {
  removeNotesFromTrip(tripId, [noteId]);
}

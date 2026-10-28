import { initialTripChoice, type NoteTripChoice } from '@hereandthen/core';

// SEAM 2 of 2 with the trips feature (issue #18): how a new note gets into a trip, and what must
// happen after a note changed a trip's membership. The membership rules are in the schema notes of
// `trips` and in `@hereandthen/core` (`note-membership.ts`); the trips feature is building its own
// assignment helper in parallel. To wire it up, replace the bodies below with calls to it.

/**
 * The trip a new note starts in. A trip named by the caller (the note is opened from a trip card)
 * is a manual member; otherwise the active trip, as an automatic member. Notes and check-ins
 * always join the active trip (issue #18); a note that is removed from the trip in the form is
 * saved with `excludedTripId`, which keeps automatic assignment from bringing it back.
 */
export function resolveNoteTrip(args: {
  requestedTripId: string | null;
  activeTripId: string | null;
}): NoteTripChoice {
  return initialTripChoice(args);
}

/**
 * Called after a note was written or its trip membership changed, with the trip it was in and the
 * trip it left (either may be null). The events of a trip are derived data that is regenerated
 * after membership changes (docs/tech-stack.md 3.2); until the trips feature offers that, nothing
 * happens here and the trips screens regenerate when they open.
 */
export function afterNoteTripChanged(change: {
  noteId: string;
  joinedTripId: string | null;
  leftTripId: string | null;
}): void {
  void change;
}

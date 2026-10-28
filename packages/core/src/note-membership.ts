// Trip membership of a note while it is being written (docs/tech-stack.md 3.2, "主题归属"). The form
// starts from the trip the note was opened for, and the user may leave or join before saving.
// Rules: a trip chosen by rule (the active trip) is `auto`; one the user asked for (opened from a
// trip, or the "加入旅程" chip) is `manual`; leaving remembers the trip in `excludedTripId` so the
// automatic assignment of the trips feature does not bring the note back.

export type MembershipSource = 'auto' | 'manual';

export type NoteTripChoice = {
  tripId: string | null;
  /** Null exactly when `tripId` is null. */
  tripSource: MembershipSource | null;
  excludedTripId: string | null;
};

export const NO_TRIP: NoteTripChoice = { tripId: null, tripSource: null, excludedTripId: null };

/** The trip a new note starts in: the one named by the caller (manual), else the active trip (auto). */
export function initialTripChoice(args: {
  requestedTripId: string | null;
  activeTripId: string | null;
}): NoteTripChoice {
  if (args.requestedTripId) {
    return { tripId: args.requestedTripId, tripSource: 'manual', excludedTripId: null };
  }
  if (args.activeTripId) {
    return { tripId: args.activeTripId, tripSource: 'auto', excludedTripId: null };
  }
  return NO_TRIP;
}

/** 移出旅程: no trip, and the old one is remembered as excluded. */
export function leaveTrip(choice: NoteTripChoice): NoteTripChoice {
  return {
    tripId: null,
    tripSource: null,
    excludedTripId: choice.tripId ?? choice.excludedTripId,
  };
}

/** 加入旅程: manual membership; an exclusion of the same trip is cleared. */
export function joinTrip(choice: NoteTripChoice, tripId: string): NoteTripChoice {
  return {
    tripId,
    tripSource: 'manual',
    excludedTripId: choice.excludedTripId === tripId ? null : choice.excludedTripId,
  };
}

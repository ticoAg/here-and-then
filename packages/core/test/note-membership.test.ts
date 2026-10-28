import { describe, expect, it } from 'vitest';
import { initialTripChoice, joinTrip, leaveTrip, NO_TRIP } from '../src';

describe('note trip membership', () => {
  it('starts in the active trip as an automatic member', () => {
    expect(initialTripChoice({ requestedTripId: null, activeTripId: 'a' })).toEqual({
      tripId: 'a',
      tripSource: 'auto',
      excludedTripId: null,
    });
  });

  it('prefers the trip the caller asked for, and then it is manual', () => {
    expect(initialTripChoice({ requestedTripId: 'r', activeTripId: 'a' })).toEqual({
      tripId: 'r',
      tripSource: 'manual',
      excludedTripId: null,
    });
  });

  it('has no trip when there is neither', () => {
    expect(initialTripChoice({ requestedTripId: null, activeTripId: null })).toEqual(NO_TRIP);
  });

  it('remembers the trip it was removed from, with no source', () => {
    const left = leaveTrip(initialTripChoice({ requestedTripId: null, activeTripId: 'a' }));
    expect(left).toEqual({ tripId: null, tripSource: null, excludedTripId: 'a' });
    // Leaving twice keeps the exclusion.
    expect(leaveTrip(left).excludedTripId).toBe('a');
  });

  it('joining is manual, clears an exclusion of that trip and keeps one of another', () => {
    expect(joinTrip({ tripId: null, tripSource: null, excludedTripId: 'a' }, 'a')).toEqual({
      tripId: 'a',
      tripSource: 'manual',
      excludedTripId: null,
    });
    expect(joinTrip({ tripId: null, tripSource: null, excludedTripId: 'a' }, 'b')).toEqual({
      tripId: 'b',
      tripSource: 'manual',
      excludedTripId: 'a',
    });
  });
});

import {
  activeTripQuery,
  decideSuggestionQuery,
  insertTripQuery,
  setTripStateQuery,
  tripByIdQuery,
  trips,
  type PlannedPlace,
  type StorageState,
  type Trip,
} from '@hereandthen/db';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { i18n } from '@/i18n';
import { locationProvider } from '@/platform/location';
import { newId } from '@/platform/ids';
import { trackRecorder } from '@/platform/track-recorder';

import { regenerateTripEvents } from './events';
import { assignToActiveTrip, assignToTrip } from './membership';
import { ensureTrackSink, flushTrackPoints } from './track-sink';

// Lifecycle of trips: start travel mode, create a trip after the fact, end it, continue it.

/** There is an active trip already; only one can be active at a time. */
export class ActiveTripExistsError extends Error {
  constructor(readonly trip: Trip) {
    super('active trip exists');
  }
}

/** What happened to "记录行程轨迹". */
export type TrackOutcome = 'off' | 'recording' | 'unsupported' | 'denied' | 'failed';

/**
 * Starts the recorder for a trip: location permission, then the foreground service with its
 * notification. Never throws; the outcome says what the user should be told.
 */
export async function beginTracking(trip: Pick<Trip, 'id' | 'name'>): Promise<TrackOutcome> {
  if (!trackRecorder.isSupported()) return 'unsupported';
  try {
    const permission = await locationProvider.requestPermission();
    if (permission.state !== 'granted') return 'denied';
    await trackRecorder.start(trip.id, {
      notificationTitle: i18n.t('trips:track.notificationTitle', { name: trip.name }),
      notificationText: i18n.t('trips:track.notificationText'),
    });
    ensureTrackSink();
    return 'recording';
  } catch {
    return 'failed';
  }
}

export type StartTripInput = {
  name: string;
  autoAddPhotos: boolean;
  autoPoi: boolean;
  recordTrack: boolean;
  defaultVisibility: StorageState;
  plannedPlaces: PlannedPlace[];
};

/**
 * Creates a trip that starts now and turns travel mode on. If the user asked for the track and
 * it cannot be recorded (no support, no permission), travel mode still starts, `recordTrack` is
 * stored as false and the outcome tells why.
 */
export async function startTravelMode(
  input: StartTripInput,
): Promise<{ tripId: string; track: TrackOutcome }> {
  const active = activeTripQuery(db).all()[0];
  if (active) throw new ActiveTripExistsError(active);
  const now = Date.now();
  const id = newId();
  const name = input.name.trim();
  db.transaction((tx) => {
    insertTripQuery(tx, {
      id,
      name,
      status: 'active',
      startAt: now,
      endAt: null,
      defaultVisibility: input.defaultVisibility,
      autoAddPhotos: input.autoAddPhotos,
      autoPoi: input.autoPoi,
      recordTrack: input.recordTrack,
      plannedPlaces: input.plannedPlaces.length > 0 ? input.plannedPlaces : null,
      updatedAt: now,
    }).run();
  });
  let track: TrackOutcome = 'off';
  if (input.recordTrack) {
    track = await beginTracking({ id, name });
    if (track !== 'recording') {
      db.update(trips).set({ recordTrack: false, updatedAt: Date.now() }).where(eq(trips.id, id)).run();
    }
  }
  return { tripId: id, track };
}

export type BackfillInput = {
  name: string;
  /** UTC ms; usually the start of a local day. */
  startAt: number;
  /** UTC ms; usually the end of a local day. */
  endAt: number;
  defaultVisibility: StorageState;
  plannedPlaces: PlannedPlace[];
  /** The "从相册识别" suggestion this trip was made from, to remember it as accepted. */
  suggestion?: { key: string; startAt: number; endAt: number };
};

/**
 * Creates an ended trip for a journey in the past and gives it the photos and notes of the time
 * range that belong to no trip. Returns the new trip's id.
 */
export function createBackfillTrip(input: BackfillInput): string {
  const now = Date.now();
  const id = newId();
  db.transaction((tx) => {
    insertTripQuery(tx, {
      id,
      name: input.name.trim(),
      status: 'ended',
      startAt: input.startAt,
      endAt: input.endAt,
      defaultVisibility: input.defaultVisibility,
      plannedPlaces: input.plannedPlaces.length > 0 ? input.plannedPlaces : null,
      updatedAt: now,
    }).run();
    if (input.suggestion) {
      decideSuggestionQuery(tx, {
        id: input.suggestion.key,
        status: 'accepted',
        startAt: input.suggestion.startAt,
        endAt: input.suggestion.endAt,
        tripId: id,
        now,
      }).run();
    }
  });
  assignToTrip(id, { fromMs: input.startAt, toMs: input.endAt, photos: true, now });
  regenerateTripEvents(id, now);
  return id;
}

/** The user ignored a suggestion; it is not offered again. */
export function dismissSuggestion(s: { key: string; startMs: number; endMs: number }): void {
  decideSuggestionQuery(db, {
    id: s.key,
    status: 'dismissed',
    startAt: s.startMs,
    endAt: s.endMs,
    tripId: null,
    now: Date.now(),
  }).run();
}

/**
 * Ends travel mode: stops the recorder and stores its last points, gives the trip the records of
 * its range one more time, closes the range and rebuilds the events. `endAt` defaults to now; the
 * forgotten-travel-mode prompt passes the time of the last record instead.
 */
export async function endTrip(tripId: string, endAt?: number): Promise<void> {
  const trip = tripByIdQuery(db, tripId).all()[0];
  if (!trip || trip.status !== 'active') return;
  const now = Date.now();
  const end = Math.max(trip.startAt ?? 0, endAt ?? now);
  if (trackRecorder.isSupported()) {
    try {
      const status = await trackRecorder.getStatus();
      if (status.state === 'recording' && status.tripId === tripId) await trackRecorder.stop();
    } catch {
      // The service may already be gone; the buffered points are still drained below.
    }
    await flushTrackPoints();
  }
  if (trip.startAt != null) {
    assignToTrip(tripId, { fromMs: trip.startAt, toMs: end, photos: trip.autoAddPhotos, now });
  }
  db.transaction((tx) => {
    setTripStateQuery(tx, { id: tripId, status: 'ended', endAt: end, now }).run();
  });
  regenerateTripEvents(tripId, now);
}

/** 继续旅行: an ended trip becomes the active one again. Throws if another trip is active. */
export async function resumeTrip(tripId: string): Promise<void> {
  const trip = tripByIdQuery(db, tripId).all()[0];
  if (!trip || trip.status === 'active') return;
  const other = activeTripQuery(db).all()[0];
  if (other) throw new ActiveTripExistsError(other);
  const now = Date.now();
  db.transaction((tx) => {
    setTripStateQuery(tx, { id: tripId, status: 'active', endAt: null, now }).run();
  });
  assignToActiveTrip(now);
  if (trip.recordTrack) await beginTracking(trip);
}

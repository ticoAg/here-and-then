import {
  decidedSuggestionsQuery,
  trackPointsQuery,
  events,
  notes,
  photoRecords,
  photoListQuery,
  tripLastActivityQuery,
  type Trip,
} from '@hereandthen/db';
import {
  buildTripRoute,
  isTravelModeForgotten,
  suggestTrips,
  type AlbumPhoto,
  type RouteEvent,
  type RouteTrackSample,
  type TripRoute,
  type TripSuggestion,
} from '@hereandthen/core';
import { and, count, eq, isNull } from 'drizzle-orm';
import { useFocusEffect } from 'expo-router';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { db } from '@/db';
import type { PhotoRef, SourceKind } from '@/platform/media-index';
import { trackRecorder, type TrackRecorderStatus } from '@/platform/track-recorder';

import { deviceOffsetMin } from './format';

/** A number that goes up each time the screen gains focus, to re-run queries live queries miss. */
export function useFocusTick(): number {
  const [tick, setTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setTick((n) => n + 1);
    }, []),
  );
  return tick;
}

/** The current time, refreshed every `everyMs`. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const EMPTY_ROUTE: TripRoute = { segments: [], distanceM: 0 };

/**
 * The route of a trip: the recorded track where there is one, else the lines between its events.
 * The track is read from the database on focus and, for a trip in progress, every 30 seconds
 * (a live query would run again for each recorded point).
 */
export function useTripRoute(
  trip: Pick<Trip, 'id' | 'startAt' | 'status'> | null,
  events: readonly RouteEvent[],
  refreshKey = 0,
): TripRoute {
  const tripId = trip?.id;
  const live = trip?.status === 'active';
  // A trip in progress reads its track again every 30 seconds.
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setVersion((v) => v + 1), 30_000);
    return () => clearInterval(timer);
  }, [live]);
  const track = useMemo<RouteTrackSample[]>(
    () =>
      tripId
        ? trackPointsQuery(db, tripId)
            .all()
            .map((p) => ({ t: p.t, lat: p.lat, lng: p.lng, accuracyM: p.accuracy }))
        : [],
    // refreshKey and version only force a new read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tripId, refreshKey, version],
  );
  const startAt = trip?.startAt ?? null;
  return useMemo(
    () =>
      startAt == null
        ? EMPTY_ROUTE
        : buildTripRoute({
            tripStartMs: startAt,
            events,
            track,
            options: { deviceOffsetMinAt: deviceOffsetMin },
          }),
    [startAt, events, track],
  );
}

/**
 * Whether the active trip looks forgotten: no photo, note or track point (and not just its
 * start) for more than 24 hours. `lastActivityAt` is the time to end the trip at.
 */
export function useForgottenTravelMode(
  trip: Pick<Trip, 'id' | 'startAt'> | null,
  refreshKey: number,
): { forgotten: boolean; lastActivityAt: number | null } {
  const now = useNow();
  const tripId = trip?.id;
  const startAt = trip?.startAt ?? 0;
  const last = useMemo(() => {
    if (!tripId) return null;
    const row = tripLastActivityQuery(db, tripId).all()[0];
    return Math.max(startAt, row?.photoAt ?? 0, row?.noteAt ?? 0, row?.trackAt ?? 0);
    // refreshKey forces a new read when the screen regains focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, startAt, refreshKey]);
  return {
    forgotten: tripId != null && last != null && isTravelModeForgotten(last, now),
    lastActivityAt: last,
  };
}

export type SuggestionState = {
  suggestion: TripSuggestion | null;
  /** Photos for the thumbnails of the suggestion. */
  samples: PhotoRef[];
};

/**
 * The first open "从相册识别" suggestion: computed from the located photos of the index, minus
 * those that overlap a trip, minus the ones the user decided on. The computation waits for
 * navigation animations to finish and runs again when the screen regains focus.
 */
export function useTripSuggestion(
  ranges: readonly { startMs: number; endMs: number }[],
  refreshKey: number,
): SuggestionState {
  const { data: decided } = useLiveQuery(decidedSuggestionsQuery(db));
  const [found, setFound] = useState<{
    list: TripSuggestion[];
    refs: Map<string, PhotoRef>;
  }>({ list: [], refs: new Map() });

  useEffect(() => {
    // Let the navigation animation finish before reading the whole index.
    const timer = setTimeout(() => {
      const rows = photoListQuery(db, { location: 'known' }).all();
      const photos: AlbumPhoto[] = rows.map((r) => ({
        id: r.id,
        takenAt: r.takenAt,
        takenOffsetMin: r.takenOffsetMin,
        lat: r.lat,
        lng: r.lng,
        placeName: r.placeName,
      }));
      const list = suggestTrips(photos, {
        excludeRanges: ranges,
        deviceOffsetMinAt: deviceOffsetMin,
      });
      const wanted = new Set(list.flatMap((s) => s.samplePhotoIds));
      const refs = new Map<string, PhotoRef>();
      for (const r of rows) {
        if (wanted.has(r.id))
          refs.set(r.id, { sourceKind: r.sourceKind as SourceKind, sourceId: r.sourceId });
      }
      setFound({ list, refs });
    }, 350);
    return () => clearTimeout(timer);
  }, [ranges, refreshKey]);

  return useMemo(() => {
    const decidedKeys = new Set(decided.map((d) => d.id));
    const suggestion = found.list.find((s) => !decidedKeys.has(s.key)) ?? null;
    const samples = suggestion
      ? suggestion.samplePhotoIds.flatMap((id) => {
          const ref = found.refs.get(id);
          return ref ? [ref] : [];
        })
      : [];
    return { suggestion, samples };
  }, [found, decided]);
}

/** Polls the recorder while a trip with "record track" is active; null when not applicable. */
export function useTrackRecorderStatus(
  trip: Pick<Trip, 'id' | 'status' | 'recordTrack'> | null,
  refreshKey = 0,
): TrackRecorderStatus | null {
  const [status, setStatus] = useState<TrackRecorderStatus | null>(null);
  const tripId = trip?.id;
  const watch = trip?.status === 'active' && trip.recordTrack && trackRecorder.isSupported();
  useEffect(() => {
    if (!tripId || !watch) return;
    let alive = true;
    const load = () =>
      trackRecorder.getStatus().then(
        (s) => alive && setStatus(s),
        () => undefined,
      );
    void load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [tripId, watch, refreshKey]);
  return watch ? status : null;
}

export type TripCounts = { photos: number; notes: number; events: number };

/** Live counts of a trip's photos, notes and events (the "places" of the trips page). */
export function useTripCounts(tripId: string | undefined): TripCounts {
  const id = tripId ?? '';
  const photos = useLiveQuery(
    db
      .select({ n: count() })
      .from(photoRecords)
      .where(and(eq(photoRecords.tripId, id), isNull(photoRecords.deletedAt))),
    [id],
  ).data;
  const noteRows = useLiveQuery(
    db
      .select({ n: count() })
      .from(notes)
      .where(and(eq(notes.tripId, id), isNull(notes.deletedAt))),
    [id],
  ).data;
  const eventRows = useLiveQuery(
    db
      .select({ n: count() })
      .from(events)
      .where(and(eq(events.tripId, id), isNull(events.deletedAt))),
    [id],
  ).data;
  return { photos: photos[0]?.n ?? 0, notes: noteRows[0]?.n ?? 0, events: eventRows[0]?.n ?? 0 };
}

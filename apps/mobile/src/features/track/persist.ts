import { isBenchmarkTripId } from '@hereandthen/core';
import { existingTripIdsQuery, insertTrackPoints } from '@hereandthen/db';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { db } from '@/db';
import { trackRecorder, type TrackPoint } from '@/platform/track-recorder';

/**
 * Writes route points to `track_points` and acknowledges them to the recorder. JS is the only
 * database writer; the service keeps a file buffer, so nothing is lost while the app is closed.
 *
 * Points of the S5 benchmark are left alone (the benchmark screen handles them): benchmark runs
 * have no trip, and nothing from them may land in a real trip.
 */

/**
 * Stores the points of one trip and acknowledges them. Points of a trip that no longer exists
 * (deleted meanwhile) can never be stored; they are acknowledged and dropped.
 */
async function storeAndAcknowledge(tripId: string, points: readonly TrackPoint[]): Promise<void> {
  if (points.length === 0 || isBenchmarkTripId(tripId)) return;
  if (existingTripIdsQuery(db, [tripId]).all().length > 0) {
    db.transaction((tx) => {
      insertTrackPoints(tx, tripId, points);
    });
  }
  const newest = points.reduce((max, p) => Math.max(max, p.t), 0);
  await trackRecorder.acknowledgePoints(tripId, newest);
}

// One writer at a time: the live listener and the drain on resume can overlap.
let queue: Promise<unknown> = Promise.resolve();

// After a failed write, the next live batch drains everything instead: acknowledging a newer
// point would also drop the older ones that were never stored.
let drainNext = false;

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task, task).catch((error) => {
    drainNext = true;
    throw error;
  });
  queue = run.catch(() => {});
  return run;
}

async function drainAll(): Promise<number> {
  let stored = 0;
  for (const { tripId, points } of await trackRecorder.drainPoints()) {
    await storeAndAcknowledge(tripId, points);
    if (!isBenchmarkTripId(tripId)) stored += points.length;
  }
  drainNext = false;
  return stored;
}

/** Writes everything the service buffered. Returns the number of points stored. */
export function persistBufferedPoints(): Promise<number> {
  let stored = 0;
  return enqueue(async () => {
    stored = await drainAll();
  }).then(() => stored);
}

/**
 * Keeps the database up to date with the recorder while the app is open: drains the buffer at
 * start and whenever the app returns to the foreground, and writes live points as they arrive.
 * Mount it once, in the root layout.
 */
export function useTrackPersistence(): void {
  useEffect(() => {
    if (!trackRecorder.isSupported()) return;
    const report = (error: unknown) => console.warn('Track persistence failed', error);

    void persistBufferedPoints().catch(report);
    const unsubscribe = trackRecorder.onPoints((tripId, points) => {
      void enqueue(async () => {
        if (drainNext) await drainAll();
        else await storeAndAcknowledge(tripId, points);
      }).catch(report);
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void persistBufferedPoints().catch(report);
    });
    return () => {
      unsubscribe();
      appState.remove();
    };
  }, []);
}

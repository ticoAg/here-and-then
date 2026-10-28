import { insertTrackPointsQueries } from '@hereandthen/db';

import { db } from '@/db';
import { trackRecorder, type TrackPoint } from '@/platform/track-recorder';

/**
 * Writes the points of `track-recorder` to `track_points` (JS is the only database writer, see
 * the TrackRecorder contract). The foreground service keeps recording while the app is closed
 * and buffers the points, so this drains the buffer at app start and subscribes for live ones.
 * Points are stored with `onConflictDoNothing`, so a point delivered twice is harmless (another
 * feature, such as the S5 benchmark, may drain too).
 */

let subscribed = false;

function store(tripId: string, points: readonly TrackPoint[]): void {
  if (points.length === 0) return;
  try {
    db.transaction((tx) => {
      for (const q of insertTrackPointsQueries(tx, {
        tripId,
        points: points.map((p) => ({
          t: p.t,
          lat: p.lat,
          lng: p.lng,
          accuracyM: p.accuracyM,
          altitudeM: p.altitudeM,
          speedMps: p.speedMps,
        })),
      })) {
        q.run();
      }
    });
  } catch {
    // The trip may be gone; the points cannot be kept without it.
  }
}

/** Moves the points the service buffered into the database. */
export async function flushTrackPoints(): Promise<void> {
  if (!trackRecorder.isSupported()) return;
  try {
    for (const batch of await trackRecorder.drainPoints()) store(batch.tripId, batch.points);
  } catch {
    // Draining is retried at the next app start.
  }
}

/** Starts storing points: drains the buffer once and listens for the rest. Idempotent. */
export function ensureTrackSink(): void {
  if (subscribed || !trackRecorder.isSupported()) return;
  subscribed = true;
  trackRecorder.onPoints(store);
  void flushTrackPoints();
}

import { decideOnSite } from '@hereandthen/core';
import {
  clearPendingWithoutPositionQuery,
  notePoiQuery,
  notePoiUsedQuery,
  pendingPoiNotesQuery,
  resolvePendingNotePoiQuery,
} from '@hereandthen/db';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { db } from '@/db';

import { matchPoiForNote } from './poi-link';
import { afterNoteChanged } from './trip-link';

/** How often a foreground app retries notes that could not be matched. There is no network-state library. */
const RETRY_MS = 5 * 60_000;
const BATCH = 20;

let running = false;

/**
 * Matches the notes that were saved offline (`poi_match_pending`) to a POI. For each note with a
 * position it asks the matcher; "unavailable" (still offline) stops the pass, any other answer
 * ends the note's pending state: a confident match links the POI (`poiSource = 'auto'`), anything
 * else leaves the note without one. A check-in whose position came from the device is judged
 * on site now that its POI is known (its fix was fresh when the note was saved, so age does not
 * count); photo-based positions stay unmarked. Returns how many notes were settled.
 */
export async function runPendingPoiMatches(now: () => number = Date.now): Promise<number> {
  if (running) return 0;
  running = true;
  let settled = 0;
  try {
    clearPendingWithoutPositionQuery(db, now()).run();
    const pending = pendingPoiNotesQuery(db, BATCH).all();
    for (const note of pending) {
      if (note.lat == null || note.lng == null) continue;
      const outcome = await matchPoiForNote({
        lat: note.lat,
        lng: note.lng,
        accuracyM: note.locationAccuracyM,
      });
      const { match } = outcome;
      // Not final (offline, or no server): leave this and the later notes pending.
      if (!outcome.settled) break;
      const at = now();
      if (match.confidence === 'auto' && match.poi) {
        const poiId = match.poi.id;
        const poi = notePoiQuery(db, poiId).all()[0];
        let onSite: boolean | undefined;
        let checkInDistanceM: number | null | undefined;
        if (note.checkIn && poi) {
          const decision = decideOnSite({
            position: { lat: note.lat, lng: note.lng },
            poi,
            evidence:
              note.locationSource === 'device'
                ? {
                    source: 'device',
                    accuracyM: note.locationAccuracyM,
                    ageMs: 0,
                    mocked: false,
                  }
                : { source: 'photo', ageMs: Number.POSITIVE_INFINITY },
          });
          onSite = decision.onSite;
          checkInDistanceM = decision.distanceM;
        }
        db.transaction((tx) => {
          resolvePendingNotePoiQuery(tx, {
            id: note.id,
            poiId,
            onSite,
            checkInDistanceM,
            now: at,
          }).run();
          notePoiUsedQuery(tx, { poiId, now: at }).run();
        });
      } else {
        resolvePendingNotePoiQuery(db, { id: note.id, poiId: null, now: at }).run();
      }
      if (match.confidence === 'auto' && match.poi) afterNoteChanged(note.tripId);
      settled += 1;
    }
  } finally {
    running = false;
  }
  return settled;
}

/**
 * Runs the pending pass when the app starts, whenever it returns to the foreground, and every few
 * minutes while it is in the foreground. Mount it once, in the app shell.
 */
export function usePendingPoiMatching() {
  useEffect(() => {
    const run = () => void runPendingPoiMatches().catch(() => undefined);
    run();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') run();
    }, RETRY_MS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, []);
}

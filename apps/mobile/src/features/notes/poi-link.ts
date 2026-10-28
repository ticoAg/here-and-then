import type { LatLng } from '@hereandthen/core';

// SEAM 1 of 2 with the POI feature (issue #22): the one place the notes feature asks "which POI is
// here?". The POI feature builds `matchPoi(lat, lng, accuracy?)` in `src/features/poi/`, returning
// `{ poi, distanceM, confidence: 'auto' | 'suggest' | 'none' }`. Until it is merged this wrapper
// answers `none`. To wire it up, replace the body of `matchPoiForNote` by
//
//   try { return { status: 'ok', match: await matchPoi(at.lat, at.lng, at.accuracyM ?? undefined) }; }
//   catch { return { status: 'unavailable' }; }
//
// What the notes feature needs from `poi`: its `id` is the local `pois.id`, so the place must
// already be cached in `pois` (the matcher writes it, as the picker does). Rejecting (or throwing)
// means the lookup could not run, for example offline: the note is then saved with
// `poiMatchPending` and matched later by `pending-poi.ts`. An answer of `none`, even when offline
// with an empty cache, is final.

export type PoiMatchConfidence = 'auto' | 'suggest' | 'none';

export type PoiMatch = {
  poi: { id: string } | null;
  distanceM: number | null;
  confidence: PoiMatchConfidence;
};

export type PoiMatchOutcome =
  | { status: 'ok'; match: PoiMatch }
  /** The lookup could not run (offline). Try again later. */
  | { status: 'unavailable' };

const NONE: PoiMatch = { poi: null, distanceM: null, confidence: 'none' };

export async function matchPoiForNote(
  at: LatLng & { accuracyM?: number | null },
): Promise<PoiMatchOutcome> {
  void at;
  return { status: 'ok', match: NONE };
}

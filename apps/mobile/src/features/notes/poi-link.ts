import type { LatLng } from '@hereandthen/core';

import { matchPoi } from '@/features/poi';

// The one place the notes feature asks "which POI is here?" (issue #22). It wraps `matchPoi` of
// the POI feature, which never throws and writes no link: the notes feature stores `poiId` and
// `poiSource` itself (`auto` for a confident match, `manual` when the user accepts a suggestion).

export type PoiMatchConfidence = 'auto' | 'suggest' | 'none';

export type PoiMatch = {
  /** `pois.id` of the place: it is cached in `pois` already. */
  poi: { id: string } | null;
  distanceM: number | null;
  confidence: PoiMatchConfidence;
};

export type PoiMatchResult = {
  match: PoiMatch;
  /**
   * The answer is final. A confident local match is final; otherwise the answer is only final
   * when the Worker was asked and answered. Offline, or with no server configured, a note that
   * got no confident match is saved with `poiMatchPending` and matched again later.
   */
  settled: boolean;
};

export async function matchPoiForNote(
  at: LatLng & { accuracyM?: number | null },
): Promise<PoiMatchResult> {
  const result = await matchPoi(at.lat, at.lng, at.accuracyM ?? undefined);
  return {
    match: {
      poi: result.poi ? { id: result.poi.id } : null,
      distanceM: result.distanceM,
      confidence: result.confidence,
    },
    settled: result.confidence === 'auto' || result.remote === 'ok',
  };
}

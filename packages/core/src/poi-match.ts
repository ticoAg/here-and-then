// Decides whether a position clearly belongs to one place (docs/tech-stack.md 3.4). Pure: the POI
// feature finds the candidates (local cache, then the provider) and asks this for the verdict.
//
// Thresholds, all meters:
// - auto: the nearest place is within 60 m, the fix is good (accuracy 100 m or better, or unknown)
//   and the nearest place is clearly nearer than the second: at least 30 m nearer and at most
//   half as far. Dense areas (many places within a few meters) never reach `auto`.
// - suggest: the nearest place is within 300 m (or within the fix's accuracy if that is larger),
//   but not clear enough for `auto`. The UI offers the candidates and the user decides.
// - none: nothing within that range.

export const POI_AUTO_RADIUS_M = 60;
export const POI_AUTO_MIN_GAP_M = 30;
export const POI_AUTO_MAX_RATIO = 0.5;
export const POI_AUTO_MAX_ACCURACY_M = 100;
export const POI_SUGGEST_RADIUS_M = 300;

export type PoiConfidence = 'auto' | 'suggest' | 'none';

export type PoiVerdict<T> = {
  /** The nearest candidate, or null for `none`. */
  best: T | null;
  confidence: PoiConfidence;
  /** All candidates in range, nearest first (for the "suggest" list). */
  ranked: T[];
};

/**
 * @param candidates places with their distance in meters from the position, in any order
 * @param accuracyM the horizontal accuracy of the fix, when known
 */
export function classifyPoiCandidates<T extends { distanceM: number }>(
  candidates: readonly T[],
  accuracyM?: number | null,
): PoiVerdict<T> {
  const reach = Math.max(POI_SUGGEST_RADIUS_M, accuracyM ?? 0);
  const ranked = candidates
    .filter((c) => c.distanceM <= reach)
    .sort((a, b) => a.distanceM - b.distanceM);
  const first = ranked[0];
  if (!first) return { best: null, confidence: 'none', ranked };
  const second = ranked[1];
  const goodFix = accuracyM == null || accuracyM <= POI_AUTO_MAX_ACCURACY_M;
  const clearlyNearer =
    !second ||
    (second.distanceM - first.distanceM >= POI_AUTO_MIN_GAP_M &&
      first.distanceM <= second.distanceM * POI_AUTO_MAX_RATIO);
  const auto = first.distanceM <= POI_AUTO_RADIUS_M && goodFix && clearlyNearer;
  return { best: first, confidence: auto ? 'auto' : 'suggest', ranked };
}

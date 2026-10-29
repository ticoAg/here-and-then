import { newId } from '@/platform/ids';

/**
 * Hands the places of a copied route (复制路线 on a public blog) or a single place ("加入旅程计划"
 * on a place page) to 开始旅程 (`/trips/new`), which turns them into the trip's planned places.
 * Like a photo selection (selection-handoff.ts) the list does not go into the URL:
 *
 *   const requestId = putPlannedPlaces(stops.map(toDraft));
 *   router.push(routes.newTrip({ plannedRequestId: requestId }));
 *
 * The form reads it when it opens, and drops it when it is done:
 *
 *   const drafts = peekPlannedPlaces(params.plannedRequestId) ?? [];
 *
 * Only names and positions travel: the author's photos and text are never copied. The form makes
 * a `PlannedPlace` of each: for an `osm` draft it stores the place in `pois` (provider `osm`,
 * `providerId`) and links `poiId`; `custom` and `point` drafts belong to someone else's data and
 * become name-only planned places. The store is in memory: after the app was killed the list is
 * gone and the form opens empty.
 */

/** One place to plan, as a public stop (`PublicStopDto`) or a place page gives it. */
export type PlannedPlaceDraft = {
  name: string;
  provider: 'osm' | 'custom' | 'point';
  providerId: string;
  lat: number;
  lng: number;
  /** OSM type such as `tourism`; null when unknown. */
  kind?: string | null;
};

/** Lists nobody took are forgotten oldest first beyond this many. */
const MAX_PENDING = 4;

const pending = new Map<string, readonly PlannedPlaceDraft[]>();

/** Stores a copy of `places` and returns the key to pass as `plannedRequestId`. */
export function putPlannedPlaces(places: readonly PlannedPlaceDraft[]): string {
  const requestId = newId();
  pending.set(
    requestId,
    places.map((p) => ({ ...p })),
  );
  while (pending.size > MAX_PENDING) {
    const oldest = pending.keys().next().value;
    if (oldest === undefined) break;
    pending.delete(oldest);
  }
  return requestId;
}

/** The places stored under `requestId`, or undefined. Leaves them in place. */
export function peekPlannedPlaces(
  requestId: string | null | undefined,
): readonly PlannedPlaceDraft[] | undefined {
  return requestId ? pending.get(requestId) : undefined;
}

/** The places stored under `requestId`, removed; undefined when absent or already taken. */
export function takePlannedPlaces(
  requestId: string | null | undefined,
): readonly PlannedPlaceDraft[] | undefined {
  if (!requestId) return undefined;
  const places = pending.get(requestId);
  pending.delete(requestId);
  return places;
}

/** Forgets a list. */
export function dropPlannedPlaces(requestId: string | null | undefined): void {
  if (requestId) pending.delete(requestId);
}

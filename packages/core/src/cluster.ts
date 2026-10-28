import { haversineMeters, type LatLng } from './geo';

export type ClusterInput = {
  id: string;
  /** UTC milliseconds since epoch. */
  takenAtMs: number;
  /** Absent for photos without GPS; those never split an event by distance. */
  location?: LatLng | null;
};

export type EventCluster = {
  ids: string[];
  startMs: number;
  endMs: number;
  /** Mean of the located members; null when no member has a location. */
  centroid: LatLng | null;
};

export type ClusterOptions = {
  /** Maximum gap between consecutive photos in one event. Default 45 minutes. */
  maxGapMs: number;
  /** Maximum distance from the previous located photo in one event. Default 200 m. */
  maxDistanceM: number;
};

export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = {
  maxGapMs: 45 * 60 * 1000,
  maxDistanceM: 200,
};

/**
 * Groups photos into events. Photos are ordered by time (ties keep input order); a new event
 * starts when the gap to the previous photo exceeds maxGapMs, or when the distance to the
 * previous located photo exceeds maxDistanceM. Both limits are inclusive.
 */
export function clusterEvents(
  items: readonly ClusterInput[],
  options: Partial<ClusterOptions> = {},
): EventCluster[] {
  const { maxGapMs, maxDistanceM } = { ...DEFAULT_CLUSTER_OPTIONS, ...options };
  const sorted = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.takenAtMs - b.item.takenAtMs || a.index - b.index)
    .map((x) => x.item);

  const events: EventCluster[] = [];
  let current: ClusterInput[] = [];
  let lastLocated: LatLng | null = null;

  const flush = () => {
    if (current.length === 0) return;
    const located = current.flatMap((c) => (c.location ? [c.location] : []));
    events.push({
      ids: current.map((c) => c.id),
      startMs: current[0]!.takenAtMs,
      endMs: current[current.length - 1]!.takenAtMs,
      centroid: located.length
        ? {
            lat: located.reduce((s, p) => s + p.lat, 0) / located.length,
            lng: located.reduce((s, p) => s + p.lng, 0) / located.length,
          }
        : null,
    });
  };

  for (const item of sorted) {
    const prev = current[current.length - 1];
    const gapSplit = prev !== undefined && item.takenAtMs - prev.takenAtMs > maxGapMs;
    const distSplit =
      lastLocated !== null &&
      item.location != null &&
      haversineMeters(lastLocated, item.location) > maxDistanceM;
    if (gapSplit || distSplit) {
      flush();
      current = [];
      lastLocated = null;
    }
    current.push(item);
    if (item.location) lastLocated = item.location;
  }
  flush();
  return events;
}

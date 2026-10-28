import { haversineMeters, type LatLng } from './geo';
import { runtimeOffsetMinAt } from './timeline';
import { tripDayNumber } from './trip-day';

// Event segmentation of a trip (spec 「事件视图与路线」, issue #20): the records of a trip, photos
// and notes together, are cut into events, "the same place, a continuous stretch of time".
//
// Rules, in the order they are applied to the next record (records are sorted by time first):
// 1. The gap to the previous record is longer than `maxGapMs`: a new event.
// 2. Both the record and the event have a POI and they are different: a new event. A POI is an
//    identification the user or the app made on purpose, so two different POIs are two events
//    even when they are close (two shops in one street).
// 3. The record has the same POI as the event: the same event, whatever the distance (a large
//    park whose photos are 500 m apart is still one place).
// 4. Otherwise (either side has no POI): the record is farther than `maxDistanceM` from the
//    centroid of the event's located records: a new event. The centroid, not the previous record,
//    so a slow walk of 150 m steps cannot drag one event across a whole city.
// 5. Anything else joins the event. Records without a position never split by distance.
// The limits are inclusive: exactly `maxGapMs` or `maxDistanceM` still joins.
//
// Thresholds are the initial values of the spec and are meant to be tuned on real data.

export const DEFAULT_EVENT_OPTIONS = {
  maxGapMs: 45 * 60 * 1000,
  maxDistanceM: 200,
} as const;

export type EventItemKind = 'photo' | 'note';

/** A photo or note of the trip as the segmentation sees it. */
export type EventItem = {
  id: string;
  kind: EventItemKind;
  /** UTC milliseconds: `takenAt` of a photo, `createdAt` of a note. */
  atMs: number;
  /** Effective position (photo correction, else EXIF; the note's own position). */
  location?: LatLng | null;
  poiId?: string | null;
  /** Minutes east of UTC where the record was made, when known (photos). */
  offsetMin?: number | null;
};

export type EventSegmentOptions = {
  /** Largest pause inside one event. Default 45 minutes. */
  maxGapMs?: number;
  /** Largest distance from the event's centroid. Default 200 m. */
  maxDistanceM?: number;
  /** The device's UTC offset in minutes east at an instant, for records that carry none. */
  deviceOffsetMinAt?: (epochMs: number) => number;
};

export type SegmentedEvent = {
  startMs: number;
  endMs: number;
  /** Members in time order. */
  items: { id: string; kind: EventItemKind }[];
  photoIds: string[];
  noteIds: string[];
  /** Mean of the located members; null when none has a position. */
  center: LatLng | null;
  /** The POI shared by the members that have one; null when none has. */
  poiId: string | null;
  /** 1-based day of the trip (local calendar days of the trip's start) the event starts on. */
  day: number;
  /** UTC offset used for `day`: the first member that records one, else the device's. */
  offsetMin: number;
};

type Open = {
  items: EventItem[];
  sumLat: number;
  sumLng: number;
  located: number;
  poiId: string | null;
};

const byTime = (a: EventItem, b: EventItem) =>
  a.atMs - b.atMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Cuts the records of one trip into events, in time order. `tripStartMs` anchors the day numbers.
 * Records with a non-finite time are ignored.
 */
export function segmentTripEvents(
  items: readonly EventItem[],
  tripStartMs: number,
  options: EventSegmentOptions = {},
): SegmentedEvent[] {
  const maxGapMs = options.maxGapMs ?? DEFAULT_EVENT_OPTIONS.maxGapMs;
  const maxDistanceM = options.maxDistanceM ?? DEFAULT_EVENT_OPTIONS.maxDistanceM;
  const deviceOffset = options.deviceOffsetMinAt ?? runtimeOffsetMinAt;

  const sorted = items.filter((i) => Number.isFinite(i.atMs)).sort(byTime);
  const out: SegmentedEvent[] = [];
  let open: Open | null = null;

  const close = () => {
    if (!open) return;
    const members = open.items;
    const first = members[0]!;
    const offsetMin =
      members.find((m) => m.offsetMin != null)?.offsetMin ?? deviceOffset(first.atMs);
    out.push({
      startMs: first.atMs,
      endMs: members[members.length - 1]!.atMs,
      items: members.map((m) => ({ id: m.id, kind: m.kind })),
      photoIds: members.filter((m) => m.kind === 'photo').map((m) => m.id),
      noteIds: members.filter((m) => m.kind === 'note').map((m) => m.id),
      center: open.located
        ? { lat: open.sumLat / open.located, lng: open.sumLng / open.located }
        : null,
      poiId: open.poiId,
      day: tripDayNumber(tripStartMs, first.atMs, offsetMin),
      offsetMin,
    });
    open = null;
  };

  for (const item of sorted) {
    if (open && splits(open, item, maxGapMs, maxDistanceM)) close();
    if (!open) open = { items: [], sumLat: 0, sumLng: 0, located: 0, poiId: null };
    open.items.push(item);
    if (item.location) {
      open.sumLat += item.location.lat;
      open.sumLng += item.location.lng;
      open.located += 1;
    }
    if (item.poiId) open.poiId ??= item.poiId;
  }
  close();
  return out;
}

function splits(open: Open, item: EventItem, maxGapMs: number, maxDistanceM: number): boolean {
  const last = open.items[open.items.length - 1]!;
  if (item.atMs - last.atMs > maxGapMs) return true;
  if (item.poiId && open.poiId) return item.poiId !== open.poiId;
  if (item.location && open.located > 0) {
    const centroid = { lat: open.sumLat / open.located, lng: open.sumLng / open.located };
    return haversineMeters(centroid, item.location) > maxDistanceM;
  }
  return false;
}

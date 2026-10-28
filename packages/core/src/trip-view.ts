import type { LatLng } from './geo';
import { runtimeOffsetMinAt } from './timeline';
import { tripDayNumber } from './trip-day';

// View models of the trip screen (prototype 17), without any text: the screen words them. Pure
// functions over rows the database returns.

export type TripNoteKind = 'text' | 'voice' | 'photoText' | 'video';

export type ViewEvent = {
  id: string;
  poiId: string | null;
  startAt: number;
  endAt: number;
  center: LatLng | null;
  orderIndex: number;
  day: number;
};

export type ViewPhoto = {
  id: string;
  takenAt: number | null;
  eventId: string | null;
};

export type ViewNote = {
  id: string;
  kind: TripNoteKind;
  createdAt: number;
  body: string | null;
  transcript: string | null;
  checkIn: boolean;
  onSite: boolean;
  eventId: string | null;
};

export type EventCard<E extends ViewEvent = ViewEvent> = {
  event: E;
  /** 1-based number shown on the card and on the map marker. */
  number: number;
  photoCount: number;
  /** Ids of up to `thumbCount` photos, the first of the event. */
  thumbIds: string[];
  voiceCount: number;
  videoCount: number;
  /** Text and photo-text notes. */
  noteCount: number;
  checkInCount: number;
  /** At least one check-in was made on site (实地). */
  onSite: boolean;
  /** The first note with text, shortened; null when none. */
  excerpt: string | null;
};

const MAX_EXCERPT = 80;

/** The text of a note for an excerpt: the body, or the transcript of a voice note. */
export function noteText(n: Pick<ViewNote, 'body' | 'transcript'>): string | null {
  const text = (n.body ?? n.transcript ?? '').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

function shorten(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/** One card per event, in route order, with the counts the card shows. */
export function buildEventCards<E extends ViewEvent>(
  events: readonly E[],
  photos: readonly ViewPhoto[],
  notes: readonly ViewNote[],
  thumbCount = 4,
): EventCard<E>[] {
  const photosOf = new Map<string, ViewPhoto[]>();
  for (const p of photos) {
    if (!p.eventId) continue;
    const list = photosOf.get(p.eventId);
    if (list) list.push(p);
    else photosOf.set(p.eventId, [p]);
  }
  const notesOf = new Map<string, ViewNote[]>();
  for (const n of notes) {
    if (!n.eventId) continue;
    const list = notesOf.get(n.eventId);
    if (list) list.push(n);
    else notesOf.set(n.eventId, [n]);
  }
  return [...events]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((event) => {
      const ps = (photosOf.get(event.id) ?? []).sort(
        (a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0) || (a.id < b.id ? -1 : 1),
      );
      const ns = (notesOf.get(event.id) ?? []).sort((a, b) => a.createdAt - b.createdAt);
      const withText = ns.find((n) => noteText(n) !== null);
      return {
        event,
        number: event.orderIndex + 1,
        photoCount: ps.length,
        thumbIds: ps.slice(0, thumbCount).map((p) => p.id),
        voiceCount: ns.filter((n) => n.kind === 'voice').length,
        videoCount: ns.filter((n) => n.kind === 'video').length,
        noteCount: ns.filter((n) => n.kind === 'text' || n.kind === 'photoText').length,
        checkInCount: ns.filter((n) => n.checkIn).length,
        onSite: ns.some((n) => n.checkIn && n.onSite),
        excerpt: withText ? shorten(noteText(withText)!, MAX_EXCERPT) : null,
      };
    });
}

/** Day numbers that have at least one event or the trip's own days: 1 to the day of `endOrNowMs`. */
export function tripDays(
  startMs: number,
  endOrNowMs: number,
  events: readonly Pick<ViewEvent, 'day'>[] = [],
  offsetMin: number = runtimeOffsetMinAt(endOrNowMs),
): number[] {
  const last = Math.max(
    tripDayNumber(startMs, Math.max(startMs, endOrNowMs), offsetMin),
    ...events.map((e) => e.day),
  );
  return Array.from({ length: last }, (_, i) => i + 1);
}

export type DayGroup<T> = { day: number; items: T[] };

/** Groups already day-tagged items by day, days ascending; the order inside a day is kept. */
export function groupByDay<T extends { day: number }>(items: readonly T[]): DayGroup<T>[] {
  const map = new Map<number, T[]>();
  for (const item of items) {
    const list = map.get(item.day);
    if (list) list.push(item);
    else map.set(item.day, [item]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, list]) => ({ day, items: list }));
}

export type TimelineRow =
  /** Photos taken one after another in the same event, with no note in between. */
  | {
      type: 'photos';
      key: string;
      at: number;
      day: number;
      photoIds: string[];
      eventId: string | null;
    }
  | { type: 'note'; key: string; at: number; day: number; note: ViewNote };

/**
 * The flat timeline of a trip, every record by time: notes one by one, photos collapsed into one
 * row per uninterrupted run inside an event. `offsetMin` is the UTC offset used for day numbers.
 */
export function buildTimelineRows(
  tripStartMs: number,
  photos: readonly ViewPhoto[],
  notes: readonly ViewNote[],
  offsetMin: number = runtimeOffsetMinAt(tripStartMs),
): TimelineRow[] {
  type Entry = { at: number; photo: ViewPhoto } | { at: number; note: ViewNote };
  const entries: Entry[] = [
    ...photos.flatMap((p) => (p.takenAt == null ? [] : [{ at: p.takenAt, photo: p }])),
    ...notes.map((n) => ({ at: n.createdAt, note: n })),
  ].sort((a, b) => {
    if (a.at !== b.at) return a.at - b.at;
    const ka = 'photo' in a ? a.photo.id : a.note.id;
    const kb = 'photo' in b ? b.photo.id : b.note.id;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  const rows: TimelineRow[] = [];
  for (const e of entries) {
    const day = tripDayNumber(tripStartMs, e.at, offsetMin);
    if ('note' in e) {
      rows.push({ type: 'note', key: `n:${e.note.id}`, at: e.at, day, note: e.note });
      continue;
    }
    const last = rows[rows.length - 1];
    if (last && last.type === 'photos' && last.eventId === e.photo.eventId && last.day === day) {
      last.photoIds.push(e.photo.id);
    } else {
      rows.push({
        type: 'photos',
        key: `p:${e.photo.id}`,
        at: e.at,
        day,
        photoIds: [e.photo.id],
        eventId: e.photo.eventId,
      });
    }
  }
  return rows;
}

/** Hours since the last sign of life of an active trip; used by the forgotten-travel-mode prompt. */
export const FORGOTTEN_AFTER_MS = 24 * 3_600_000;

/**
 * Whether travel mode looks forgotten: nothing was recorded (photo, note or track point) for more
 * than 24 hours. `lastActivityMs` is the newest of those, or the start of the trip.
 */
export function isTravelModeForgotten(lastActivityMs: number, nowMs: number): boolean {
  return nowMs - lastActivityMs > FORGOTTEN_AFTER_MS;
}

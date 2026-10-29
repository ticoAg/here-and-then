import {
  SYNC_BLOG_PLACE_NAME_MAX,
  SYNC_BLOG_TITLE_MAX,
  isInAnyPrivacyZone,
  isOnSitePhoto,
  tripDayNumber,
  type BlogTripSummary,
  type LatLng,
  type PrivacyZone,
} from '@hereandthen/core';
import {
  BLOG_LIMITS,
  type BlogBlock,
  type BlogDoc,
  type DaySectionNode,
  type PoiCardNode,
  type StopProvider,
} from './doc';
import {
  blogDoc,
  daySection,
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  poiCard,
  routeMap,
} from './builders';
import { genKeys, withOccurrence } from './gen-keys';
import { validateDoc } from './validate';

// The draft generator (docs/tech-stack.md 7.4, 「游记生成与编辑（#28）」): a trip's days, events,
// photos and notes become a `BlogDoc` with one `daySection` per day. Pure: the app gathers the
// rows from its database and passes the texts (`labels`), so every sentence is worded by i18n and
// this file has no language in it. Every block it makes has a stable `genKey` (gen-keys.ts), so
// regenerating a draft later is `mergeRegenerated(current, buildBlogDraft(...).doc)`.

/** A place an event is linked to (`pois`): what a `poiCard` needs. */
export type DraftPlace = {
  provider: Extract<StopProvider, 'osm' | 'custom'>;
  providerId: string;
  /** BCP 47 tag to name. */
  names: Record<string, string> | null;
  /** OSM type such as `tourism`; null when unknown. */
  kind: string | null;
  lat: number;
  lng: number;
};

export type DraftEvent = {
  id: string;
  /** Local `pois.id`, to tell which photos were taken at the place. */
  poiId: string | null;
  place: DraftPlace | null;
  startAt: number;
  endAt: number;
  /** Mean position of the event's records; null when it has none. */
  center: LatLng | null;
  orderIndex: number;
  /** 1-based day of the trip. */
  day: number;
};

export type DraftPhoto = {
  id: string;
  takenAt: number | null;
  /** Position as shown (the correction if there is one), null when unknown. */
  lat: number | null;
  lng: number | null;
  /** The position is the user's correction, not the original GPS. */
  positionCorrected: boolean;
  /** Camera heading in degrees; null when unknown. */
  headingDeg: number | null;
  eventId: string | null;
  poiId: string | null;
  /** A place name the user gave the photo; names an event that has no place. */
  placeName: string | null;
};

export type DraftNote = {
  id: string;
  kind: 'text' | 'voice' | 'photoText' | 'video';
  /** The body, or the transcript of a voice note; null or empty when there is no text. */
  text: string | null;
  createdAt: number;
  lat: number | null;
  lng: number | null;
  eventId: string | null;
  checkIn: boolean;
  onSite: boolean;
};

export type DraftTrip = {
  name: string;
  startAt: number | null;
  endAt: number | null;
  /** UTC offset in minutes east that the days of the trip are counted in. */
  offsetMin: number;
  /** Length of the route in meters; null when unknown. */
  distanceM: number | null;
};

/** What a day's generated paragraph can say. */
export type DaySummaryFacts = {
  day: number;
  /** Names of the day's places in order, a place visited twice in a row once. */
  places: string[];
  photoCount: number;
  noteCount: number;
};

export type DraftLabels = {
  /** `from` and `to` are the first and last place of the day; null without places. */
  dayTitle(args: { day: number; from: string | null; to: string | null }): string;
  /** The generated paragraph of a day; an empty string leaves it out. */
  daySummary(facts: DaySummaryFacts): string;
  /** Name of an event that has neither a place nor a name a photo gave. */
  unnamedPlace(point: LatLng): string;
};

export type DraftOptions = {
  /** Photos shown per event at most. Default 6. */
  maxPhotosPerEvent?: number;
  /** Photos shown per day at most (an event keeps at least one). Default 12. */
  maxPhotosPerDay?: number;
  /** Photos per `photoGrid`. Default 3. */
  gridSize?: number;
};

export type DraftInput = {
  trip: DraftTrip;
  events: readonly DraftEvent[];
  photos: readonly DraftPhoto[];
  notes: readonly DraftNote[];
  /** UI language tag, to pick the names of places (`zh-Hans`). */
  language: string;
  labels: DraftLabels;
  options?: DraftOptions;
  /**
   * The author's privacy zones. A place inside one keeps its `poiCard` (`toPublicDoc` drops it
   * when serving) but its name is left out of everything the generator words: day titles, the
   * day's summary, note place labels and the trip's origin and destination.
   */
  zones?: readonly PrivacyZone[];
};

export type DocStats = { days: number; stops: number; photos: number };

export type BlogDraft = {
  doc: BlogDoc;
  /** The trip's name; the user's own title is never replaced (the app decides). */
  title: string;
  coverPhotoId: string | null;
  tripSummary: BlogTripSummary;
  /** What the draft banner says: days, places, photos used. */
  stats: DocStats;
};

// ---- photo selection ---------------------------------------------------------------------------

export type SelectablePhoto = { id: string; takenAt: number | null; rank: number };

/**
 * Picks `target` photos from the candidates: the best-ranked tier first (a place's own photos
 * beat the rest); a tier that does not fit entirely is thinned out evenly over time. The result is
 * in time order. Photos without a time sort last. Pure and deterministic.
 */
export function selectPhotos<P extends SelectablePhoto>(
  candidates: readonly P[],
  target: number,
): P[] {
  if (target <= 0) return [];
  const byTime = (a: P, b: P) => {
    const ta = a.takenAt ?? Number.POSITIVE_INFINITY;
    const tb = b.takenAt ?? Number.POSITIVE_INFINITY;
    return ta - tb || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
  if (candidates.length <= target) return [...candidates].sort(byTime);
  const picked: P[] = [];
  const ranks = [...new Set(candidates.map((p) => p.rank))].sort((a, b) => b - a);
  for (const rank of ranks) {
    const tier = candidates.filter((p) => p.rank === rank).sort(byTime);
    const room = target - picked.length;
    if (tier.length <= room) {
      picked.push(...tier);
      continue;
    }
    // Only part of the tier fits: the middle one of each of `room` equal runs in time order.
    for (let i = 0; i < room; i++) {
      const from = Math.floor((i * tier.length) / room);
      const to = Math.floor(((i + 1) * tier.length) / room);
      picked.push(tier[Math.min(tier.length - 1, Math.floor((from + to - 1) / 2))] as P);
    }
    break;
  }
  return picked.sort(byTime);
}

/** How many photos an event of `n` photos shows: all up to 3, then a few more for big events. */
export function photosForEvent(n: number, max: number): number {
  if (n <= 3) return n;
  return Math.min(max, n, 3 + Math.floor((n - 3) / 8));
}

/**
 * Splits `n` photos into groups of at most `size`, as even as possible (4 becomes 2 + 2, 5
 * becomes 3 + 2).
 */
export function groupSizes(n: number, size: number): number[] {
  if (n <= 0) return [];
  const groups = Math.ceil(n / size);
  const base = Math.floor(n / groups);
  const extra = n % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

// ---- names -------------------------------------------------------------------------------------

/** The name of a place for a language: the exact tag, then the language part, then English, then any. */
export function pickPlaceName(
  names: Record<string, string> | null | undefined,
  language: string,
): string | null {
  if (!names) return null;
  const base = language.split('-')[0] ?? language;
  const entries = Object.entries(names).filter(([, v]) => typeof v === 'string' && v.trim() !== '');
  return (
    entries.find(([k]) => k === language)?.[1] ??
    entries.find(([k]) => k.split('-')[0] === base)?.[1] ??
    entries.find(([k]) => k.split('-')[0] === 'en')?.[1] ??
    entries[0]?.[1] ??
    null
  );
}

// ---- limits ------------------------------------------------------------------------------------

/** `text` cut to at most `max` UTF-16 units, without splitting a surrogate pair. */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

const SIZE_ERROR = /too large|too many blocks|too much text|too many photos/;

/**
 * Makes a generated document fit `validateDoc`'s size limits (bytes, blocks, text, cited
 * photos) by dropping blocks from the end of the last days, a tenth at a time, so a long trip
 * gives a shorter draft, never one the editor cannot open. A document that fails for another
 * reason is returned as it is (the caller validates before it writes).
 */
export function fitDocToLimits(doc: BlogDoc): BlogDoc {
  let current = doc;
  for (let guard = 0; guard < 60; guard++) {
    const checked = validateDoc(current);
    if (checked.ok || !SIZE_ERROR.test(checked.error)) return current;
    const total = current.content.reduce((n, d) => n + d.content.length, 0);
    if (total === 0) return current;
    let drop = Math.max(1, Math.ceil(total / 10));
    const content = current.content.map((d) => ({ ...d, content: [...d.content] }));
    for (let i = content.length - 1; i >= 0 && drop > 0; i--) {
      const day = content[i] as DaySectionNode;
      const n = Math.min(drop, day.content.length);
      day.content.length -= n;
      drop -= n;
    }
    current = { type: 'doc', content };
  }
  return current;
}

// ---- the generator -----------------------------------------------------------------------------

type EventPlan = {
  event: DraftEvent;
  name: string;
  /** The poiCard to show, null when the event has no position at all. */
  card: PoiCardNode | null;
  /** The card lies inside a privacy zone: its name stays out of generated text. */
  inZone: boolean;
  photos: (DraftPhoto & SelectablePhoto)[];
  picked: (DraftPhoto & SelectablePhoto)[];
  notes: DraftNote[];
};

const coordKey = (p: LatLng) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
const hasText = (n: DraftNote): n is DraftNote & { text: string } =>
  n.text !== null && n.text.trim() !== '';
const sortById = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function planEvent(
  event: DraftEvent,
  photos: readonly DraftPhoto[],
  notes: readonly DraftNote[],
  input: DraftInput,
): EventPlan {
  const ownPhotos = photos.filter((p) => p.eventId === event.id);
  const ownNotes = notes.filter((n) => n.eventId === event.id);
  const placeName = event.place ? pickPlaceName(event.place.names, input.language) : null;
  const photoName = ownPhotos.find((p) => p.placeName && p.placeName.trim() !== '')?.placeName;
  const at: LatLng | null = event.place
    ? { lat: event.place.lat, lng: event.place.lng }
    : event.center;
  const name = clipText(
    placeName ?? photoName?.trim() ?? (at ? input.labels.unnamedPlace(at) : ''),
    BLOG_LIMITS.maxName,
  );
  const onSite = ownNotes.some((n) => n.checkIn && n.onSite);
  const inZone = at !== null && isInAnyPrivacyZone(at, input.zones ?? []);

  let card: PoiCardNode | null = null;
  if (at) {
    const provider: StopProvider = event.place ? event.place.provider : 'point';
    const providerId = event.place
      ? clipText(event.place.providerId, BLOG_LIMITS.maxProviderId)
      : '';
    const key = genKeys.poi(event.day, provider, event.place ? providerId : coordKey(at));
    card = poiCard(
      {
        provider,
        providerId,
        name: name || clipText(input.labels.unnamedPlace(at), BLOG_LIMITS.maxName),
        lat: at.lat,
        lng: at.lng,
        kind: event.place?.kind != null ? clipText(event.place.kind, BLOG_LIMITS.maxKind) : null,
        onSite,
      },
      { genKey: key },
    );
  }

  const ranked = ownPhotos.map((p) => {
    const atPlace =
      (p.poiId !== null && p.poiId === event.poiId) ||
      (event.place !== null &&
        isOnSitePhoto(
          {
            lat: p.lat,
            lng: p.lng,
            approx: false,
            positionCorrected: p.positionCorrected,
            takenAt: p.takenAt,
          },
          event.place,
        ));
    return { ...p, rank: (atPlace ? 2 : 0) + (p.headingDeg !== null ? 1 : 0) };
  });
  return { event, name, card, inZone, photos: ranked, picked: [], notes: ownNotes };
}

/** Lowers the targets until the day's photos fit `cap`, from the event with the most. */
function fitToDay(targets: number[], cap: number): number[] {
  const out = [...targets];
  let total = out.reduce((a, b) => a + b, 0);
  while (total > cap) {
    let at = -1;
    for (let i = 0; i < out.length; i++) {
      if ((out[i] as number) > 1 && (at < 0 || (out[i] as number) >= (out[at] as number))) at = i;
    }
    if (at < 0) break;
    out[at] = (out[at] as number) - 1;
    total -= 1;
  }
  return out;
}

export function buildBlogDraft(input: DraftInput): BlogDraft {
  const { trip, labels } = input;
  const maxEvent = input.options?.maxPhotosPerEvent ?? 6;
  const maxDay = input.options?.maxPhotosPerDay ?? 12;
  const gridSize = Math.max(1, input.options?.gridSize ?? 3);

  const maxDays = BLOG_LIMITS.maxDays;
  const events = input.events
    .map((e) =>
      e.day > maxDays || e.day < 1 ? { ...e, day: Math.min(maxDays, Math.max(1, e.day)) } : e,
    )
    .sort((a, b) => a.orderIndex - b.orderIndex || a.startAt - b.startAt || sortById(a, b));
  const lastTripDay =
    trip.startAt === null
      ? 1
      : tripDayNumber(
          trip.startAt,
          Math.max(trip.startAt, trip.endAt ?? trip.startAt),
          trip.offsetMin,
        );
  const dayCount = Math.min(maxDays, Math.max(1, lastTripDay, ...events.map((e) => e.day)));
  const dayOf = (at: number) =>
    trip.startAt === null ? 1 : Math.min(dayCount, tripDayNumber(trip.startAt, at, trip.offsetMin));

  // Plan every event, then choose the photos day by day.
  const plans = events.map((e) => planEvent(e, input.photos, input.notes, input));
  const coverCandidates: (DraftPhoto & SelectablePhoto)[] = [];
  const eventDays = [...new Set(plans.map((p) => p.event.day))];
  // The document cites at most `maxCitedPhotos` photos: when the trip has more, every day gets
  // a smaller share (an event keeps one), and whatever is still over is cut from the end.
  const choose = (dayCap: number) => {
    coverCandidates.length = 0;
    for (const day of eventDays) {
      const ofDay = plans.filter((p) => p.event.day === day);
      const targets = fitToDay(
        ofDay.map((p) => photosForEvent(p.photos.length, maxEvent)),
        dayCap,
      );
      ofDay.forEach((p, i) => {
        p.picked = selectPhotos(p.photos, targets[i] as number);
        coverCandidates.push(...p.picked);
      });
    }
  };
  choose(maxDay);
  if (coverCandidates.length > BLOG_LIMITS.maxCitedPhotos) {
    choose(
      Math.max(1, Math.min(maxDay, Math.floor(BLOG_LIMITS.maxCitedPhotos / eventDays.length))),
    );
  }
  let room = BLOG_LIMITS.maxCitedPhotos;
  for (const p of plans) {
    p.picked = p.picked.slice(0, room);
    room -= p.picked.length;
  }
  coverCandidates.length = 0;
  for (const p of plans) coverCandidates.push(...p.picked);

  // Notes without an event belong to the day they were made on.
  const eventIds = new Set(events.map((e) => e.id));
  const looseNotes = input.notes
    .filter(hasText)
    .filter((n) => n.eventId === null || !eventIds.has(n.eventId));

  const days: DaySectionNode[] = [];
  const allPublicStops: PoiCardNode[] = [];
  for (let day = 1; day <= dayCount; day++) {
    const ofDay = plans.filter((p) => p.event.day === day);
    const blocks: BlogBlock[] = [];
    const seen = new Map<string, number>();
    const occurrence = (key: string) => {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return withOccurrence(key, n);
    };

    const eventBlocks: BlogBlock[] = [];
    const stops: PoiCardNode[] = [];
    const publicStops: PoiCardNode[] = [];
    const places: string[] = [];
    let dayPhotos = 0;
    let dayNotes = 0;
    for (const p of ofDay) {
      if (p.card) {
        const card = poiCard(
          { ...p.card.attrs },
          { genKey: occurrence(p.card.attrs.genKey as string) },
        );
        eventBlocks.push(card);
        stops.push(card);
        // A card inside a zone stays in the draft, but its name is worded nowhere else.
        if (!p.inZone) {
          if (places[places.length - 1] !== card.attrs.name) places.push(card.attrs.name);
          publicStops.push(card);
        }
      }
      for (const n of p.notes
        .filter(hasText)
        .sort((a, b) => a.createdAt - b.createdAt || sortById(a, b))) {
        eventBlocks.push(
          quoteOf(n, day, p.inZone ? null : p.name, trip.offsetMin, occurrence, input.zones ?? []),
        );
        dayNotes += 1;
      }
      let offset = 0;
      for (const size of groupSizes(p.picked.length, gridSize)) {
        const ids = p.picked.slice(offset, offset + size).map((x) => x.id);
        offset += size;
        eventBlocks.push(
          ids.length === 1
            ? photo(ids[0] as string, '', {
                genKey: occurrence(genKeys.photo(day, ids[0] as string)),
              })
            : photoGrid(ids, { genKey: occurrence(genKeys.photoGrid(day, ids[0] as string)) }),
        );
      }
      dayPhotos += p.picked.length;
    }
    const loose = looseNotes
      .filter((n) => dayOf(n.createdAt) === day)
      .sort((a, b) => a.createdAt - b.createdAt || sortById(a, b));
    for (const n of loose) {
      eventBlocks.push(quoteOf(n, day, null, trip.offsetMin, occurrence, input.zones ?? []));
      dayNotes += 1;
    }

    const summary =
      places.length > 0 || dayPhotos > 0 || dayNotes > 0
        ? labels.daySummary({ day, places, photoCount: dayPhotos, noteCount: dayNotes })
        : '';
    if (summary.trim() !== '') {
      blocks.push(
        paragraph(clipText(summary, BLOG_LIMITS.maxTextLength), { genKey: genKeys.summary(day) }),
      );
    }
    if (stops.length >= 2) blocks.push(routeMap(day, { genKey: genKeys.route(day) }));
    blocks.push(...eventBlocks);
    blocks.length = Math.min(blocks.length, BLOG_LIMITS.maxBlocksPerDay);

    allPublicStops.push(...publicStops);
    days.push(
      daySection(
        day,
        clipText(
          labels.dayTitle({
            day,
            from: places[0] ?? null,
            to: places.length > 1 ? (places[places.length - 1] as string) : null,
          }),
          BLOG_LIMITS.maxDayTitle,
        ),
        blocks,
        { genKey: genKeys.day(day) },
      ),
    );
  }

  const cover =
    [...coverCandidates].sort(
      (a, b) =>
        b.rank - a.rank ||
        (a.takenAt ?? Number.POSITIVE_INFINITY) - (b.takenAt ?? Number.POSITIVE_INFINITY) ||
        sortById(a, b),
    )[0] ?? null;

  // The trip's origin and destination are worded for the public: stops inside a zone are not.
  const first = allPublicStops[0];
  const last = allPublicStops[allPublicStops.length - 1];
  const doc = fitDocToLimits(blogDoc(days));
  return {
    doc,
    title: clipText(trip.name, SYNC_BLOG_TITLE_MAX),
    coverPhotoId: cover?.id ?? null,
    tripSummary: {
      startAt: trip.startAt,
      endAt: trip.endAt,
      offsetMin: trip.offsetMin,
      distanceM: trip.distanceM,
      originName: first ? clipText(first.attrs.name, SYNC_BLOG_PLACE_NAME_MAX) : null,
      destinationName:
        last && last !== first ? clipText(last.attrs.name, SYNC_BLOG_PLACE_NAME_MAX) : null,
    },
    stats: docStats(doc),
  };
}

function quoteOf(
  n: DraftNote & { text: string },
  day: number,
  place: string | null,
  offsetMin: number,
  occurrence: (key: string) => string,
  zones: readonly PrivacyZone[],
): BlogBlock {
  const noteInZone =
    n.lat !== null && n.lng !== null && isInAnyPrivacyZone({ lat: n.lat, lng: n.lng }, zones);
  return noteQuote(
    {
      noteId: n.id,
      text: clipText(n.text.trim(), BLOG_LIMITS.maxQuoteText),
      kind: n.kind === 'voice' ? 'voice' : 'text',
      time: n.createdAt,
      offsetMin,
      place: place && place !== '' && !noteInZone ? clipText(place, BLOG_LIMITS.maxName) : null,
      lat: n.lat !== null && n.lng !== null ? n.lat : null,
      lng: n.lat !== null && n.lng !== null ? n.lng : null,
    },
    { genKey: occurrence(genKeys.note(day, n.id)) },
  );
}

/** Days, places (poi cards) and distinct photos of a document: the numbers of the draft banner. */
export function docStats(doc: BlogDoc): DocStats {
  const photos = new Set<string>();
  let stops = 0;
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type === 'poiCard') stops += 1;
      else if (block.type === 'photo') photos.add(block.attrs.photoId);
      else if (block.type === 'photoGrid') for (const id of block.attrs.photoIds) photos.add(id);
    }
  }
  return { days: doc.content.length, stops, photos: photos.size };
}

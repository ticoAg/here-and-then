import type { Bbox } from '@hereandthen/db';
import type { Href } from 'expo-router';

/**
 * Routes of the app and their parameters, in one place so features link to each other without
 * knowing file names. Screens that do not exist yet are reserved here: the file under `app/`
 * exists as a placeholder and the owning feature replaces its body.
 *
 * | Route                    | File                      | Owner (issue)        | Params                              |
 * |--------------------------|---------------------------|----------------------|-------------------------------------|
 * | `/` (map tab)            | app/(tabs)/index.tsx      | map (#11)            | none                                |
 * | `/gallery`               | app/(tabs)/gallery.tsx    | gallery (#13, #14)   | `sourceId?`, `status?` (see below)  |
 * | `/me`                    | app/(tabs)/me/index.tsx   | sources (#17)        | none                                |
 * | `/photo/[id]`            | app/photo/[id].tsx        | detail (#15)         | `id`: photo_records.id              |
 * | `/fix`                   | app/fix.tsx               | fix (#16)            | `ids`: comma-separated photo ids    |
 * | `/heading`               | app/heading.tsx           | heading (#12)        | `bbox?`: `south,west,north,east`    |
 * | `/sources/select`        | app/sources/select.tsx    | sources (#9)         | `mode?`: `add`                      |
 * | `/sources/scan`          | app/sources/scan.tsx      | sources (#10)        | none                                |
 * | `/trips` (trips tab)     | app/(tabs)/trips.tsx      | trips (#18)          | none                                |
 * | `/trips/new`             | app/trips/new.tsx         | trips (#18)          | `mode?`: `backfill`, `start?`, `end?` |
 * | `/trips/[id]`            | app/trips/[id].tsx        | trips (#20)          | `id`, `day?`, `view?`               |
 * | `/note/new` (modal)      | app/note/new.tsx          | notes (#21)          | `tripId?`, `poiId?`, `from?`        |
 * | `/note/[id]`             | app/note/[id].tsx         | notes (#21)          | `id`: notes.id                      |
 * | `/poi/pick` (modal)      | app/poi/pick.tsx          | poi (#22)            | `lat?`, `lng?`, `purpose`, `requestId`, `poiId?` |
 * | `/me/s4`, `/me/s5`, `/me/s7` | app/(tabs)/me/s*.tsx  | notes, track, poi    | none (benchmark screens, linked from 我的) |
 * | `/track/battery-guide`   | app/track/battery-guide.tsx | track (#19)        | none (battery optimization guide)   |
 *
 * The gallery's filter params come from the "view deleted" link on a source card in 我的:
 * - `sourceId`: `sources.id`. Only photos of this source.
 * - `status`: one of `available`, `cloudOnly`, `missing`, `noAccess` (`SourceStatus`). Only photos whose
 *   original is in this state. `missing` is "source file deleted".
 * Both map onto `PhotoFilter` of `@hereandthen/db` (`dataSourceId`, `statuses`). Use `parseGalleryParams`.
 *
 * M2 params (all strings in the URL; use the `parse*` helpers):
 * - `/trips/new`: no params starts a trip that begins now (travel mode). `mode=backfill` makes a
 *   trip for a past journey; `start` and `end` (UTC ms) prefill its time range, for example from a
 *   "从相册识别" suggestion.
 * - `/trips/[id]`: `day` is the 1-based day of the trip to show (`events.day`; absent = all days);
 *   `view` is `events` (default) or `timeline`.
 * - `/note/new`: `tripId` forces the trip (default: the active trip, see `useActiveTrip`), `poiId`
 *   presets the place, `from` says where the screen was opened from (`NoteFrom`).
 * - `/poi/pick`: `lat` and `lng` are the point to list places around (default: the device
 *   position), `purpose` is `PoiPurpose`, `poiId` the place currently set. The picker returns its
 *   choice through `src/navigation/picker-result.ts` under `requestId`.
 */

const STATUSES = ['available', 'cloudOnly', 'missing', 'noAccess'] as const;
export type GalleryStatus = (typeof STATUSES)[number];

export type GalleryParams = { sourceId?: string; status?: GalleryStatus };

type RawParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Reads the gallery's search params (from `useLocalSearchParams`), ignoring invalid values. */
export function parseGalleryParams(raw: RawParams): GalleryParams {
  const sourceId = first(raw.sourceId) || undefined;
  const status = first(raw.status);
  return {
    sourceId,
    status: STATUSES.find((s) => s === status),
  };
}

/** The `ids` param of `/fix` as a list. */
export function parseFixIds(raw: RawParams): string[] {
  return (first(raw.ids) ?? '').split(',').filter(Boolean);
}

export type { Bbox };

/** The `bbox` param of `/heading`; null if absent or malformed. */
export function parseHeadingBbox(raw: RawParams): Bbox | null {
  const parts = (first(raw.bbox) ?? '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [south, west, north, east] = parts as [number, number, number, number];
  return { south, west, north, east };
}

export type TripViewMode = 'events' | 'timeline';

export type TripParams = { id: string; day?: number; view?: TripViewMode };

/** Reads the params of `/trips/[id]`. `day` must be a positive integer; `view` defaults to `events`. */
export function parseTripParams(raw: RawParams): Required<Pick<TripParams, 'id' | 'view'>> & {
  day: number | null;
} {
  const day = Number(first(raw.day));
  return {
    id: first(raw.id) ?? '',
    day: Number.isInteger(day) && day > 0 ? day : null,
    view: first(raw.view) === 'timeline' ? 'timeline' : 'events',
  };
}

export type NewTripParams = {
  /** `backfill`: a trip for a journey that is over. Otherwise the trip starts now. */
  mode?: 'backfill';
  /** UTC milliseconds. */
  start?: number;
  end?: number;
};

export function parseNewTripParams(raw: RawParams): {
  backfill: boolean;
  start: number | null;
  end: number | null;
} {
  const num = (v: string | string[] | undefined) => {
    const n = Number(first(v));
    return first(v) && Number.isFinite(n) ? n : null;
  };
  return {
    backfill: first(raw.mode) === 'backfill',
    start: num(raw.start),
    end: num(raw.end),
  };
}

/** Where `/note/new` was opened from. */
export type NoteFrom = 'tab' | 'trip' | 'event' | 'poi' | 'map';
const NOTE_FROMS: readonly NoteFrom[] = ['tab', 'trip', 'event', 'poi', 'map'];

export type NewNoteParams = { tripId?: string; poiId?: string; from?: NoteFrom };

export function parseNewNoteParams(raw: RawParams): {
  tripId: string | null;
  poiId: string | null;
  from: NoteFrom;
} {
  return {
    tripId: first(raw.tripId) || null,
    poiId: first(raw.poiId) || null,
    from: NOTE_FROMS.find((f) => f === first(raw.from)) ?? 'tab',
  };
}

/** What the place picked in `/poi/pick` is for; the picker may word its title by it. */
export type PoiPurpose = 'note' | 'checkIn' | 'event' | 'photo';
const POI_PURPOSES: readonly PoiPurpose[] = ['note', 'checkIn', 'event', 'photo'];

export type PoiPickParams = {
  lat?: number;
  lng?: number;
  purpose: PoiPurpose;
  /** Key of the result in `picker-result.ts`; make one with `newRequestId()`. */
  requestId: string;
  /** The place currently set, if any (`pois.id`). */
  poiId?: string;
};

export function parsePoiPickParams(raw: RawParams): {
  at: { lat: number; lng: number } | null;
  purpose: PoiPurpose;
  requestId: string;
  poiId: string | null;
} {
  const lat = Number(first(raw.lat));
  const lng = Number(first(raw.lng));
  return {
    at:
      first(raw.lat) && first(raw.lng) && Number.isFinite(lat) && Number.isFinite(lng)
        ? { lat, lng }
        : null,
    purpose: POI_PURPOSES.find((p) => p === first(raw.purpose)) ?? 'note',
    requestId: first(raw.requestId) ?? '',
    poiId: first(raw.poiId) || null,
  };
}

const optional = (params: Record<string, string | number | undefined>) =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));

export const routes = {
  map: '/' as Href,
  gallery: (params: GalleryParams = {}): Href => ({
    pathname: '/gallery',
    params: {
      ...(params.sourceId && { sourceId: params.sourceId }),
      ...(params.status && { status: params.status }),
    },
  }),
  me: '/me' as Href,
  photo: (id: string): Href => ({ pathname: '/photo/[id]', params: { id } }),
  fix: (ids: string[]): Href => ({ pathname: '/fix', params: { ids: ids.join(',') } }),
  heading: (bbox?: Bbox): Href => ({
    pathname: '/heading',
    params: bbox ? { bbox: `${bbox.south},${bbox.west},${bbox.north},${bbox.east}` } : {},
  }),
  selectSources: (mode?: 'add'): Href => ({
    pathname: '/sources/select',
    params: mode ? { mode } : {},
  }),
  scanProgress: '/sources/scan' as Href,
  trips: '/trips' as Href,
  newTrip: (params: NewTripParams = {}): Href => ({
    pathname: '/trips/new',
    params: optional({ mode: params.mode, start: params.start, end: params.end }),
  }),
  trip: (params: TripParams | string): Href => {
    const p = typeof params === 'string' ? { id: params } : params;
    return {
      pathname: '/trips/[id]',
      params: { id: p.id, ...optional({ day: p.day, view: p.view }) },
    };
  },
  newNote: (params: NewNoteParams = {}): Href => ({
    pathname: '/note/new',
    params: optional({ tripId: params.tripId, poiId: params.poiId, from: params.from }),
  }),
  note: (id: string): Href => ({ pathname: '/note/[id]', params: { id } }),
  pickPoi: (params: PoiPickParams): Href => ({
    pathname: '/poi/pick',
    params: optional({
      lat: params.lat,
      lng: params.lng,
      purpose: params.purpose,
      requestId: params.requestId,
      poiId: params.poiId,
    }),
  }),
  /** How to keep the app alive in the background, per phone brand. Link it from the "record the route" flow. */
  batteryGuide: '/track/battery-guide' as Href,
  benchmarkS4: '/me/s4' as Href,
  benchmarkS5: '/me/s5' as Href,
  benchmarkS7: '/me/s7' as Href,
} as const;

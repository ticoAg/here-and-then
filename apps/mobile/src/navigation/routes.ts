import {
  decodeQrParams,
  parsePlaceRef,
  type PlaceProvider,
  type QrDecodeResult,
} from '@hereandthen/core';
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
 * | `/account/sign-in` (modal) | app/account/sign-in.tsx | account (#23)        | `reason?`: `SignInReason`           |
 * | `/account`               | app/account/index.tsx     | account (#23)        | none (details, sign out)            |
 * | `/permissions`           | app/permissions/index.tsx | permissions (#25)    | none (12 照片权限)                  |
 * | `/permissions/batch`     | app/permissions/batch.tsx | permissions (#25)    | `requestId?`: preselected photos (selection-handoff) |
 * | `/publish` (modal)       | app/publish.tsx           | publish (#26)        | `requestId`: the photos (selection-handoff) |
 * | `/privacy-zones/[id]`    | app/privacy-zones/[id].tsx | publish (#26)       | `id`: privacy_zones.id, or `new`    |
 * | `/blog/[id]`             | app/blog/[id]/index.tsx   | blog (#28)           | `id`: blogs.id, or `new` with `tripId` |
 * | `/blog/[id]/publish` (modal) | app/blog/[id]/publish.tsx | blog (#28)       | `id`: blogs.id (26 发布确认)        |
 * | `/me/s3`                 | app/(tabs)/me/s3.tsx      | blog (#28)           | none (S3 editor test tool)          |
 * | `/place/[provider]/[providerId]` | app/place/[provider]/[providerId].tsx | place (#29) | `provider`, `providerId`, `lat?`, `lng?`, `name?` |
 * | `/public/blog/[id]`      | app/public/blog/[id].tsx  | public blog (#30)    | `id`: the public blog id (22)       |
 * | `/public/photo/[id]`     | app/public/photo/[id]/index.tsx | public photo (#32) | `id`: the public photo id (23)  |
 * | `/public/photo/[id]/same-spot` | app/public/photo/[id]/same-spot.tsx | public photo (#32) | `id`: the base photo (25) |
 * | `/public/user/[id]`      | app/public/user/[id].tsx  | public photo (#32)   | `id`: the photographer's user id (24) |
 * | `/share/new`             | app/share/new.tsx         | share (#33)          | `scope?`, `bbox?`, `from?`, `to?`, `requestId?` (10 创建共享) |
 * | `/share/session`         | app/share/session.tsx     | share (#33)          | none (the live sender session, held in a store) |
 * | `/share/join`            | app/share/join.tsx        | share (#33)          | `tab?`, or the QR link's own params `v s k m h p i w` |
 * | `/share/receive`         | app/share/receive.tsx     | share (#33)          | `sessionId?` (receiver progress)    |
 * | `/share/received`        | app/share/received/index.tsx | share (#33)       | none (收到的共享, one row per share) |
 * | `/share/received/[id]`   | app/share/received/[id].tsx | share (#33)        | `id`: the share's session id        |
 * | `/share/received/photo/[id]` | app/share/received/photo/[id].tsx | share (#33) | `id`: received_photos.id            |
 * | `/me/s6`                 | app/(tabs)/me/s6.tsx      | share (#7)           | none (P2P hotspot transfer test tool) |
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
 *
 * M3 params (Cloud, docs/tech-stack.md 7.3). The public map (11) is a layer on the map tab and has
 * no route of its own.
 * - `/account/sign-in`: `reason` says what the user was about to do (`SignInReason`), so the
 *   screen can explain why an account is needed. Open it through `requestSignIn(reason)` of
 *   `features/account/account-store`, not directly.
 * - `/permissions/batch`, `/publish`: a list of photo ids is never put in the URL (it can be
 *   thousands). `putSelection(ids)` of `selection-handoff.ts` returns a `requestId`; the receiver
 *   reads it with `takeSelection(requestId)`. `/permissions/batch` without `requestId` starts
 *   with nothing selected.
 * - `/privacy-zones/[id]`: `id` is a zone id, or the word `new` to add one.
 *
 * M4 params (blogs and public content, docs/tech-stack.md 7.4):
 * - `/blog/[id]`: `id` is a blog id, or the word `new` with `tripId` to make a blog for a trip
 *   (`routes.blog(id)`, `routes.newBlog(tripId)`; read with `parseBlogParams`). `/blog/[id]/publish`
 *   is the blog's own publish confirmation (26), a modal.
 * - `/place/[provider]/[providerId]`: `provider` is `osm` or `custom`; `providerId` is the OSM id
 *   (`node/123`, one URL segment: expo-router percent-encodes the slash) or the custom id.
 *   `lat`, `lng`, `name` are optional hints for a first render before the server answers
 *   (`parsePlaceParams`). Only `osm` places have a page; `routes.place(...)` takes a place that
 *   `parsePlaceRef` of @hereandthen/core accepts.
 * - `/public/*`: the id is the public id the API returns (`PublicBlogDto.blog.id`, `PublicPhotoDto.id`,
 *   `PublicPhotographer.id`).
 * - Planned places: "复制路线" on a public blog and "加入旅程计划" on a place page both end in
 *   开始旅程 (`/trips/new`). The places are not put in the URL: `putPlannedPlaces(places)` of
 *   `planned-places-handoff.ts` returns a `requestId`, passed as `plannedRequestId`
 *   (`routes.newTrip({ plannedRequestId })`); the form reads it with `peekPlannedPlaces`.
 *
 * M5 params (P2P sharing, docs/tech-stack.md 7.5). Photo lists never go into the URL:
 * - `/share/new` is screen 10 in its create state. `scope` is `area` (default), `time` or
 *   `manual`; `bbox` (`south,west,north,east`) presets the map area, `from` / `to` (UTC ms) the
 *   time range, and `requestId` is a `putSelection(ids)` key holding the photos a manual share
 *   starts with. Entries: the map's "共享这片区域" and its box tool (`area` + `bbox`), a photo's
 *   "加入共享" and the gallery selection (`manual` + `requestId`), the timeline (`time`). Read
 *   with `parseShareNewParams`, open with `routes.shareNew(...)`.
 * - `/share/session` is the live sender session (QR, code, waiting, progress, 结束会话). The
 *   session is held by the share feature's store, not by the URL; leaving the screen ends it.
 * - `/share/join` scans a QR or takes the 8-digit code; `tab` is `scan` (default) or `code`. The
 *   phone's camera app opens a QR link (`hereandthen://share/join?v=1&s=...`) on the same
 *   route, so the QR's own params arrive here too: `parseShareJoinParams` returns them decoded.
 * - `/share/receive` is the receiver's progress; `sessionId` is the joined session, if known.
 * - `/share/received` lists the shares kept in the app (收到的共享); `/share/received/[id]`
 *   shows one share (`id` is the P2P session id) and `/share/received/photo/[id]` one photo
 *   (`id` is `received_photos.id`). Received photos are not in `photo_records`: they have no
 *   `/photo/[id]` page.
 * - `/me/s6` is the S6 tool (two phones, 100 photos, hotspot transfer).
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
  /** Places to plan, from `putPlannedPlaces` (M4: copied route, place page). */
  plannedRequestId?: string;
};

export function parseNewTripParams(raw: RawParams): {
  backfill: boolean;
  start: number | null;
  end: number | null;
  plannedRequestId: string | null;
} {
  const num = (v: string | string[] | undefined) => {
    const n = Number(first(v));
    return first(v) && Number.isFinite(n) ? n : null;
  };
  return {
    backfill: first(raw.mode) === 'backfill',
    start: num(raw.start),
    end: num(raw.end),
    plannedRequestId: first(raw.plannedRequestId) || null,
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

/** What the user was doing when an account was asked for; the sign-in screen words its lead by it. */
export const SIGN_IN_REASONS = [
  'cloudStorage',
  'autoSync',
  'publish',
  'privacyZones',
  'account',
] as const;
export type SignInReason = (typeof SIGN_IN_REASONS)[number];

export type SignInParams = { reason?: SignInReason };

export function parseSignInParams(raw: RawParams): { reason: SignInReason } {
  return { reason: SIGN_IN_REASONS.find((r) => r === first(raw.reason)) ?? 'account' };
}

export type SelectionParams = { requestId?: string };

/** The params of `/permissions/batch`: `requestId` is empty when nothing was preselected. */
export function parseBatchParams(raw: RawParams): { requestId: string } {
  return { requestId: first(raw.requestId) ?? '' };
}

/** The params of `/publish`. */
export function parsePublishParams(raw: RawParams): { requestId: string } {
  return { requestId: first(raw.requestId) ?? '' };
}

/** `new` in place of an id means "add a zone". */
export const NEW_PRIVACY_ZONE = 'new';

/** The params of `/privacy-zones/[id]`: `zoneId` is null for a new zone. */
export function parsePrivacyZoneParams(raw: RawParams): { zoneId: string | null } {
  const id = first(raw.id);
  return { zoneId: !id || id === NEW_PRIVACY_ZONE ? null : id };
}

/** `new` in place of an id means "make a blog". */
export const NEW_BLOG = 'new';

/** The params of `/blog/[id]`: `blogId` is null for a new blog, which then needs `tripId`. */
export function parseBlogParams(raw: RawParams): { blogId: string | null; tripId: string | null } {
  const id = first(raw.id);
  return { blogId: !id || id === NEW_BLOG ? null : id, tripId: first(raw.tripId) || null };
}

/** The params of `/blog/[id]/publish`. */
export function parseBlogPublishParams(raw: RawParams): { blogId: string } {
  return { blogId: first(raw.id) ?? '' };
}

export type PlaceParams = {
  provider: PlaceProvider;
  providerId: string;
  /** A first guess of where the place is and what it is called, for the first render. */
  lat?: number;
  lng?: number;
  name?: string;
};

/**
 * The params of `/place/[provider]/[providerId]`: `place` is null when the provider or the id is
 * not valid (`parsePlaceRef` of @hereandthen/core), `hint` is null unless `lat` and `lng` are
 * both valid. A provider id that arrives still percent-encoded (`node%2F123`) is decoded first.
 */
export function parsePlaceParams(raw: RawParams): {
  place: { provider: PlaceProvider; providerId: string } | null;
  hint: { lat: number; lng: number; name: string | null } | null;
} {
  let providerId = first(raw.providerId);
  if (providerId?.includes('%')) {
    try {
      providerId = decodeURIComponent(providerId);
    } catch {
      // keep it as it is: it will not be a valid id
    }
  }
  const lat = Number(first(raw.lat));
  const lng = Number(first(raw.lng));
  const valid =
    first(raw.lat) &&
    first(raw.lng) &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180;
  return {
    place: parsePlaceRef(first(raw.provider), providerId),
    hint: valid ? { lat, lng, name: first(raw.name) || null } : null,
  };
}

/** The id of a public blog (22). */
export function parsePublicBlogParams(raw: RawParams): { id: string } {
  return { id: first(raw.id) ?? '' };
}

/** The id of a public photo (23) or the base photo of a same-spot comparison (25). */
export function parsePublicPhotoParams(raw: RawParams): { id: string } {
  return { id: first(raw.id) ?? '' };
}

/** The id of a photographer (24). */
export function parsePublicUserParams(raw: RawParams): { id: string } {
  return { id: first(raw.id) ?? '' };
}

/** What a P2P share is made from; `area`, `time` and `manual` match `P2pScope` of @hereandthen/core. */
export const SHARE_SCOPES = ['area', 'time', 'manual'] as const;
export type ShareScope = (typeof SHARE_SCOPES)[number];

export type ShareNewParams = {
  scope?: ShareScope;
  /** `area`: the box to share. */
  bbox?: Bbox;
  /** `time`: UTC milliseconds, both ends included. */
  from?: number;
  to?: number;
  /** `manual`: the key `putSelection` returned for the photo ids. */
  requestId?: string;
};

/**
 * The params of `/share/new`. `scope` falls back to what the other params imply (a `bbox` means
 * `area`, `from` / `to` mean `time`, a `requestId` means `manual`) and finally to `area`.
 */
export function parseShareNewParams(raw: RawParams): {
  scope: ShareScope;
  bbox: Bbox | null;
  from: number | null;
  to: number | null;
  requestId: string;
} {
  const bbox = parseHeadingBbox(raw);
  const num = (v: string | string[] | undefined) => {
    const n = Number(first(v));
    return first(v) && Number.isFinite(n) ? n : null;
  };
  const from = num(raw.from);
  const to = num(raw.to);
  const requestId = first(raw.requestId) ?? '';
  const named = SHARE_SCOPES.find((s) => s === first(raw.scope));
  const implied: ShareScope = bbox
    ? 'area'
    : from !== null || to !== null
      ? 'time'
      : requestId
        ? 'manual'
        : 'area';
  return { scope: named ?? implied, bbox, from, to, requestId };
}

export type ShareJoinTab = 'scan' | 'code';

/**
 * The params of `/share/join`: the tab to open, and, when the screen was opened by a QR link,
 * the decoded link (`link` is null otherwise; `link.ok` false says the link was damaged or too new).
 */
export function parseShareJoinParams(raw: RawParams): {
  tab: ShareJoinTab;
  link: QrDecodeResult | null;
} {
  const link = ['v', 's', 'k', 'm', 'h', 'p', 'i', 'w'].some((k) => first(raw[k]) !== undefined)
    ? decodeQrParams(
        Object.fromEntries(['v', 's', 'k', 'm', 'h', 'p', 'i', 'w'].map((k) => [k, first(raw[k])])),
      )
    : null;
  return { tab: first(raw.tab) === 'code' ? 'code' : 'scan', link };
}

/** The params of `/share/receive`. */
export function parseShareReceiveParams(raw: RawParams): { sessionId: string } {
  return { sessionId: first(raw.sessionId) ?? '' };
}

/** The share (session id) of `/share/received/[id]`. */
export function parseReceivedShareParams(raw: RawParams): { sessionId: string } {
  return { sessionId: first(raw.id) ?? '' };
}

/** The `received_photos.id` of `/share/received/photo/[id]`. */
export function parseReceivedPhotoParams(raw: RawParams): { id: string } {
  return { id: first(raw.id) ?? '' };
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
    params: optional({
      mode: params.mode,
      start: params.start,
      end: params.end,
      plannedRequestId: params.plannedRequestId,
    }),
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
  signIn: (params: SignInParams = {}): Href => ({
    pathname: '/account/sign-in',
    params: optional({ reason: params.reason }),
  }),
  account: '/account' as Href,
  permissions: '/permissions' as Href,
  permissionsBatch: (params: SelectionParams = {}): Href => ({
    pathname: '/permissions/batch',
    params: optional({ requestId: params.requestId }),
  }),
  publish: (params: Required<SelectionParams>): Href => ({
    pathname: '/publish',
    params: { requestId: params.requestId },
  }),
  /** A zone to edit, or `undefined` to add one. */
  privacyZone: (id?: string): Href => ({
    pathname: '/privacy-zones/[id]',
    params: { id: id ?? NEW_PRIVACY_ZONE },
  }),
  /** The editor of a blog. */
  blog: (id: string): Href => ({ pathname: '/blog/[id]', params: { id } }),
  /** A new blog for a trip. */
  newBlog: (tripId: string): Href => ({
    pathname: '/blog/[id]',
    params: { id: NEW_BLOG, tripId },
  }),
  /** 26 发布确认 of a blog (a modal). */
  blogPublish: (id: string): Href => ({ pathname: '/blog/[id]/publish', params: { id } }),
  /** 21 地点. */
  place: (params: PlaceParams): Href => ({
    pathname: '/place/[provider]/[providerId]',
    params: {
      provider: params.provider,
      providerId: params.providerId,
      ...optional({ lat: params.lat, lng: params.lng, name: params.name }),
    },
  }),
  /** 22 他人的游记. */
  publicBlog: (id: string): Href => ({ pathname: '/public/blog/[id]', params: { id } }),
  /** 23 公开照片详情. */
  publicPhoto: (id: string): Href => ({ pathname: '/public/photo/[id]', params: { id } }),
  /** 24 拍摄者主页. */
  publicUser: (id: string): Href => ({ pathname: '/public/user/[id]', params: { id } }),
  /** 25 同机位对比. */
  sameSpot: (photoId: string): Href => ({
    pathname: '/public/photo/[id]/same-spot',
    params: { id: photoId },
  }),
  /** 10 创建共享. Pass the scope with its data; a manual share carries its photos in `requestId`. */
  shareNew: (params: ShareNewParams = {}): Href => ({
    pathname: '/share/new',
    params: optional({
      scope: params.scope,
      bbox: params.bbox
        ? `${params.bbox.south},${params.bbox.west},${params.bbox.north},${params.bbox.east}`
        : undefined,
      from: params.from,
      to: params.to,
      requestId: params.requestId,
    }),
  }),
  /** The live sender session (QR, code, progress). */
  shareSession: '/share/session' as Href,
  /** Scan a QR or enter the code. */
  shareJoin: (tab?: ShareJoinTab): Href => ({
    pathname: '/share/join',
    params: optional({ tab }),
  }),
  /** The receiver's progress. */
  shareReceive: (sessionId?: string): Href => ({
    pathname: '/share/receive',
    params: optional({ sessionId }),
  }),
  /** 收到的共享. */
  sharesReceived: '/share/received' as Href,
  /** One received share, by its session id. */
  receivedShare: (sessionId: string): Href => ({
    pathname: '/share/received/[id]',
    params: { id: sessionId },
  }),
  /** One received photo, by `received_photos.id`. */
  receivedPhoto: (id: string): Href => ({
    pathname: '/share/received/photo/[id]',
    params: { id },
  }),
  benchmarkS3: '/me/s3' as Href,
  benchmarkS4: '/me/s4' as Href,
  benchmarkS5: '/me/s5' as Href,
  benchmarkS6: '/me/s6' as Href,
  benchmarkS7: '/me/s7' as Href,
} as const;

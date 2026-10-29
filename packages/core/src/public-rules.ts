import { localDateParts } from './calendar';
import type { LatLng } from './geo';
import { isInAnyPrivacyZone, type PrivacyZone } from './privacy';

// What a public photo shows to other people, and how the Worker derives it from a synced row.
// Everything here is pure: the same functions run in the app (preview on the publish screen)
// and in the Worker (the only place the rules are enforced, docs/tech-stack.md 7.3).

export const STORAGE_STATES = ['localOnly', 'cloudPrivate', 'cloudPublic'] as const;
export type StorageState = (typeof STORAGE_STATES)[number];

/**
 * The actual Cloud copy of a photo, as opposed to `storageState` (what the user wants):
 * `none` no copy; `pendingUpload` a copy is wanted and not yet there; `uploaded` the copy exists;
 * `pendingDelete` the copy must be removed; `failed` the last upload gave up (retry on request).
 */
export const REPLICA_STATES = [
  'none',
  'pendingUpload',
  'uploaded',
  'pendingDelete',
  'failed',
] as const;
export type ReplicaState = (typeof REPLICA_STATES)[number];

/** Size of the Cloud copy: the original file, or re-encoded with the long edge at 2048 px. */
export const REPLICA_QUALITIES = ['original', 'long2048'] as const;
export type ReplicaQuality = (typeof REPLICA_QUALITIES)[number];

export const PUBLIC_LOCATIONS = ['exact', 'approx500m'] as const;
export type PublicLocation = (typeof PUBLIC_LOCATIONS)[number];
export const PUBLIC_TIMES = ['minute', 'date'] as const;
export type PublicTime = (typeof PUBLIC_TIMES)[number];
/** Size the public sees; never larger than the replica (see `effectivePublicSize`). */
export const PUBLIC_SIZES = ['long2048', 'original'] as const;
export type PublicSize = (typeof PUBLIC_SIZES)[number];

/** The choices of the publish confirmation page (screen 14). */
export type PublicOptions = {
  location: PublicLocation;
  /** Show the shooting direction. */
  heading: boolean;
  time: PublicTime;
  /** Show make, model and focal length. */
  device: boolean;
  size: PublicSize;
};

export const DEFAULT_PUBLIC_OPTIONS: PublicOptions = {
  location: 'exact',
  heading: true,
  time: 'date',
  device: false,
  size: 'long2048',
};

/** The size the public actually gets: the choice, capped by what the replica holds. */
export function effectivePublicSize(
  size: PublicSize,
  replicaQuality: ReplicaQuality | null,
): PublicSize {
  return replicaQuality === 'long2048' ? 'long2048' : size;
}

/** The public choices as a photo row stores them: every column can be empty. */
export type StoredPublicOptions = {
  location: PublicLocation | null;
  heading: boolean | null;
  time: PublicTime | null;
  device: boolean | null;
  size: PublicSize | null;
};

/**
 * Applies the choices of a blog's publish page to a photo that is public already, only where they
 * narrow what the photo shows (per field the more private of the two: ~500 m over exact, date
 * over minute, hidden over shown, 2048 px over the original). Never widens: a photo the author
 * made more private elsewhere stays so. A photo that is not visible by its own choices (no
 * location or time choice, see `computePublicFields`) is returned as it is, because setting them
 * would make it visible.
 */
export function narrowPublicOptions(
  current: StoredPublicOptions,
  requested: PublicOptions,
): StoredPublicOptions {
  if (current.location === null || current.time === null) return current;
  return {
    location:
      current.location === 'approx500m' || requested.location === 'approx500m'
        ? 'approx500m'
        : 'exact',
    time: current.time === 'date' || requested.time === 'date' ? 'date' : 'minute',
    heading: current.heading === true && !requested.heading ? false : current.heading,
    device: current.device === true && !requested.device ? false : current.device,
    size: current.size === 'original' && requested.size === 'long2048' ? 'long2048' : current.size,
  };
}

/** Whether `narrowPublicOptions` would change anything. */
export function narrowsPublicOptions(
  current: StoredPublicOptions,
  requested: PublicOptions,
): boolean {
  const next = narrowPublicOptions(current, requested);
  return (
    next.location !== current.location ||
    next.time !== current.time ||
    next.heading !== current.heading ||
    next.device !== current.device ||
    next.size !== current.size
  );
}

// ---- location ---------------------------------------------------------------------------------

/**
 * Grid of the "约 500 m" location. Rows are bands of `APPROX_LAT_STEP_DEG` of latitude
 * (0.0045 deg, about 500 m; exactly 40 000 rows pole to pole). A row is cut into whole columns of
 * about 500 m at the row's middle latitude: `cols = max(1, floor(360 / (step / cos(lat))))`, each
 * column `360 / cols` degrees wide, counted from longitude -180. The whole number of columns keeps
 * the result stable against floating point differences between JS engines. The returned point is
 * the centre of the cell, so it is at most about 360 m from the real position and the same cell
 * always gives the same point: re-publishing, or two photos taken a few steps apart, do not
 * reveal anything finer than the cell.
 */
export const APPROX_LAT_STEP_DEG = 0.0045;

const roundDeg = (v: number) => Math.round(v * 1e6) / 1e6;

export function approximateLocation(point: LatLng): LatLng {
  const rows = Math.round(180 / APPROX_LAT_STEP_DEG);
  const lat = Math.min(90, Math.max(-90, point.lat));
  const row = Math.min(rows - 1, Math.floor((lat + 90) / APPROX_LAT_STEP_DEG));
  const centerLat = -90 + (row + 0.5) * APPROX_LAT_STEP_DEG;
  const rawStep = APPROX_LAT_STEP_DEG / Math.cos((centerLat * Math.PI) / 180);
  const cols = Math.max(1, Math.floor(360 / rawStep));
  const colWidth = 360 / cols;
  const lng = Math.min(180, Math.max(-180, point.lng));
  const col = Math.min(cols - 1, Math.floor((lng + 180) / colWidth));
  return { lat: roundDeg(centerLat), lng: roundDeg(-180 + (col + 0.5) * colWidth) };
}

// ---- time -------------------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, '0');

/** The largest instant a JS `Date` can hold, in ms either side of the epoch (±8.64e15). */
export const MAX_EPOCH_MS = 8.64e15;
/** The range in which a `YYYY-MM-DD` date has a four digit year: 0000-01-01 to 9999-12-31 (UTC). */
const MIN_DATE_MS = -62_167_219_200_000;
const MAX_DATE_MS = 253_402_300_799_999;

/**
 * What the public sees of the capture time. `date` is the photo's own local calendar day
 * (`YYYY-MM-DD`, from the original UTC offset; UTC when the offset is unknown). `takenAt` is
 * only present for `minute` precision, truncated to the minute (seconds and milliseconds are
 * not disclosed). A day outside the years 0000 to 9999 is clamped to them.
 */
export function publicTime(
  takenAt: number,
  offsetMin: number | null,
  precision: PublicTime,
): { takenAt?: number; date: string } {
  // Never an invalid date, whatever a client sent: the local day is clamped to years 0000 to 9999.
  const local = takenAt + (offsetMin ?? 0) * 60_000;
  const clamped = Number.isFinite(local) ? Math.min(MAX_DATE_MS, Math.max(MIN_DATE_MS, local)) : 0;
  const { year, month, day } = localDateParts(clamped, 0);
  const date = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  return precision === 'minute'
    ? { takenAt: Math.floor(takenAt / 60_000) * 60_000, date }
    : { date };
}

// ---- the derived public row -------------------------------------------------------------------

/** The columns of a synced photo row that `computePublicFields` reads. */
export type PublicSourceRow = {
  storageState: StorageState;
  replicaState: ReplicaState;
  lat: number | null;
  lng: number | null;
  correctedLat: number | null;
  correctedLng: number | null;
  headingDeg: number | null;
  correctedHeadingDeg: number | null;
  takenAt: number | null;
  takenOffsetMin: number | null;
  make: string | null;
  model: string | null;
  focalLengthMm: number | null;
  publicLocation: PublicLocation | null;
  publicHeading: boolean | null;
  publicTime: PublicTime | null;
  publicDevice: boolean | null;
};

export type PublicFields = {
  /** On the public map. False means every other field is empty (null / false). */
  visible: boolean;
  lat: number | null;
  lng: number | null;
  /** The position was snapped to the ~500 m grid. */
  approx: boolean;
  headingDeg: number | null;
  /** Truncated to the minute; only with `minute` precision. */
  takenAt: number | null;
  /** Only sent together with `takenAt`, so the app can show the photo's own local time. */
  takenOffsetMin: number | null;
  /** `YYYY-MM-DD`, the photo's local day; null when the photo has no capture time. */
  takenDate: string | null;
  make: string | null;
  model: string | null;
  focalLengthMm: number | null;
};

const HIDDEN: PublicFields = {
  visible: false,
  lat: null,
  lng: null,
  approx: false,
  headingDeg: null,
  takenAt: null,
  takenOffsetMin: null,
  takenDate: null,
  make: null,
  model: null,
  focalLengthMm: null,
};

/**
 * Applies the publish choices. A photo is visible only when all of these hold: it is
 * `cloudPublic`; its replica is `uploaded`; it went through the confirmation page (location and
 * time choices are set); it has a position; and the position is outside every privacy zone. The
 * zone check uses the exact effective position (the user's correction if complete, else the
 * original's), never the snapped one. Run it again whenever the row or the owner's zones change.
 */
export function computePublicFields(
  row: PublicSourceRow,
  zones: readonly PrivacyZone[],
): PublicFields {
  if (row.storageState !== 'cloudPublic' || row.replicaState !== 'uploaded') return HIDDEN;
  if (row.publicLocation == null || row.publicTime == null) return HIDDEN;
  const exact: LatLng | null =
    row.correctedLat != null && row.correctedLng != null
      ? { lat: row.correctedLat, lng: row.correctedLng }
      : row.lat != null && row.lng != null
        ? { lat: row.lat, lng: row.lng }
        : null;
  if (!exact || isInAnyPrivacyZone(exact, zones)) return HIDDEN;

  const approx = row.publicLocation === 'approx500m';
  const point = approx ? approximateLocation(exact) : exact;
  const heading = row.correctedHeadingDeg ?? row.headingDeg;
  const time =
    row.takenAt == null ? null : publicTime(row.takenAt, row.takenOffsetMin, row.publicTime);
  const showDevice = row.publicDevice === true;
  return {
    visible: true,
    lat: point.lat,
    lng: point.lng,
    approx,
    headingDeg:
      row.publicHeading === true && heading != null ? ((heading % 360) + 360) % 360 : null,
    takenAt: time?.takenAt ?? null,
    takenOffsetMin: time?.takenAt != null ? (row.takenOffsetMin ?? 0) : null,
    takenDate: time?.date ?? null,
    make: showDevice ? row.make : null,
    model: showDevice ? row.model : null,
    focalLengthMm: showDevice ? row.focalLengthMm : null,
  };
}

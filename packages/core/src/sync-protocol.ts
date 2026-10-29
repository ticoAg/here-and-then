import {
  MAX_EPOCH_MS,
  PUBLIC_LOCATIONS,
  PUBLIC_SIZES,
  PUBLIC_TIMES,
  REPLICA_QUALITIES,
  REPLICA_STATES,
  STORAGE_STATES,
  type PublicLocation,
  type PublicSize,
  type PublicTime,
  type ReplicaQuality,
  type ReplicaState,
  type StorageState,
} from './public-rules';

// The wire types of the Cloud sync, shared by the app and the Worker (docs/tech-stack.md 7.3).
// Only fields listed here may leave the device. In particular the source reference
// (`sourceKind`, `sourceId`, `dataSourceId`, `fingerprint`), trip / event / POI links, and the
// local replica bookkeeping (`replicaError`, `replicaAttempts`) are never sent.

export const SYNC_PUSH_MAX_ROWS = 200;
export const SYNC_PULL_DEFAULT_LIMIT = 200;
export const SYNC_PULL_MAX_LIMIT = 500;
/** The Worker rejects a row whose `updatedAt` is further ahead of its own clock than this. */
export const SYNC_MAX_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * The `publishedAt` a blog is stored with: never further ahead of the Worker's clock than the
 * allowed skew. Lists order blogs by it, so a publish time in the future would pin a blog to the
 * top of every list until then.
 */
export function clampPublishedAt(publishedAt: number | null, serverNowMs: number): number | null {
  return publishedAt === null ? null : Math.min(publishedAt, serverNowMs + SYNC_MAX_CLOCK_SKEW_MS);
}

export const PRIVACY_ZONE_KINDS = ['home', 'work', 'other'] as const;
export type PrivacyZoneKind = (typeof PRIVACY_ZONE_KINDS)[number];

/** A photo as it is synced. `id` is the local UUIDv7; the Worker scopes it by the signed-in user. */
export type SyncPhotoRow = {
  id: string;
  // Read from the original.
  lat: number | null;
  lng: number | null;
  headingDeg: number | null;
  takenAt: number | null;
  takenOffsetMin: number | null;
  make: string | null;
  model: string | null;
  focalLengthMm: number | null;
  width: number | null;
  height: number | null;
  orientation: number | null;
  // User corrections.
  correctedLat: number | null;
  correctedLng: number | null;
  correctedHeadingDeg: number | null;
  correctedPlaceName: string | null;
  headingReviewed: boolean;
  // Storage.
  storageState: StorageState;
  replicaState: ReplicaState;
  replicaQuality: ReplicaQuality | null;
  replicaBytes: number | null;
  // Public options of the last publish; null = never published.
  publicLocation: PublicLocation | null;
  publicHeading: boolean | null;
  publicTime: PublicTime | null;
  publicDevice: boolean | null;
  publicSize: PublicSize | null;
  publishedAt: number | null;
  // Sync.
  updatedAt: number;
  deletedAt: number | null;
};

export type SyncPrivacyZoneRow = {
  id: string;
  name: string;
  kind: PrivacyZoneKind;
  lat: number;
  lng: number;
  radiusM: number;
  updatedAt: number;
  deletedAt: number | null;
};

// ---- blogs (M4) ----------------------------------------------------------------------------------

/** Largest `JSON.stringify` of a blog document the Worker takes (and the app produces). */
export const SYNC_BLOG_DOC_MAX_BYTES = 512 * 1024;
/** Blog rows are large; a push carries at most this many. */
export const SYNC_PUSH_MAX_BLOGS = 5;
export const SYNC_BLOG_TITLE_MAX = 200;
export const SYNC_BLOG_PLACE_NAME_MAX = 200;
/** A blog document has at most this many days (`daySection` nodes). */
export const SYNC_BLOG_MAX_DAYS = 100;

/**
 * What the blog header shows about the trip it was made from. The trip itself is not synced and
 * its name is not part of this: the blog's `title` is what the public sees. `originName` and
 * `destinationName` are free text the author sees on the publish page (city level by default).
 */
export type BlogTripSummary = {
  /** UTC ms of the first / last day of the trip; null for a trip without a time range. */
  startAt: number | null;
  endAt: number | null;
  /** UTC offset in minutes east at the start of the trip, to turn the times into the trip's own days. */
  offsetMin: number | null;
  /** Length of the route in meters; null when unknown. */
  distanceM: number | null;
  originName: string | null;
  destinationName: string | null;
};

/**
 * The TipTap JSON of a blog (`@hereandthen/blog-schema`'s `BlogDoc`). The wire type is opaque on
 * purpose: this package cannot depend on blog-schema. The parser bounds the size; the Worker
 * runs `validateDoc` of blog-schema on it before storing.
 */
export type SyncBlogDoc = { type: 'doc'; content: unknown[] };

/**
 * A blog as it is synced (docs/tech-stack.md 7.4). Like a photo it has a storage state: a
 * `localOnly` blog is never pushed, `cloudPrivate` is stored for the owner, `cloudPublic` is
 * served to everyone in the version `toPublicDoc` builds at serve time. The public options are
 * the choices of the publish page (26); null = never published. The trip id and event ids are
 * never sent. The document does cite note ids (`noteQuote`); the public version drops them.
 */
export type SyncBlogRow = {
  id: string;
  title: string;
  coverPhotoId: string | null;
  tripSummary: BlogTripSummary;
  doc: SyncBlogDoc;
  /** When the draft was last generated from the trip; null for a blog written from scratch. */
  generatedAt: number | null;
  storageState: StorageState;
  publicLocation: PublicLocation | null;
  publicHeading: boolean | null;
  publicTime: PublicTime | null;
  publicDevice: boolean | null;
  publicSize: PublicSize | null;
  publishedAt: number | null;
  updatedAt: number;
  deletedAt: number | null;
};

/**
 * Rows changed on this device since its last push. Privacy zones are handled before photos, and
 * photos before blogs (a blog's public version depends on its photos). `blogs` (M4) is optional
 * so that older clients and the M3 code keep working; at most `SYNC_PUSH_MAX_BLOGS` per request.
 */
export type SyncPushRequest = {
  photos: SyncPhotoRow[];
  privacyZones: SyncPrivacyZoneRow[];
  blogs?: SyncBlogRow[];
};

/**
 * `rejected` rows lost against a newer server row (`reason: 'stale'`) or were invalid. For `stale`
 * the server's row is returned, and the client applies it like a pulled row.
 */
export type SyncRejection<Row> = {
  id: string;
  reason: 'stale' | 'invalid' | 'clockSkew';
  server?: Row;
};

export type SyncPushResponse = {
  accepted: { photos: string[]; privacyZones: string[]; blogs?: string[] };
  rejected: {
    photos: SyncRejection<SyncPhotoRow>[];
    privacyZones: SyncRejection<SyncPrivacyZoneRow>[];
    blogs?: SyncRejection<SyncBlogRow>[];
  };
};

/** `cursor` is the opaque value of the last pull's response; null for the first pull. */
export type SyncPullRequest = {
  cursor: string | null;
  limit?: number;
};

export type SyncPullResponse = {
  photos: SyncPhotoRow[];
  privacyZones: SyncPrivacyZoneRow[];
  /** M4. Absent from responses of a Worker that does not sync blogs yet. */
  blogs?: SyncBlogRow[];
  /** Pass it back as `cursor`. It only moves forward, also when nothing came back. */
  cursor: string;
  /** More rows are waiting: pull again right away. */
  hasMore: boolean;
};

// ---- last write wins ---------------------------------------------------------------------------

type Versioned = { updatedAt: number; deletedAt: number | null };

/** JSON with sorted keys, so two equal rows give the same text on every device. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Which of two versions of the same row survives: the later `updatedAt`. On equal `updatedAt` the
 * result must not depend on which side is "local", or two devices could keep different rows
 * forever: a deleted row beats a live one, and otherwise the row whose canonical JSON (sorted
 * keys) sorts higher wins. Identical rows return `remote` (nothing to do).
 */
export function lwwWinner<T extends Versioned>(local: T, remote: T): 'local' | 'remote' {
  if (local.updatedAt !== remote.updatedAt)
    return local.updatedAt > remote.updatedAt ? 'local' : 'remote';
  const localDeleted = local.deletedAt !== null;
  if (localDeleted !== (remote.deletedAt !== null)) return localDeleted ? 'local' : 'remote';
  return canonical(local) > canonical(remote) ? 'local' : 'remote';
}

// ---- validation of what the Worker receives ----------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Safe integers only: a larger one is not exact in JSON, and does not fit a D1 column intact. */
const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const inRange = (v: unknown, min: number, max: number): v is number =>
  num(v) && v >= min && v <= max;
const intIn = (v: unknown, min: number, max: number): v is number => int(v) && v >= min && v <= max;
/** A finite number in `[min, max]`, null, or undefined for anything else. */
const optNum = (v: unknown, min = -Infinity, max = Infinity): number | null | undefined =>
  v === null ? null : inRange(v, min, max) ? v : undefined;
/** A safe integer in `[min, max]`, null, or undefined for anything else. */
const optInt = (v: unknown, min = -MAX_EPOCH_MS, max = MAX_EPOCH_MS): number | null | undefined =>
  v === null ? null : intIn(v, min, max) ? v : undefined;
const optStr = (v: unknown, maxLength: number): string | null | undefined =>
  v === null ? null : typeof v === 'string' && v.length <= maxLength ? v : undefined;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined;
const optOneOf = <T extends string>(list: readonly T[], v: unknown): T | null | undefined =>
  v === null ? null : oneOf(list, v);
const optBool = (v: unknown): boolean | null | undefined =>
  v === null ? null : typeof v === 'boolean' ? v : undefined;

/** Longest `make`, `model`; a longer text is not a camera name. */
export const SYNC_DEVICE_TEXT_MAX = 256;
/** Longest `correctedPlaceName`. */
export const SYNC_PLACE_NAME_MAX = 512;
/** Longest privacy zone name. */
export const SYNC_ZONE_NAME_MAX = 80;
/** UTC offsets run from -12:00 to +14:00; the bound leaves room for anything odd. */
const MAX_OFFSET_MIN = 1440;
/** Bounds of a heading as read or corrected; the public rules reduce it modulo 360. */
const HEADING_RANGE = [-360, 360] as const;

/** A photo row from untrusted JSON; null when a field is missing or has the wrong type or range. */
export function parseSyncPhotoRow(value: unknown): SyncPhotoRow | null {
  if (!isObject(value)) return null;
  const v = value;
  const row = {
    id: typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 64 ? v.id : undefined,
    lat: optNum(v.lat, -90, 90),
    lng: optNum(v.lng, -180, 180),
    headingDeg: optNum(v.headingDeg, ...HEADING_RANGE),
    takenAt: optInt(v.takenAt),
    takenOffsetMin: optInt(v.takenOffsetMin, -MAX_OFFSET_MIN, MAX_OFFSET_MIN),
    make: optStr(v.make, SYNC_DEVICE_TEXT_MAX),
    model: optStr(v.model, SYNC_DEVICE_TEXT_MAX),
    focalLengthMm: optNum(v.focalLengthMm, 0, 10_000),
    width: optInt(v.width, 0, Number.MAX_SAFE_INTEGER),
    height: optInt(v.height, 0, Number.MAX_SAFE_INTEGER),
    orientation: optInt(v.orientation, 0, 65_535),
    correctedLat: optNum(v.correctedLat, -90, 90),
    correctedLng: optNum(v.correctedLng, -180, 180),
    correctedHeadingDeg: optNum(v.correctedHeadingDeg, ...HEADING_RANGE),
    correctedPlaceName: optStr(v.correctedPlaceName, SYNC_PLACE_NAME_MAX),
    headingReviewed: typeof v.headingReviewed === 'boolean' ? v.headingReviewed : undefined,
    storageState: oneOf(STORAGE_STATES, v.storageState),
    replicaState: oneOf(REPLICA_STATES, v.replicaState),
    replicaQuality: optOneOf(REPLICA_QUALITIES, v.replicaQuality),
    replicaBytes: optInt(v.replicaBytes, 0, Number.MAX_SAFE_INTEGER),
    publicLocation: optOneOf(PUBLIC_LOCATIONS, v.publicLocation),
    publicHeading: optBool(v.publicHeading),
    publicTime: optOneOf(PUBLIC_TIMES, v.publicTime),
    publicDevice: optBool(v.publicDevice),
    publicSize: optOneOf(PUBLIC_SIZES, v.publicSize),
    publishedAt: optInt(v.publishedAt),
    updatedAt: intIn(v.updatedAt, -MAX_EPOCH_MS, MAX_EPOCH_MS) ? v.updatedAt : undefined,
    deletedAt: optInt(v.deletedAt),
  };
  if (Object.values(row).some((x) => x === undefined)) return null;
  const r = row as SyncPhotoRow;
  if (!validCoordinate(r.lat, r.lng) || !validCoordinate(r.correctedLat, r.correctedLng))
    return null;
  return r;
}

/** Both null, or both inside WGS-84. A half-filled pair is invalid. */
function validCoordinate(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return lat === null && lng === null;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export const PRIVACY_ZONE_MIN_RADIUS_M = 50;
export const PRIVACY_ZONE_MAX_RADIUS_M = 5000;

export function parseSyncPrivacyZoneRow(value: unknown): SyncPrivacyZoneRow | null {
  if (!isObject(value)) return null;
  const v = value;
  const id = typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 64 ? v.id : undefined;
  const name =
    typeof v.name === 'string' && v.name.length <= SYNC_ZONE_NAME_MAX ? v.name : undefined;
  const kind = oneOf(PRIVACY_ZONE_KINDS, v.kind);
  const deletedAt = optInt(v.deletedAt);
  if (
    id === undefined ||
    name === undefined ||
    kind === undefined ||
    deletedAt === undefined ||
    !num(v.lat) ||
    !num(v.lng) ||
    !num(v.radiusM) ||
    !intIn(v.updatedAt, -MAX_EPOCH_MS, MAX_EPOCH_MS) ||
    !validCoordinate(v.lat, v.lng) ||
    v.radiusM < PRIVACY_ZONE_MIN_RADIUS_M ||
    v.radiusM > PRIVACY_ZONE_MAX_RADIUS_M
  ) {
    return null;
  }
  return {
    id,
    name,
    kind,
    lat: v.lat,
    lng: v.lng,
    radiusM: v.radiusM,
    updatedAt: v.updatedAt,
    deletedAt,
  };
}

// ---- blog rows ---------------------------------------------------------------------------------

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function parseTripSummary(value: unknown): BlogTripSummary | null {
  if (!isObject(value)) return null;
  const startAt = optInt(value.startAt);
  const endAt = optInt(value.endAt);
  const offsetMin = optInt(value.offsetMin, -MAX_OFFSET_MIN, MAX_OFFSET_MIN);
  const distanceM = optNum(value.distanceM, 0, 40_075_000 * 10);
  const originName = optStr(value.originName, SYNC_BLOG_PLACE_NAME_MAX);
  const destinationName = optStr(value.destinationName, SYNC_BLOG_PLACE_NAME_MAX);
  if (
    startAt === undefined ||
    endAt === undefined ||
    offsetMin === undefined ||
    distanceM === undefined ||
    originName === undefined ||
    destinationName === undefined
  ) {
    return null;
  }
  return { startAt, endAt, offsetMin, distanceM, originName, destinationName };
}

/**
 * A blog row from untrusted JSON; null when a field is missing or has the wrong type or range.
 * The document is only checked for shape and size here (`type: 'doc'`, a bounded number of
 * days, `SYNC_BLOG_DOC_MAX_BYTES` of JSON); the Worker then runs `validateDoc` of blog-schema.
 */
export function parseSyncBlogRow(value: unknown): SyncBlogRow | null {
  if (!isObject(value)) return null;
  const v = value;
  const tripSummary = parseTripSummary(v.tripSummary);
  const doc = v.doc;
  if (
    !isObject(doc) ||
    doc.type !== 'doc' ||
    !Array.isArray(doc.content) ||
    doc.content.length > SYNC_BLOG_MAX_DAYS
  ) {
    return null;
  }
  let docBytes: number;
  try {
    docBytes = JSON.stringify(doc).length;
  } catch {
    return null;
  }
  if (docBytes > SYNC_BLOG_DOC_MAX_BYTES) return null;
  const row = {
    id: typeof v.id === 'string' && ID_PATTERN.test(v.id) ? v.id : undefined,
    title:
      typeof v.title === 'string' && v.title.length <= SYNC_BLOG_TITLE_MAX ? v.title : undefined,
    coverPhotoId:
      v.coverPhotoId === null
        ? null
        : typeof v.coverPhotoId === 'string' && ID_PATTERN.test(v.coverPhotoId)
          ? v.coverPhotoId
          : undefined,
    tripSummary: tripSummary ?? undefined,
    doc: doc as SyncBlogDoc,
    generatedAt: optInt(v.generatedAt),
    storageState: oneOf(STORAGE_STATES, v.storageState),
    publicLocation: optOneOf(PUBLIC_LOCATIONS, v.publicLocation),
    publicHeading: optBool(v.publicHeading),
    publicTime: optOneOf(PUBLIC_TIMES, v.publicTime),
    publicDevice: optBool(v.publicDevice),
    publicSize: optOneOf(PUBLIC_SIZES, v.publicSize),
    publishedAt: optInt(v.publishedAt),
    updatedAt: intIn(v.updatedAt, -MAX_EPOCH_MS, MAX_EPOCH_MS) ? v.updatedAt : undefined,
    deletedAt: optInt(v.deletedAt),
  };
  if (Object.values(row).some((x) => x === undefined)) return null;
  return row as SyncBlogRow;
}

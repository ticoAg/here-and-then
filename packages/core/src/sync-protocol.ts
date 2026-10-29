import {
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

/** Rows changed on this device since its last push. Privacy zones are handled before photos. */
export type SyncPushRequest = {
  photos: SyncPhotoRow[];
  privacyZones: SyncPrivacyZoneRow[];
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
  accepted: { photos: string[]; privacyZones: string[] };
  rejected: {
    photos: SyncRejection<SyncPhotoRow>[];
    privacyZones: SyncRejection<SyncPrivacyZoneRow>[];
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
const int = (v: unknown): v is number => num(v) && Number.isInteger(v);
const optNum = (v: unknown): number | null | undefined =>
  v === null ? null : num(v) ? v : undefined;
const optInt = (v: unknown): number | null | undefined =>
  v === null ? null : int(v) ? v : undefined;
const optStr = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === 'string' ? v : undefined;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined;
const optOneOf = <T extends string>(list: readonly T[], v: unknown): T | null | undefined =>
  v === null ? null : oneOf(list, v);
const optBool = (v: unknown): boolean | null | undefined =>
  v === null ? null : typeof v === 'boolean' ? v : undefined;

/** A photo row from untrusted JSON; null when a field is missing or has the wrong type or range. */
export function parseSyncPhotoRow(value: unknown): SyncPhotoRow | null {
  if (!isObject(value)) return null;
  const v = value;
  const row = {
    id: typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 64 ? v.id : undefined,
    lat: optNum(v.lat),
    lng: optNum(v.lng),
    headingDeg: optNum(v.headingDeg),
    takenAt: optInt(v.takenAt),
    takenOffsetMin: optInt(v.takenOffsetMin),
    make: optStr(v.make),
    model: optStr(v.model),
    focalLengthMm: optNum(v.focalLengthMm),
    width: optInt(v.width),
    height: optInt(v.height),
    orientation: optInt(v.orientation),
    correctedLat: optNum(v.correctedLat),
    correctedLng: optNum(v.correctedLng),
    correctedHeadingDeg: optNum(v.correctedHeadingDeg),
    correctedPlaceName: optStr(v.correctedPlaceName),
    headingReviewed: typeof v.headingReviewed === 'boolean' ? v.headingReviewed : undefined,
    storageState: oneOf(STORAGE_STATES, v.storageState),
    replicaState: oneOf(REPLICA_STATES, v.replicaState),
    replicaQuality: optOneOf(REPLICA_QUALITIES, v.replicaQuality),
    replicaBytes: optInt(v.replicaBytes),
    publicLocation: optOneOf(PUBLIC_LOCATIONS, v.publicLocation),
    publicHeading: optBool(v.publicHeading),
    publicTime: optOneOf(PUBLIC_TIMES, v.publicTime),
    publicDevice: optBool(v.publicDevice),
    publicSize: optOneOf(PUBLIC_SIZES, v.publicSize),
    publishedAt: optInt(v.publishedAt),
    updatedAt: int(v.updatedAt) ? v.updatedAt : undefined,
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
  const name = typeof v.name === 'string' && v.name.length <= 80 ? v.name : undefined;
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
    !int(v.updatedAt) ||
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

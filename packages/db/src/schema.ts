import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Platform-neutral contract: docs/tech-stack.md section 5.
// - Primary keys are UUIDv7 strings generated in JS (see @hereandthen/core uuidv7).
// - Timestamps are UTC milliseconds. Capture time also keeps the original UTC offset in minutes.
// - Coordinates are WGS-84 degrees.
// - Every table carries updated_at, deleted_at (soft delete) and owner_id for the M3 sync.

const sync = {
  ownerId: text('owner_id'),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
};

export const SOURCE_KINDS = ['mediastore', 'folder', 'photokit'] as const;
/**
 * State of the original behind a photo record. The record itself is never deleted for these:
 * - `missing`: the source file was deleted (or is no longer visible in the library).
 * - `noAccess`: the source's access grant was revoked, so the original cannot be read for now.
 * - `cloudOnly`: the original is in the cloud and not on this device (iOS).
 */
export const SOURCE_STATUSES = ['available', 'cloudOnly', 'missing', 'noAccess'] as const;
/** Whether the app may currently read a source. `revoked` keeps the index and its photos. */
export const ACCESS_STATES = ['ok', 'revoked'] as const;
export const SCAN_KINDS = ['full', 'incremental'] as const;
export const SCAN_TRIGGERS = ['manual', 'auto'] as const;
export const SCAN_RUN_STATUSES = ['succeeded', 'failed'] as const;
export const STORAGE_STATES = ['localOnly', 'cloudPrivate', 'cloudPublic'] as const;
export const VISIBILITIES = STORAGE_STATES;
export const TRIP_STATUSES = ['created', 'active', 'ended'] as const;
export const NOTE_KINDS = ['text', 'voice', 'photoText', 'video'] as const;
export const POI_PROVIDERS = ['osm', 'custom'] as const;

export type SourceKind = (typeof SOURCE_KINDS)[number];
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
export type AccessState = (typeof ACCESS_STATES)[number];
export type ScanKind = (typeof SCAN_KINDS)[number];
export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];
export type StorageState = (typeof STORAGE_STATES)[number];

/** A connected place photos come from, such as the device gallery. Holds the incremental scan state. */
export const sources = sqliteTable(
  'sources',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: SOURCE_KINDS }).notNull(),
    /** The user-facing name: the folder name, or the gallery's name. */
    name: text('name').notNull(),
    /**
     * Folders only: the persisted access grant of the folder (a SAF tree URI on Android, a
     * security-scoped bookmark on iOS). It is the identity of a folder source, unlike for photos,
     * whose identity is `sourceKind` + `sourceId` and never a URI.
     */
    grantRef: text('grant_ref'),
    /** Folders only: path below the storage volume, `/`-separated, for display (`DCIM/Sony_A7IV`). */
    displayPath: text('display_path'),
    /** `revoked` when the grant was lost or the folder is unreadable. Photos are then `noAccess`. */
    accessState: text('access_state', { enum: ACCESS_STATES }).notNull().default('ok'),
    /** Opaque to JS: MediaStore generation on Android, a serialized change token on iOS. */
    scanCursor: text('scan_cursor'),
    lastScannedAt: integer('last_scanned_at'),
    ...sync,
  },
  (t) => [uniqueIndex('sources_grant_ref').on(t.grantRef)],
);

/**
 * One finished (or failed) scan over all sources. The counts are the three-way summary of the
 * scan: photos added (including originals that came back), photos whose source file disappeared,
 * and photos whose metadata changed. Local diagnostics: not synced.
 */
export const scanRuns = sqliteTable(
  'scan_runs',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: SCAN_KINDS }).notNull(),
    trigger: text('trigger', { enum: SCAN_TRIGGERS }).notNull(),
    status: text('status', { enum: SCAN_RUN_STATUSES }).notNull(),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at').notNull(),
    addedCount: integer('added_count').notNull().default(0),
    removedCount: integer('removed_count').notNull().default(0),
    changedCount: integer('changed_count').notNull().default(0),
    error: text('error'),
  },
  (t) => [index('scan_runs_finished').on(t.finishedAt)],
);

/** App settings as key/value pairs; values are JSON. See `SETTING_KEYS` in settings.ts. */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const trips = sqliteTable(
  'trips',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    startAt: integer('start_at'),
    endAt: integer('end_at'),
    defaultVisibility: text('default_visibility', { enum: VISIBILITIES })
      .notNull()
      .default('localOnly'),
    status: text('status', { enum: TRIP_STATUSES }).notNull().default('created'),
    ...sync,
  },
  (t) => [
    // At most one active trip: the index is unique over the rows it covers, and it covers only active ones.
    uniqueIndex('trips_one_active')
      .on(t.status)
      .where(sql`${t.status} = 'active' AND ${t.deletedAt} IS NULL`),
  ],
);

export const pois = sqliteTable(
  'pois',
  {
    id: text('id').primaryKey(),
    provider: text('provider', { enum: POI_PROVIDERS }).notNull(),
    /** For osm: `node/123`. For custom: the poi id itself. */
    providerId: text('provider_id').notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    type: text('type'),
    /** BCP 47 tag to name, for example `{"en":"Tokyo Tower","ja":"東京タワー"}`. */
    names: text('names', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    ...sync,
  },
  (t) => [uniqueIndex('pois_provider_key').on(t.provider, t.providerId)],
);

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id),
    poiId: text('poi_id').references(() => pois.id),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    centerLat: real('center_lat'),
    centerLng: real('center_lng'),
    ...sync,
  },
  (t) => [index('events_trip_start').on(t.tripId, t.startAt)],
);

export const photoRecords = sqliteTable(
  'photo_records',
  {
    id: text('id').primaryKey(),
    dataSourceId: text('data_source_id')
      .notNull()
      .references(() => sources.id),
    // Source reference. sourceId is platform-defined and is not a URI: `volume:id` for mediastore.
    sourceKind: text('source_kind', { enum: SOURCE_KINDS }).notNull(),
    sourceId: text('source_id').notNull(),
    sourceStatus: text('source_status', { enum: SOURCE_STATUSES }).notNull().default('available'),

    /**
     * Opaque change token of the original, used to skip unchanged files in the next scan.
     * Folders: `<size>:<lastModified>`. MediaStore does not need it (it has generations).
     */
    fingerprint: text('fingerprint'),

    // Metadata read from the original; never changed by the user.
    lat: real('lat'),
    lng: real('lng'),
    /** GPSImgDirection: the camera heading in degrees clockwise from true north. */
    headingDeg: real('heading_deg'),
    takenAt: integer('taken_at'),
    /** OffsetTimeOriginal in minutes east of UTC. */
    takenOffsetMin: integer('taken_offset_min'),
    make: text('make'),
    model: text('model'),
    focalLengthMm: real('focal_length_mm'),
    width: integer('width'),
    height: integer('height'),
    /** EXIF Orientation, 1 to 8. */
    orientation: integer('orientation'),

    // User corrections live only here and are never written back to the original file.
    correctedLat: real('corrected_lat'),
    correctedLng: real('corrected_lng'),
    correctedHeadingDeg: real('corrected_heading_deg'),
    /** Place name typed or picked by the user. The originals carry no place name. */
    correctedPlaceName: text('corrected_place_name'),
    /**
     * True once the user went through the fix flow and explicitly confirmed the heading as it is,
     * including "unknown". False means never reviewed. Lets the UI stop suggesting a heading fix.
     */
    headingReviewed: integer('heading_reviewed', { mode: 'boolean' }).notNull().default(false),

    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull().default('localOnly'),
    eventId: text('event_id').references(() => events.id),
    ...sync,
  },
  (t) => [
    uniqueIndex('photo_records_source_key').on(t.sourceKind, t.sourceId),
    index('photo_records_taken_at').on(t.takenAt),
    index('photo_records_event').on(t.eventId),
    index('photo_records_source_status').on(t.dataSourceId, t.sourceStatus),
  ],
);

export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: NOTE_KINDS }).notNull(),
    body: text('body'),
    /** Path or reference of a recorded voice or video file. */
    mediaRef: text('media_ref'),
    checkIn: integer('check_in', { mode: 'boolean' }).notNull().default(false),
    poiId: text('poi_id').references(() => pois.id),
    tripId: text('trip_id').references(() => trips.id),
    lat: real('lat'),
    lng: real('lng'),
    createdAt: integer('created_at').notNull(),
    ...sync,
  },
  (t) => [index('notes_trip_created').on(t.tripId, t.createdAt)],
);

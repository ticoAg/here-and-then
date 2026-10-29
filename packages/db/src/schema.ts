import { sql } from 'drizzle-orm';
import type { BlogTripSummary, SyncBlogDoc } from '@hereandthen/core';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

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
/**
 * The actual Cloud copy of a photo (`storage_state` is what the user wants, this is what exists):
 * `none`, `pendingUpload`, `uploaded`, `pendingDelete`, `failed`. Only `applyStorageChange` moves
 * a photo into `pendingUpload` / `pendingDelete`; the sync engine moves it on from there.
 */
export const REPLICA_STATES = [
  'none',
  'pendingUpload',
  'uploaded',
  'pendingDelete',
  'failed',
] as const;
/** Size of the Cloud copy: the original file, or the long edge re-encoded to 2048 px. */
export const REPLICA_QUALITIES = ['original', 'long2048'] as const;
/** What a public photo shows (screen 14); the same values as `PublicOptions` in @hereandthen/core. */
export const PUBLIC_LOCATIONS = ['exact', 'approx500m'] as const;
export const PUBLIC_TIMES = ['minute', 'date'] as const;
export const PUBLIC_SIZES = ['long2048', 'original'] as const;
export const PRIVACY_ZONE_KINDS = ['home', 'work', 'other'] as const;
/**
 * Trip lifecycle: `created` -> `active` (travel mode) -> `ended`. At most one trip is `active`
 * (unique index below). `ended` -> `active` is allowed ("继续旅行"); it clears `endAt` again.
 * A trip made after the fact (backfill) is created directly as `ended` with both times set.
 */
export const TRIP_STATUSES = ['created', 'active', 'ended'] as const;
export const NOTE_KINDS = ['text', 'voice', 'photoText', 'video'] as const;
export const POI_PROVIDERS = ['osm', 'custom'] as const;
/** How a photo or note got into its trip (or its POI): by a rule, or by the user's own choice. */
export const LINK_SOURCES = ['auto', 'manual'] as const;
/** Where the position of a note came from: the device's location, a photo's GPS, or a picked place. */
export const LOCATION_SOURCES = ['device', 'photo', 'manual'] as const;
/** `dismissed`: the user ignored the suggestion. `accepted`: it was turned into a trip. */
export const TRIP_SUGGESTION_STATUSES = ['dismissed', 'accepted'] as const;

export type SourceKind = (typeof SOURCE_KINDS)[number];
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
export type AccessState = (typeof ACCESS_STATES)[number];
export type ScanKind = (typeof SCAN_KINDS)[number];
export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];
export type StorageState = (typeof STORAGE_STATES)[number];
export type ReplicaState = (typeof REPLICA_STATES)[number];
export type ReplicaQuality = (typeof REPLICA_QUALITIES)[number];
export type PublicLocation = (typeof PUBLIC_LOCATIONS)[number];
export type PublicTime = (typeof PUBLIC_TIMES)[number];
export type PublicSize = (typeof PUBLIC_SIZES)[number];
export type PrivacyZoneKind = (typeof PRIVACY_ZONE_KINDS)[number];
export type TripStatus = (typeof TRIP_STATUSES)[number];
export type NoteKind = (typeof NOTE_KINDS)[number];
export type PoiProviderKind = (typeof POI_PROVIDERS)[number];
export type LinkSource = (typeof LINK_SOURCES)[number];
export type LocationSource = (typeof LOCATION_SOURCES)[number];
export type TripSuggestionStatus = (typeof TRIP_SUGGESTION_STATUSES)[number];

/** A place the user plans to visit. `poiId` is set once the place was matched to a POI. */
export type PlannedPlace = { name: string; poiId?: string };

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

/**
 * A trip (主题). The container of one journey; the lifecycle is `TRIP_STATUSES`.
 *
 * Decision: a photo or note belongs to at most ONE trip (`photo_records.trip_id`,
 * `notes.trip_id`). A second trip over the same days would make "which route and which events
 * is this record in" ambiguous, and the trip screens would have to merge them; if sharing is ever
 * needed, add a join table then. Removing a record from its trip sets `trip_id` to null and
 * remembers the trip in `excluded_trip_id` so that auto-assignment does not bring it back.
 *
 * Membership rules for code that assigns records (all in JS, there is one writer):
 * - Auto-assign (travel mode on, `autoAddPhotos` for photos; notes and check-ins always): only
 *   records with `trip_id IS NULL` and (`excluded_trip_id IS NULL` or `<> this trip`), whose time
 *   is within [`startAt`, `endAt ?? now`]. Sets `trip_source = 'auto'`.
 * - Manual add ("把过去的照片加入主题"): sets `trip_id`, `trip_source = 'manual'`, clears
 *   `excluded_trip_id` when it equals the trip. A manual add may take a record from another trip.
 * - Remove ("移出主题"): `trip_id = null`, `trip_source = null`, `excluded_trip_id = old trip`.
 * - The events of a trip are derived and regenerated after membership changes.
 */
export const trips = sqliteTable(
  'trips',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** Start of the trip's time range. Set when travel mode starts, or by the user for a backfill. */
    startAt: integer('start_at'),
    /** End of the range. Null while the trip is open (`created` or `active`). */
    endAt: integer('end_at'),
    /** New notes and photos of the trip start with this visibility; each can be changed later. */
    defaultVisibility: text('default_visibility', { enum: VISIBILITIES })
      .notNull()
      .default('localOnly'),
    status: text('status', { enum: TRIP_STATUSES }).notNull().default('created'),

    // Creation options; each can be turned off on its own (issue #18).
    /** New photos taken during the trip join it automatically. */
    autoAddPhotos: integer('auto_add_photos', { mode: 'boolean' }).notNull().default(true),
    /** Notes, check-ins and photos of the trip get a nearby POI automatically. */
    autoPoi: integer('auto_poi', { mode: 'boolean' }).notNull().default(true),
    /** Record the route with `track-recorder` while the trip is active (uses more battery). */
    recordTrack: integer('record_track', { mode: 'boolean' }).notNull().default(false),
    /** Places the user plans to visit; optional. */
    plannedPlaces: text('planned_places', { mode: 'json' }).$type<PlannedPlace[]>(),
    ...sync,
  },
  (t) => [
    // At most one active trip: the index is unique over the rows it covers, and it covers only active ones.
    uniqueIndex('trips_one_active')
      .on(t.status)
      .where(sql`${t.status} = 'active' AND ${t.deletedAt} IS NULL`),
    index('trips_start').on(t.startAt),
  ],
);

/**
 * A suggestion made from the gallery ("从相册识别": several days of photos away from home) that
 * the user acted on. Only decided suggestions are stored; open ones are computed from the index.
 * `id` is a deterministic key of the suggested range and place (built by the trips feature), so
 * a suggestion that is computed again is recognized and not shown a second time. Local only.
 */
export const tripSuggestions = sqliteTable(
  'trip_suggestions',
  {
    id: text('id').primaryKey(),
    status: text('status', { enum: TRIP_SUGGESTION_STATUSES }).notNull(),
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    /** The trip made from an accepted suggestion. */
    tripId: text('trip_id').references(() => trips.id),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('trip_suggestions_status').on(t.status)],
);

/**
 * The route of a trip, recorded by `track-recorder` (JS is the only writer: it drains the module
 * and inserts). Local only: it is never synced, so there are no sync columns. High volume, so
 * the primary key is the (trip, time) pair, which is also the index the route query needs, and
 * which makes re-delivered points harmless (`onConflictDoNothing`).
 */
export const trackPoints = sqliteTable(
  'track_points',
  {
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id),
    /** Time of the fix, UTC milliseconds. */
    t: integer('t').notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    /** Horizontal accuracy radius in meters. */
    accuracy: real('accuracy'),
    altitude: real('altitude'),
    /** Meters per second. */
    speed: real('speed'),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.t] })],
);

/**
 * A place. `provider` + `providerId` identify it (`osm` + `node/123`, or `custom` + its own id);
 * the row is a local cache of the provider's answer plus the user's custom places.
 *
 * Search columns are computed by the app when the row is written (docs/tech-stack.md 3.2):
 * NFKC + lowercase text of all names, pinyin in full and as initials, hiragana-normalized kana and
 * romaji. They feed the `pois_fts` FTS5 table (created by a custom migration, kept in sync by
 * triggers). They default to the empty string so a row can be written before it is indexed.
 */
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
    /** Secondary line for lists: street, district or city. */
    subtitle: text('subtitle'),

    /** NFKC-normalized, lowercase concatenation of all names. */
    searchText: text('search_text').notNull().default(''),
    /** Full pinyin of the Chinese names, lowercase, syllables joined (`niunaihai`). */
    searchPinyin: text('search_pinyin').notNull().default(''),
    /** Pinyin initials (`nnh`). */
    searchInitials: text('search_initials').notNull().default(''),
    /** Japanese names in hiragana, so hiragana and katakana input match each other. */
    searchKana: text('search_kana').notNull().default(''),
    /** Japanese names in romaji. */
    searchRomaji: text('search_romaji').notNull().default(''),

    /** When the provider's answer was cached; null for custom places. Old rows may be refreshed. */
    cachedAt: integer('cached_at'),
    /** Last time the user linked a record to this place; used to rank cached places. */
    lastUsedAt: integer('last_used_at'),
    ...sync,
  },
  (t) => [
    uniqueIndex('pois_provider_key').on(t.provider, t.providerId),
    // Nearby search over the cache is a bounding-box query.
    index('pois_lat_lng').on(t.lat, t.lng),
    index('pois_last_used').on(t.lastUsedAt),
  ],
);

/**
 * An event of a trip: records close in place (same POI, or within the cluster distance) and in
 * time. Events are derived: the trips feature deletes and recreates the rows that are not
 * `manual` whenever the membership or the thresholds change, so nothing may hold on to an event
 * id except `photo_records.event_id` and `notes.event_id`, which are rewritten with them (clear
 * those links before deleting events).
 */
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
    /** Position in the trip's route, 0-based, in time order. The map and the list show `orderIndex + 1`. */
    orderIndex: integer('order_index').notNull().default(0),
    /** Day of the trip, 1-based, counted in the local calendar days of the trip's start. */
    day: integer('day').notNull().default(1),
    /** Made or edited by the user (merge, split, rename a place): regeneration leaves it alone. */
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
    ...sync,
  },
  (t) => [
    index('events_trip_start').on(t.tripId, t.startAt),
    index('events_trip_order').on(t.tripId, t.orderIndex),
    index('events_poi').on(t.poiId),
  ],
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

    /** What the user wants for the photo. Written only through `applyStorageChange`. */
    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull().default('localOnly'),
    eventId: text('event_id').references(() => events.id),

    // The Cloud copy (M3). `storageState` is the intent, `replicaState` the copy that exists.
    // The sync engine owns these columns after `applyStorageChange` queued the work.
    replicaState: text('replica_state', { enum: REPLICA_STATES }).notNull().default('none'),
    /** Size the copy was (or will be) made at; null while there is none. */
    replicaQuality: text('replica_quality', { enum: REPLICA_QUALITIES }),
    /** Bytes of the uploaded copy, recorded so usage can be shown later (no quota in M3). */
    replicaBytes: integer('replica_bytes'),
    /** The last upload error, for the retry list; local only, never synced. */
    replicaError: text('replica_error'),
    /** Failed upload attempts since the last (re)queue; local only, never synced. */
    replicaAttempts: integer('replica_attempts').notNull().default(0),

    // What the public sees, chosen on the publish confirmation page. All null until the photo is
    // published for the first time; kept (not cleared) when the photo is made private again.
    publicLocation: text('public_location', { enum: PUBLIC_LOCATIONS }),
    /** Show the shooting direction. */
    publicHeading: integer('public_heading', { mode: 'boolean' }),
    publicTime: text('public_time', { enum: PUBLIC_TIMES }),
    /** Show make, model and focal length. */
    publicDevice: integer('public_device', { mode: 'boolean' }),
    publicSize: text('public_size', { enum: PUBLIC_SIZES }),
    publishedAt: integer('published_at'),

    // Trip membership. See the notes on `trips`: a record belongs to at most one trip.
    /** The trip the photo is in; null when it is in none. */
    tripId: text('trip_id').references(() => trips.id),
    /** How it got into `tripId`; null exactly when `tripId` is null. */
    tripSource: text('trip_source', { enum: LINK_SOURCES }),
    /**
     * The trip the user removed the photo from ("移出主题"). Automatic assignment to that trip
     * must skip the photo; assignment to another trip, or a manual add, is still allowed.
     */
    excludedTripId: text('excluded_trip_id').references(() => trips.id),

    // The place of the photo. An index-only link: it never touches the original file.
    poiId: text('poi_id').references(() => pois.id),
    /** `auto` was matched by the app and may be re-matched; `manual` was picked by the user. */
    poiSource: text('poi_source', { enum: LINK_SOURCES }),
    ...sync,
  },
  (t) => [
    uniqueIndex('photo_records_source_key').on(t.sourceKind, t.sourceId),
    index('photo_records_taken_at').on(t.takenAt),
    index('photo_records_event').on(t.eventId),
    index('photo_records_source_status').on(t.dataSourceId, t.sourceStatus),
    index('photo_records_trip').on(t.tripId, t.takenAt),
    index('photo_records_poi').on(t.poiId),
    index('photo_records_storage_state').on(t.storageState),
    // The push query: rows changed since the last push.
    index('photo_records_updated').on(t.updatedAt),
    // The upload / delete queue: only rows with work to do, a small part of the table. SQLite uses
    // a partial index only for queries that repeat its condition, so queue queries must AND in
    // `replicaWorkSql` (storage.ts).
    index('photo_records_replica_queue')
      .on(t.replicaState, t.updatedAt)
      .where(sql`${t.replicaState} NOT IN ('none', 'uploaded')`),
  ],
);

/**
 * A place whose surroundings are never made public (家, 公司): a centre and a radius. Photos
 * inside can be local or Cloud private but cannot be set public. Synced like photos (M3), and
 * enforced again by the Worker. See `isInAnyPrivacyZone` in @hereandthen/core.
 */
export const privacyZones = sqliteTable(
  'privacy_zones',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: PRIVACY_ZONE_KINDS }).notNull().default('other'),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    /** Radius in meters. */
    radiusM: real('radius_m').notNull(),
    ...sync,
  },
  (t) => [index('privacy_zones_updated').on(t.updatedAt)],
);

/**
 * A quick note (随手记) or check-in. Kinds:
 * - `text`: `body` is the text.
 * - `voice`: `mediaRef` is the recording, `durationMs` its length, `transcript` the (editable)
 *   transcription, `transcriptLang` the language it was made in; `body` is unused.
 * - `photoText`: `body` plus photos in `note_photos`.
 * - `video`: `mediaRef` is the video, `mediaThumbRef` a thumbnail, `durationMs` its length.
 * A check-in ("在此打卡") is any note with `checkIn = true`; it may have no text at all.
 *
 * `mediaRef` and `mediaThumbRef` are paths relative to the app's document directory (never a
 * `file://` URI, which changes between runs). Trip membership works as on `photo_records`.
 */
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: NOTE_KINDS }).notNull(),
    body: text('body'),
    /** Path of a recorded voice or video file, relative to the document directory. */
    mediaRef: text('media_ref'),
    /** Thumbnail of a video, same convention as `mediaRef`. */
    mediaThumbRef: text('media_thumb_ref'),
    durationMs: integer('duration_ms'),
    /** Transcription of a voice note. The user may edit it; the audio is kept. */
    transcript: text('transcript'),
    /** BCP 47 language the transcription was made in (`zh`, `ja`, `en`). */
    transcriptLang: text('transcript_lang'),

    // Check-in.
    checkIn: integer('check_in', { mode: 'boolean' }).notNull().default(false),
    /**
     * "实地" mark: at check-in time the position (device location or photo GPS) matched the POI.
     * The criteria (distance, time) are decided by the check-in feature; the result is stored.
     */
    onSite: integer('on_site', { mode: 'boolean' }).notNull().default(false),
    /** Distance in meters between `lat`/`lng` and the POI when the check-in was made. */
    checkInDistanceM: real('check_in_distance_m'),

    // Place.
    poiId: text('poi_id').references(() => pois.id),
    /** `auto` was matched by the app and may be re-matched; `manual` was picked by the user. */
    poiSource: text('poi_source', { enum: LINK_SOURCES }),
    /**
     * Saved while offline: the POI lookup has not run yet. The feature that reconnects finds these
     * rows (partial index below), matches them, and clears the flag.
     */
    poiMatchPending: integer('poi_match_pending', { mode: 'boolean' }).notNull().default(false),
    lat: real('lat'),
    lng: real('lng'),
    locationSource: text('location_source', { enum: LOCATION_SOURCES }),
    /** Horizontal accuracy in meters of the position, when it came from the device. */
    locationAccuracyM: real('location_accuracy_m'),

    // Trip membership (see `trips`) and event.
    tripId: text('trip_id').references(() => trips.id),
    tripSource: text('trip_source', { enum: LINK_SOURCES }),
    excludedTripId: text('excluded_trip_id').references(() => trips.id),
    eventId: text('event_id').references(() => events.id),

    /** Starts as the trip's `defaultVisibility` (or `localOnly` outside a trip); editable per note. */
    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull().default('localOnly'),
    createdAt: integer('created_at').notNull(),
    ...sync,
  },
  (t) => [
    index('notes_trip_created').on(t.tripId, t.createdAt),
    index('notes_created').on(t.createdAt),
    index('notes_poi').on(t.poiId),
    index('notes_event').on(t.eventId),
    index('notes_poi_pending')
      .on(t.poiMatchPending)
      .where(sql`${t.poiMatchPending} = 1 AND ${t.deletedAt} IS NULL`),
  ],
);

/** Photos attached to a `photoText` note, in display order. Removing a link is a soft delete. */
export const notePhotos = sqliteTable(
  'note_photos',
  {
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id),
    photoRecordId: text('photo_record_id')
      .notNull()
      .references(() => photoRecords.id),
    position: integer('position').notNull().default(0),
    ...sync,
  },
  (t) => [
    primaryKey({ columns: [t.noteId, t.photoRecordId] }),
    index('note_photos_photo').on(t.photoRecordId),
  ],
);

/**
 * A blog (游记, M4): the long text made from a trip and edited by the user. `doc` is the
 * TipTap JSON of `@hereandthen/blog-schema` (`BlogDoc`; validate with `validateDoc` before
 * trusting stored or pulled JSON). Like a photo it has a storage state: `localOnly` never
 * leaves the device, `cloudPrivate` is synced for the owner, `cloudPublic` is published with the
 * `public_*` choices of the publish page (26), which are kept when the blog is made private
 * again. The Cloud copy is the row itself (there is no file), so a blog has no replica state;
 * `cloud_synced_at` remembers that the server has seen it, so a blog set back to `localOnly` is
 * pushed once more and the server can drop its copy. Photos the blog shows are published
 * separately with `changeStorage`; the public version of the blog is built by the Worker.
 * A trip can have several blogs; a blog belongs to one trip.
 */
export const blogs = sqliteTable(
  'blogs',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id),
    title: text('title').notNull().default(''),
    /** `photo_records.id` of the cover; null = none. Not a foreign key: the photo may go away. */
    coverPhotoId: text('cover_photo_id'),
    /** The blog header's facts about the trip (dates, distance, origin, destination). */
    tripSummary: text('trip_summary', { mode: 'json' }).$type<BlogTripSummary>(),
    /** The document. Large (up to 512 KiB): list queries must not select it. */
    doc: text('doc', { mode: 'json' }).$type<SyncBlogDoc>().notNull(),
    /** When the draft was last generated from the trip; null = written from scratch. */
    generatedAt: integer('generated_at'),

    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull().default('localOnly'),
    // What the public sees, chosen on the blog's publish page; null until first published.
    publicLocation: text('public_location', { enum: PUBLIC_LOCATIONS }),
    publicHeading: integer('public_heading', { mode: 'boolean' }),
    publicTime: text('public_time', { enum: PUBLIC_TIMES }),
    publicDevice: integer('public_device', { mode: 'boolean' }),
    publicSize: text('public_size', { enum: PUBLIC_SIZES }),
    publishedAt: integer('published_at'),
    /** Set by the sync engine when the server has accepted this blog; see above. */
    cloudSyncedAt: integer('cloud_synced_at'),
    ...sync,
  },
  (t) => [
    index('blogs_trip').on(t.tripId, t.updatedAt),
    // The push query: rows changed since the last push.
    index('blogs_updated').on(t.updatedAt),
  ],
);

/**
 * A photo received through a P2P share (M5, docs/tech-stack.md 7.5): an authorised copy kept
 * inside the app until the receiver deletes it. It is **not** a `photo_records` row: it never
 * enters the index, so it cannot be put in Cloud, published, or forwarded through another P2P
 * session. Local only, never synced, hard-deleted: no sync columns and no `deleted_at`.
 *
 * `file_path` is relative to the app's document directory (`platform/media-files`), never a
 * `file://` URI. Position and heading are what the sender chose to send (null when the sender
 * turned 附带位置与朝向 off, or the photo lies in one of the sender's privacy zones). The pair
 * (`session_id`, `item_id`) is the sender's manifest entry: a download that is resumed or
 * repeated inserts each file once.
 */
export const receivedPhotos = sqliteTable(
  'received_photos',
  {
    id: text('id').primaryKey(),
    /** The P2P session id (22 base64url characters) the photo arrived in. */
    sessionId: text('session_id').notNull(),
    /** The manifest item id, unique within the session. */
    itemId: text('item_id').notNull(),
    /** The sender's display name when the photo was received (a snapshot; shown as 来自 …). */
    senderName: text('sender_name').notNull(),
    /** UTC milliseconds the file finished downloading. */
    receivedAt: integer('received_at').notNull(),
    /** Path relative to the document directory. */
    filePath: text('file_path').notNull(),
    /** The original file name the sender had, for display and for saving to the library. */
    originalName: text('original_name'),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    mime: text('mime').notNull(),
    takenAt: integer('taken_at'),
    takenOffsetMin: integer('taken_offset_min'),
    lat: real('lat'),
    lng: real('lng'),
    headingDeg: real('heading_deg'),
    /** When the receiver saved a copy to the system photo library; null = not saved. */
    savedToLibraryAt: integer('saved_to_library_at'),
  },
  (t) => [
    uniqueIndex('received_photos_item').on(t.sessionId, t.itemId),
    index('received_photos_received').on(t.receivedAt),
  ],
);

export type PrivacyZoneRow = typeof privacyZones.$inferSelect;
export type NewPrivacyZone = typeof privacyZones.$inferInsert;
export type ReceivedPhotoRow = typeof receivedPhotos.$inferSelect;
export type NewReceivedPhoto = typeof receivedPhotos.$inferInsert;
export type BlogRow = typeof blogs.$inferSelect;
export type NewBlog = typeof blogs.$inferInsert;
export type Trip = typeof trips.$inferSelect;
export type NewTrip = typeof trips.$inferInsert;
export type Poi = typeof pois.$inferSelect;
export type NewPoi = typeof pois.$inferInsert;
export type TripEvent = typeof events.$inferSelect;
export type NewTripEvent = typeof events.$inferInsert;
export type Note = typeof notes.$inferSelect;
export type NewNote = typeof notes.$inferInsert;
export type TrackPointRow = typeof trackPoints.$inferSelect;

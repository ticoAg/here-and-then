import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import {
  PRIVACY_ZONE_KINDS,
  PUBLIC_LOCATIONS,
  PUBLIC_SIZES,
  PUBLIC_TIMES,
  REPLICA_QUALITIES,
  REPLICA_STATES,
  STORAGE_STATES,
} from '@hereandthen/core';

// D1 schema of the Cloud backend (docs/tech-stack.md 3.8 and 7.3). Migrations are generated
// from this file with `pnpm --filter @hereandthen/api generate` into ./migrations.
//
// Better Auth's tables (`user`, `session`, `account`, `verification`) follow the field names the
// installed Better Auth version expects with the drizzle adapter, the `emailOTP` and the `bearer`
// plugins (neither adds a table). test/schema.test.ts checks them against `getAuthTables`, so
// upgrading Better Auth shows up as a failing test instead of a runtime error.
// Timestamps there are `Date` objects stored as UTC milliseconds; everywhere else they are plain
// UTC millisecond integers, like in the app's database.

const authTimestamp = (name: string) =>
  integer(name, { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`);

/** `user.name` is the display name shown as 拍摄者 (photographer) on the public map. */
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: authTimestamp('created_at'),
  updatedAt: authTimestamp('updated_at').$onUpdate(() => new Date()),
});

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: authTimestamp('created_at'),
    updatedAt: authTimestamp('updated_at').$onUpdate(() => new Date()),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_id').on(t.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: authTimestamp('created_at'),
    updatedAt: authTimestamp('updated_at').$onUpdate(() => new Date()),
  },
  (t) => [index('account_user_id').on(t.userId)],
);

/** One-time codes (emailOTP keeps them here, identifier `email-otp-<email>`) and other tokens. */
export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: authTimestamp('created_at'),
    updatedAt: authTimestamp('updated_at').$onUpdate(() => new Date()),
  },
  (t) => [index('verification_identifier').on(t.identifier)],
);

/**
 * Invite codes that allow signing up (login needs none). `code` is stored in the normalized form
 * of `normalizeInviteCode` (upper case, no separators). A code is usable while
 * `used_count < max_uses` and it has not expired. Created by hand with `wrangler d1 execute` for
 * now (docs/tech-stack.md 7.3).
 */
export const inviteCodes = sqliteTable('invite_codes', {
  code: text('code').primaryKey(),
  /** The user who created the code; null for codes made by hand. */
  createdBy: text('created_by'),
  note: text('note'),
  maxUses: integer('max_uses').notNull().default(1),
  usedCount: integer('used_count').notNull().default(0),
  /** UTC ms; null = never expires. */
  expiresAt: integer('expires_at'),
  createdAt: integer('created_at').notNull(),
});

/**
 * A user's Cloud photo: every field of `SyncPhotoRow`, plus the blob and the public columns.
 *
 * `id` is the id the app generated (UUIDv7) and is the primary key, because the public image
 * route addresses a photo by id alone. Writers must therefore make an upsert conflict on `id`
 * fail for another owner (`... DO UPDATE ... WHERE cloud_photos.owner_id = excluded.owner_id`),
 * otherwise a client could overwrite someone else's photo by sending its id.
 *
 * The `pub_*` columns are derived with `computePublicFields` of @hereandthen/core (see
 * `src/db/public-columns.ts`) every time the photo row or its owner's privacy zones change, and
 * the public routes check again when they serve. Only `pub_visible = 1` rows are ever public.
 */
export const cloudPhotos = sqliteTable(
  'cloud_photos',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),

    // Read from the original.
    lat: real('lat'),
    lng: real('lng'),
    headingDeg: real('heading_deg'),
    takenAt: integer('taken_at'),
    takenOffsetMin: integer('taken_offset_min'),
    make: text('make'),
    model: text('model'),
    focalLengthMm: real('focal_length_mm'),
    width: integer('width'),
    height: integer('height'),
    orientation: integer('orientation'),
    // User corrections.
    correctedLat: real('corrected_lat'),
    correctedLng: real('corrected_lng'),
    correctedHeadingDeg: real('corrected_heading_deg'),
    correctedPlaceName: text('corrected_place_name'),
    headingReviewed: integer('heading_reviewed', { mode: 'boolean' }).notNull().default(false),
    // Storage and the copy.
    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull(),
    replicaState: text('replica_state', { enum: REPLICA_STATES }).notNull().default('none'),
    replicaQuality: text('replica_quality', { enum: REPLICA_QUALITIES }),
    replicaBytes: integer('replica_bytes'),
    // What the owner chose on the publish page; null = never published.
    publicLocation: text('public_location', { enum: PUBLIC_LOCATIONS }),
    publicHeading: integer('public_heading', { mode: 'boolean' }),
    publicTime: text('public_time', { enum: PUBLIC_TIMES }),
    publicDevice: integer('public_device', { mode: 'boolean' }),
    publicSize: text('public_size', { enum: PUBLIC_SIZES }),
    publishedAt: integer('published_at'),
    // Sync (the client's clock; last write wins).
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),

    /** Key of the replica in the `PHOTOS` bucket: `<owner id>/<photo id>`; null until uploaded. */
    blobKey: text('blob_key'),

    // Derived by `computePublicFields`; all null / 0 unless `pub_visible`.
    pubVisible: integer('pub_visible', { mode: 'boolean' }).notNull().default(false),
    pubLat: real('pub_lat'),
    pubLng: real('pub_lng'),
    pubApprox: integer('pub_approx', { mode: 'boolean' }).notNull().default(false),
    pubHeadingDeg: real('pub_heading_deg'),
    pubTakenAt: integer('pub_taken_at'),
    pubTakenOffsetMin: integer('pub_taken_offset_min'),
    /** `YYYY-MM-DD`, the photo's local day. */
    pubTakenDate: text('pub_taken_date'),
    pubMake: text('pub_make'),
    pubModel: text('pub_model'),
    pubFocalLengthMm: real('pub_focal_length_mm'),

    /** Position in the change log of the server; the pull cursor. See `src/db/seq.ts`. */
    serverSeq: integer('server_seq').notNull(),
  },
  (t) => [
    // Viewport query of the public map: visible rows inside a latitude / longitude box.
    index('cloud_photos_public_box').on(t.pubVisible, t.pubLat, t.pubLng),
    // Pull: this owner's rows after a cursor.
    index('cloud_photos_owner_seq').on(t.ownerId, t.serverSeq),
  ],
);

/** A user's privacy zones, synced from the app. Also used by the Worker to exclude photos. */
export const privacyZones = sqliteTable(
  'privacy_zones',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: PRIVACY_ZONE_KINDS }).notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    radiusM: real('radius_m').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
    serverSeq: integer('server_seq').notNull(),
  },
  (t) => [index('privacy_zones_owner_seq').on(t.ownerId, t.serverSeq)],
);

/**
 * Counters. One row, `server_seq`, is the last sequence number handed out. D1 runs the statements
 * of a `batch()` in one transaction and has a single writer, so bumping the counter and writing
 * the rows that use its value in the same batch gives every write a unique, increasing number
 * in commit order (`src/db/seq.ts`).
 */
export const syncCounter = sqliteTable(
  'sync_counter',
  {
    name: text('name').notNull(),
    value: integer('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.name] })],
);

export type UserRow = typeof user.$inferSelect;
export type SessionRow = typeof session.$inferSelect;
export type CloudPhotoRow = typeof cloudPhotos.$inferSelect;
export type NewCloudPhoto = typeof cloudPhotos.$inferInsert;
export type PrivacyZoneRow = typeof privacyZones.$inferSelect;
export type NewPrivacyZone = typeof privacyZones.$inferInsert;
export type InviteCodeRow = typeof inviteCodes.$inferSelect;

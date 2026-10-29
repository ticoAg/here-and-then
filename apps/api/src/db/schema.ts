import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { STOP_PROVIDERS } from '@hereandthen/blog-schema';
import {
  FAVORITE_KINDS,
  PLACE_PROVIDERS,
  PRIVACY_ZONE_KINDS,
  PUBLIC_LOCATIONS,
  PUBLIC_SIZES,
  PUBLIC_TIMES,
  REPLICA_QUALITIES,
  REPLICA_STATES,
  STORAGE_STATES,
  type BlogTripSummary,
  type SyncBlogDoc,
} from '@hereandthen/core';

// D1 schema of the Cloud backend (docs/tech-stack.md 3.8, 7.3 and, for the M4 tables, 7.4). Migrations are generated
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
 * A user's blog (M4, docs/tech-stack.md 7.4): every field of `SyncBlogRow`, plus the server's
 * columns. Like `cloud_photos`, `id` is the app's UUIDv7 and the primary key, so writers must make
 * an upsert conflict on `id` fail for another owner.
 *
 * What the public gets is never the stored `doc`: the routes build the public version when they
 * serve (`toPublicDoc` of blog-schema, with the photos that are public right now and the owner's
 * current privacy zones). The `pub_*` columns and `blog_stops` are prefilters for lists and the
 * map, recomputed when the blog, its owner's zones or the visibility of a photo change; routes
 * check again before they send anything.
 */
export const blogs = sqliteTable(
  'blogs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),

    title: text('title').notNull(),
    coverPhotoId: text('cover_photo_id'),
    tripSummary: text('trip_summary', { mode: 'json' }).$type<BlogTripSummary>().notNull(),
    /** The author's full document (validated with `validateDoc` before it is stored). */
    doc: text('doc', { mode: 'json' }).$type<SyncBlogDoc>().notNull(),
    generatedAt: integer('generated_at'),

    storageState: text('storage_state', { enum: STORAGE_STATES }).notNull(),
    // What the owner chose on the blog's publish page; null = never published.
    publicLocation: text('public_location', { enum: PUBLIC_LOCATIONS }),
    publicHeading: integer('public_heading', { mode: 'boolean' }),
    publicTime: text('public_time', { enum: PUBLIC_TIMES }),
    publicDevice: integer('public_device', { mode: 'boolean' }),
    publicSize: text('public_size', { enum: PUBLIC_SIZES }),
    publishedAt: integer('published_at'),
    // Sync (the client's clock; last write wins).
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),

    // Prefilter columns, derived on write; all null / false unless `pub_visible`.
    /** `storage_state = cloudPublic`, not deleted. The routes still re-derive what they show. */
    pubVisible: integer('pub_visible', { mode: 'boolean' }).notNull().default(false),
    /** Box around the public stops (after the privacy zones dropped some); null = no stops. */
    pubMinLat: real('pub_min_lat'),
    pubMinLng: real('pub_min_lng'),
    pubMaxLat: real('pub_max_lat'),
    pubMaxLng: real('pub_max_lng'),
    /** `published_at`, copied so the newest-first list is one index. */
    pubPublishedAt: integer('pub_published_at'),

    /** Position in the change log of the server; the pull cursor. See `src/db/seq.ts`. */
    serverSeq: integer('server_seq').notNull(),
  },
  (t) => [
    // Pull: this owner's rows after a cursor.
    index('blogs_owner_seq').on(t.ownerId, t.serverSeq),
    // Newest public blogs, for the lists and the viewport query's candidates.
    index('blogs_public_published').on(t.pubVisible, t.pubPublishedAt),
    // Viewport query: public blogs whose box meets the area.
    index('blogs_public_box').on(t.pubVisible, t.pubMinLat, t.pubMaxLat),
    // An author's public blogs (the profile).
    index('blogs_owner_public').on(t.ownerId, t.pubVisible, t.pubPublishedAt),
  ],
);

/**
 * The route of a public blog: its public stops in order (`extractStops(toPublicDoc(...))`).
 * Rewritten together with the blog's `pub_*` columns; empty for a blog that is not public. The
 * place page's 「经过这里的路线」 and the map's route tab read it. Custom places and points are
 * stored with the approximated position the public document has.
 */
export const blogStops = sqliteTable(
  'blog_stops',
  {
    blogId: text('blog_id')
      .notNull()
      .references(() => blogs.id, { onDelete: 'cascade' }),
    /** Order in the route, from 0. */
    ord: integer('ord').notNull(),
    day: integer('day').notNull(),
    provider: text('provider', { enum: STOP_PROVIDERS }).notNull(),
    providerId: text('provider_id').notNull(),
    name: text('name').notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    kind: text('kind'),
    onSite: integer('on_site', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.blogId, t.ord] }),
    // Routes through a place.
    index('blog_stops_place').on(t.provider, t.providerId),
  ],
);

/** A user's favorite place or blog. `target` is a blog id, or `placeTarget()` (`osm:node/123`). */
export const favorites = sqliteTable(
  'favorites',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: FAVORITE_KINDS }).notNull(),
    target: text('target').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.target] }),
    // Counts per target.
    index('favorites_target').on(t.kind, t.target),
    // A user's list, newest first.
    index('favorites_user_created').on(t.userId, t.createdAt),
  ],
);

/** `follower_id` follows `followee_id`. */
export const follows = sqliteTable(
  'follows',
  {
    followerId: text('follower_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    followeeId: text('followee_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followeeId] }),
    index('follows_followee').on(t.followeeId),
  ],
);

/**
 * A comment on a public blog: plain text of at most `COMMENT_MAX_LENGTH` characters. The author
 * of the comment and the owner of the blog can delete it (a soft delete: `deleted_at`). No
 * moderation in M4 (friends only).
 */
export const comments = sqliteTable(
  'comments',
  {
    id: text('id').primaryKey(),
    blogId: text('blog_id')
      .notNull()
      .references(() => blogs.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: integer('created_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    index('comments_blog_created').on(t.blogId, t.createdAt),
    index('comments_author').on(t.authorId),
  ],
);

/**
 * A cache of places the server knows by name: the stops of blogs that were pushed (an `osm` card
 * carries its name and position) and places that were looked up through the POI proxy. The place
 * page reads its title and position here and finds the places near it. Not authoritative:
 * a row is overwritten by newer information, and the page works from `lat` / `lng` hints when a
 * place has no row yet.
 */
export const places = sqliteTable(
  'places',
  {
    provider: text('provider', { enum: PLACE_PROVIDERS }).notNull(),
    providerId: text('provider_id').notNull(),
    /** BCP 47 tag to name, for example `{"en":"Broken Bridge","zh-Hans":"断桥"}`. */
    names: text('names', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    kind: text('kind'),
    /** Secondary line: street, district or city. */
    subtitle: text('subtitle'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerId] }),
    // Nearby places: a bounding-box query.
    index('places_lat_lng').on(t.lat, t.lng),
  ],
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
export type BlogRow = typeof blogs.$inferSelect;
export type NewBlog = typeof blogs.$inferInsert;
export type BlogStopRow = typeof blogStops.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type PlaceRow = typeof places.$inferSelect;
export type PrivacyZoneRow = typeof privacyZones.$inferSelect;
export type NewPrivacyZone = typeof privacyZones.$inferInsert;
export type InviteCodeRow = typeof inviteCodes.$inferSelect;

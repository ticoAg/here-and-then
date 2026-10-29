import type { PrivacyZone, SyncBlogRow } from '@hereandthen/core';
import type { BlogStop } from '@hereandthen/blog-schema';
import type { BatchItem } from 'drizzle-orm/batch';
import { and, eq, getTableColumns, inArray, isNull, or, sql } from 'drizzle-orm';

import {
  blogStops,
  blogs,
  bumpServerSeq,
  currentServerSeq,
  places,
  type BlogRow,
  type Db,
} from '../db';
import { toSyncBlog } from './convert';
import { deriveBlog, readStoredDoc, HIDDEN_COLUMNS, type DerivedBlog } from './derive';

// Writes of the blog tables: the blog row with its `server_seq`, the prefilter columns, the public
// route (`blog_stops`) and the places its stops name (`places`). Statements are built here and run
// by the caller in one `db.batch`, so a blog and its route change together.

/** Bound parameters per statement are limited to 100 in D1; a stop row has 10 columns. */
const STOPS_PER_STATEMENT = 9;
const LOOKUP_CHUNK = 80;

type Statement = BatchItem<'sqlite'>;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function excludedColumns(skip: readonly string[]): Record<string, ReturnType<typeof sql.raw>> {
  const set: Record<string, ReturnType<typeof sql.raw>> = {};
  for (const [key, column] of Object.entries(getTableColumns(blogs))) {
    if (!skip.includes(key)) set[key] = sql.raw(`excluded."${column.name}"`);
  }
  return set;
}

const stopValues = (blogId: string, s: BlogStop) => ({
  blogId,
  ord: s.ord,
  day: s.day,
  provider: s.provider,
  providerId: s.providerId,
  name: s.name,
  lat: s.lat,
  lng: s.lng,
  kind: s.kind,
  onSite: s.onSite,
});

/** The `und` (undetermined) language tag names a place whose language the author's blog does not say. */
const UNDETERMINED = 'und';

const onlyUndetermined = (names: Record<string, string>): boolean => {
  const keys = Object.keys(names);
  return keys.length === 0 || (keys.length === 1 && keys[0] === UNDETERMINED);
};

/**
 * The `places` rows the public stops of a blog call for. A place the server does not know yet is
 * added with the name and position of the card; a row made by an earlier blog (names only in
 * `und`) is refreshed; a row that has real names (the POI proxy filled it) is left alone.
 */
export async function placeStatements(
  db: Db,
  stops: readonly BlogStop[],
  now: number,
): Promise<Statement[]> {
  const byId = new Map<string, BlogStop>();
  for (const s of stops)
    if (s.provider === 'osm' && !byId.has(s.providerId)) byId.set(s.providerId, s);
  if (byId.size === 0) return [];
  const existing = new Map<string, Record<string, string>>();
  for (const part of chunks([...byId.keys()], LOOKUP_CHUNK)) {
    const rows = await db
      .select({ providerId: places.providerId, names: places.names })
      .from(places)
      .where(and(eq(places.provider, 'osm'), inArray(places.providerId, part)));
    for (const r of rows) existing.set(r.providerId, r.names);
  }
  const out: Statement[] = [];
  for (const [providerId, s] of byId) {
    const names = { [UNDETERMINED]: s.name };
    const known = existing.get(providerId);
    if (known === undefined) {
      out.push(
        db
          .insert(places)
          .values({
            provider: 'osm',
            providerId,
            names,
            lat: s.lat,
            lng: s.lng,
            kind: s.kind,
            subtitle: null,
            updatedAt: now,
          })
          .onConflictDoNothing(),
      );
    } else if (onlyUndetermined(known)) {
      out.push(
        db
          .update(places)
          .set({ names, lat: s.lat, lng: s.lng, kind: s.kind, updatedAt: now })
          .where(and(eq(places.provider, 'osm'), eq(places.providerId, providerId))),
      );
    }
  }
  return out;
}

/**
 * The statements that store a pushed blog (already judged: owner checked, last write wins applied):
 * the next `server_seq`, the row (an id that belongs to someone else is never overwritten), and the
 * public route replaced by `derived.stops`.
 */
export function blogWriteStatements(
  db: Db,
  ownerId: string,
  row: SyncBlogRow,
  derived: DerivedBlog,
  extra: readonly Statement[] = [],
): Statement[] {
  const out: Statement[] = [
    bumpServerSeq(db),
    db
      .insert(blogs)
      .values({
        ...row,
        doc: row.doc,
        ownerId,
        ...derived.columns,
        serverSeq: currentServerSeq,
      })
      .onConflictDoUpdate({
        target: blogs.id,
        set: excludedColumns(['id', 'ownerId']),
        setWhere: eq(blogs.ownerId, ownerId),
      }),
    db.delete(blogStops).where(eq(blogStops.blogId, row.id)),
  ];
  for (const part of chunks(derived.stops, STOPS_PER_STATEMENT)) {
    out.push(db.insert(blogStops).values(part.map((s) => stopValues(row.id, s))));
  }
  out.push(...extra);
  return out;
}

/** Rounds of `recomputeBlogColumns` on rows that a push changed under it. */
const RECOMPUTE_ROUNDS = 3;

const sameColumns = (a: BlogRow, b: ReturnType<typeof deriveBlog>['columns']): boolean =>
  a.pubVisible === b.pubVisible &&
  a.pubMinLat === b.pubMinLat &&
  a.pubMinLng === b.pubMinLng &&
  a.pubMaxLat === b.pubMaxLat &&
  a.pubMaxLng === b.pubMaxLng &&
  a.pubPublishedAt === b.pubPublishedAt;

/**
 * Derives the prefilter columns and the public route of all the owner's public blogs again after
 * their privacy zones changed (a zone that now covers a stop takes it off the route, a deleted
 * zone puts it back). No `server_seq` is spent: these columns are not part of the wire row.
 *
 * Each write is guarded by the `server_seq` of the row it was computed from: a push that lands
 * meanwhile derived its own columns from the zones as they were when it read them, and must not
 * be overwritten with columns of the older row (nor must its route). A blog that lost the race is
 * read again; after `RECOMPUTE_ROUNDS` rounds it is left to the write that won. Returns how many
 * blogs were rewritten.
 */
export async function recomputeBlogColumns(
  db: Db,
  ownerId: string,
  zones: readonly PrivacyZone[],
): Promise<number> {
  let pending = await db
    .select()
    .from(blogs)
    .where(
      and(
        eq(blogs.ownerId, ownerId),
        or(eq(blogs.pubVisible, true), eq(blogs.storageState, 'cloudPublic')),
        isNull(blogs.deletedAt),
      ),
    );
  let written = 0;
  for (let round = 0; round < RECOMPUTE_ROUNDS && pending.length > 0; round++) {
    const lost: string[] = [];
    for (const row of pending) {
      const doc = readStoredDoc(row.doc);
      const derived = doc
        ? deriveBlog(toSyncBlog(row), doc, zones)
        : { columns: HIDDEN_COLUMNS, stops: [] };
      const guard = and(eq(blogs.id, row.id), eq(blogs.serverSeq, row.serverSeq));
      const stillThere = sql`EXISTS (SELECT 1 FROM ${blogs} WHERE ${guard})`;
      const statements: Statement[] = [
        db.update(blogs).set(derived.columns).where(guard).returning({ id: blogs.id }),
        db.delete(blogStops).where(and(eq(blogStops.blogId, row.id), stillThere)),
        ...derived.stops.map((s) =>
          db.insert(blogStops).select(
            db
              .select({
                blogId: sql<string>`${row.id}`.as('blog_id'),
                ord: sql<number>`${s.ord}`.as('ord'),
                day: sql<number>`${s.day}`.as('day'),
                provider: sql<string>`${s.provider}`.as('provider'),
                providerId: sql<string>`${s.providerId}`.as('provider_id'),
                name: sql<string>`${s.name}`.as('name'),
                lat: sql<number>`${s.lat}`.as('lat'),
                lng: sql<number>`${s.lng}`.as('lng'),
                kind: sql<string | null>`${s.kind}`.as('kind'),
                onSite: sql<boolean>`${s.onSite ? 1 : 0}`.as('on_site'),
              })
              .from(blogs)
              .where(guard),
          ),
        ),
      ];
      const results = (await db.batch(statements as [Statement, ...Statement[]])) as unknown[];
      if ((results[0] as { id: string }[]).length > 0)
        written += sameColumns(row, derived.columns) ? 0 : 1;
      else lost.push(row.id);
    }
    pending = [];
    for (const ids of chunks(lost, LOOKUP_CHUNK)) {
      pending.push(...(await db.select().from(blogs).where(inArray(blogs.id, ids))));
    }
  }
  return written;
}

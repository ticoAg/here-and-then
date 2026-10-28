import {
  buildSearchColumns,
  haversineMeters,
  ftsPrefixQuery,
  likePatterns,
  rankPoiMatches,
  type LatLng,
  type PoiMatch,
} from '@hereandthen/core';
import { and, between, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { chunked, type SyncSqliteDb } from './db-types';
import { photoRecords, pois, type Poi, type PoiProviderKind } from './schema';

// Writing and finding places (docs/tech-stack.md 3.2 and 3.4). Every write goes through
// `upsertPois` or `createCustomPoi`, which compute the search columns, so `pois_fts` (kept in sync
// by triggers) always has what the local search needs.
//
// The helpers are async because they read their own results. They work with the synchronous
// expo-sqlite driver on the device (awaiting a synchronous query is fine) and with the proxy
// driver of the tests.

/** A place as the provider describes it, before it gets a local id. */
export type PoiInput = {
  provider: PoiProviderKind;
  providerId: string;
  lat: number;
  lng: number;
  /** BCP 47 tag to name. Merged into the names already cached for the same place. */
  names: Record<string, string>;
  type?: string | null;
  subtitle?: string | null;
};

export type UpsertPoisOptions = {
  now: number;
  /** A fresh row id (UUIDv7); only called for places not cached yet. */
  newId: () => string;
};

/** Rows per INSERT: 17 bound values per row stays well below 999 variables. */
const UPSERT_CHUNK = 40;

/**
 * Caches provider results: inserts places not known yet and refreshes the ones that are (matched
 * by `provider` + `providerId`). A refresh overwrites coordinates, type and subtitle, adds the
 * names of languages the cache did not have (never drops one), recomputes the search columns,
 * sets `cachedAt` and revives a soft-deleted row. `lastUsedAt` is kept. Returns the rows in the
 * order of `inputs` (duplicates in `inputs` return the same row).
 */
export async function upsertPois(
  db: SyncSqliteDb,
  inputs: readonly PoiInput[],
  options: UpsertPoisOptions,
): Promise<Poi[]> {
  const unique = new Map<string, PoiInput>();
  for (const input of inputs) {
    const key = `${input.provider}\n${input.providerId}`;
    const earlier = unique.get(key);
    unique.set(key, earlier ? { ...input, names: { ...earlier.names, ...input.names } } : input);
  }
  const saved = new Map<string, Poi>();
  for (const chunk of chunked([...unique.values()], UPSERT_CHUNK)) {
    const byProvider = (['osm', 'custom'] as const).flatMap((provider) => {
      const ids = chunk.filter((c) => c.provider === provider).map((c) => c.providerId);
      return ids.length ? [and(eq(pois.provider, provider), inArray(pois.providerId, ids))] : [];
    });
    const existing = await db
      .select()
      .from(pois)
      .where(or(...byProvider));
    const known = new Map(existing.map((p) => [`${p.provider}\n${p.providerId}`, p]));
    const rows = chunk.map((input) => {
      const old = known.get(`${input.provider}\n${input.providerId}`);
      const names = { ...old?.names, ...input.names };
      return {
        id: old?.id ?? options.newId(),
        provider: input.provider,
        providerId: input.providerId,
        lat: input.lat,
        lng: input.lng,
        type: input.type ?? null,
        names,
        subtitle: input.subtitle ?? null,
        ...buildSearchColumns(names),
        cachedAt: input.provider === 'osm' ? options.now : null,
        updatedAt: options.now,
        deletedAt: null,
      };
    });
    const written = await db
      .insert(pois)
      .values(rows)
      .onConflictDoUpdate({
        target: [pois.provider, pois.providerId],
        set: {
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          type: sql`excluded.type`,
          names: sql`excluded.names`,
          subtitle: sql`excluded.subtitle`,
          searchText: sql`excluded.search_text`,
          searchPinyin: sql`excluded.search_pinyin`,
          searchInitials: sql`excluded.search_initials`,
          searchKana: sql`excluded.search_kana`,
          searchRomaji: sql`excluded.search_romaji`,
          cachedAt: sql`excluded.cached_at`,
          updatedAt: sql`excluded.updated_at`,
          deletedAt: sql`NULL`,
        },
      })
      .returning();
    for (const p of written) saved.set(`${p.provider}\n${p.providerId}`, p);
  }
  return inputs.map((i) => saved.get(`${i.provider}\n${i.providerId}`)!);
}

export type CustomPoiInput = {
  /** Becomes `pois.id` and `providerId`. */
  id: string;
  name: string;
  /** Language tag the name is filed under, normally the UI language. */
  lang: string;
  lat: number;
  lng: number;
  now: number;
};

/** Creates a user-defined place (provider `custom`), already marked as used. */
export async function createCustomPoi(db: SyncSqliteDb, input: CustomPoiInput): Promise<Poi> {
  const name = input.name.trim();
  if (name === '') throw new RangeError('A custom place needs a name.');
  const names = { [input.lang]: name };
  const [row] = await db
    .insert(pois)
    .values({
      id: input.id,
      provider: 'custom',
      providerId: input.id,
      lat: input.lat,
      lng: input.lng,
      type: null,
      names,
      subtitle: null,
      ...buildSearchColumns(names),
      cachedAt: null,
      lastUsedAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  return row!;
}

/** Records that the user linked something to this place, so cached places rank by use. */
export async function markPoiUsed(db: SyncSqliteDb, id: string, now: number): Promise<void> {
  await db.update(pois).set({ lastUsedAt: now, updatedAt: now }).where(eq(pois.id, id));
}

/** One place by local id (includes soft-deleted rows, which a record may still point to). */
export function poiByIdQuery(db: SyncSqliteDb, id: string) {
  return db.select().from(pois).where(eq(pois.id, id)).limit(1);
}

/**
 * Sets, changes or clears the place of one photo (`poiId` null clears it). It writes the index
 * only. A user's choice is `manual`; clearing also stores `manual`, so automatic matching does not
 * bring the place back. `auto` is for the matcher.
 */
export async function setPhotoPoi(
  db: SyncSqliteDb,
  args: { photoId: string; poiId: string | null; source: 'auto' | 'manual'; now: number },
): Promise<void> {
  await db
    .update(photoRecords)
    .set({ poiId: args.poiId, poiSource: args.source, updatedAt: args.now })
    .where(and(eq(photoRecords.id, args.photoId), isNull(photoRecords.deletedAt)));
}

/** Places the user linked something to, most recent first (the picker's list without a position). */
export function recentlyUsedPoisQuery(db: SyncSqliteDb, limit = 20) {
  return db
    .select()
    .from(pois)
    .where(and(isNull(pois.deletedAt), isNotNull(pois.lastUsedAt)))
    .orderBy(desc(pois.lastUsedAt))
    .limit(limit);
}

export type PoiWithDistance = { poi: Poi; distanceM: number | null };

const METERS_PER_DEGREE_LAT = 111_320;

/** Most rows a bounding-box read returns before distances are computed. */
const BBOX_LIMIT = 800;

/**
 * Cached places within `radiusM` of a point, nearest first. A bounding box over the
 * `pois_lat_lng` index narrows the rows, then the great-circle distance decides.
 */
export async function nearbyPois(
  db: SyncSqliteDb,
  center: LatLng,
  radiusM: number,
  limit = 50,
): Promise<PoiWithDistance[]> {
  const dLat = radiusM / METERS_PER_DEGREE_LAT;
  const dLng =
    radiusM / (METERS_PER_DEGREE_LAT * Math.max(0.01, Math.cos((center.lat * Math.PI) / 180)));
  const rows = await db
    .select()
    .from(pois)
    .where(
      and(
        isNull(pois.deletedAt),
        between(pois.lat, center.lat - dLat, center.lat + dLat),
        between(pois.lng, center.lng - dLng, center.lng + dLng),
      ),
    )
    .limit(BBOX_LIMIT);
  return rows
    .map((poi) => ({ poi, distanceM: haversineMeters(center, poi) }))
    .filter((r) => r.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, limit);
}

/**
 * Candidate rows for a typed query, over-selected on purpose (the scoring in JS decides): an FTS5
 * prefix match on any search column, or an ordered-subsequence / substring `LIKE` on the name,
 * the initials, the pinyin, the romaji or the kana. Most recently used first.
 */
export function poiSearchCandidatesQuery(db: SyncSqliteDb, query: string, limit = 400) {
  const like = likePatterns(query);
  const fts = ftsPrefixQuery(query);
  const conditions = [];
  if (fts) {
    conditions.push(sql`${pois.id} IN (SELECT poi_id FROM pois_fts WHERE pois_fts MATCH ${fts})`);
  }
  if (like) {
    conditions.push(sql`${pois.searchText} LIKE ${like.subsequence} ESCAPE '\\'`);
    conditions.push(sql`${pois.searchPinyin} LIKE ${like.compactContains} ESCAPE '\\'`);
    conditions.push(sql`${pois.searchRomaji} LIKE ${like.compactContains} ESCAPE '\\'`);
    conditions.push(sql`${pois.searchKana} LIKE ${like.kanaContains} ESCAPE '\\'`);
    if (like.initialsSubsequence) {
      conditions.push(sql`${pois.searchInitials} LIKE ${like.initialsSubsequence} ESCAPE '\\'`);
    }
  }
  return db
    .select()
    .from(pois)
    .where(and(isNull(pois.deletedAt), conditions.length ? or(...conditions) : sql`0`))
    .orderBy(desc(pois.lastUsedAt))
    .limit(limit);
}

export type PoiSearchHit = { poi: Poi; match: PoiMatch; distanceM: number | null };

/**
 * Searches the cached and custom places: pinyin initials (`nnh`), pinyin, hiragana / katakana and
 * romaji, name prefix and substring, and ordered subsequences (`洛场` finds 洛绒牛场). Ranked by
 * match quality, then by distance from `near` (when given), then by recent use.
 */
export async function searchPois(
  db: SyncSqliteDb,
  query: string,
  options: { near?: LatLng | null; limit?: number } = {},
): Promise<PoiSearchHit[]> {
  const candidates = await poiSearchCandidatesQuery(db, query);
  const near = options.near ?? null;
  return rankPoiMatches(query, candidates, (poi) => ({
    doc: poi,
    distanceM: near ? haversineMeters(near, poi) : null,
  }))
    .slice(0, options.limit ?? 30)
    .map(({ item, match, distanceM }) => ({ poi: item, match, distanceM }));
}

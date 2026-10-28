import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { chunked, SQL_IN_CHUNK, type SyncSqliteDb } from './db-types';
import { effectiveHeadingSql, effectiveLatSql, effectiveLngSql, hasLocationSql } from './effective';
import {
  photoRecords,
  scanRuns,
  sources,
  type AccessState,
  type ScanKind,
  type SourceStatus,
} from './schema';

// Query helpers shared by the map, gallery, detail and sources screens. They build drizzle
// queries; the caller decides how to run them (`.all()`, `useLiveQuery(...)`).
//
// They take the synchronous driver (expo-sqlite) rather than being generic over sync and async:
// with a generic driver drizzle's types collapse for queries chained past `where`, and the result
// can no longer be passed to `useLiveQuery`. Tests build SQL with a proxy driver and cast it.

const c = photoRecords;

/** WGS-84 box. `west > east` means the box crosses the antimeridian. */
export type Bbox = { south: number; west: number; north: number; east: number };

export type HeadingFilter = 'any' | 'known' | 'unknown';
export type LocationFilter = 'any' | 'known' | 'unknown';

export type PhotoFilter = {
  /** Original states to include. Default: all of them, since the index is kept for deleted or unreadable originals. */
  statuses?: readonly SourceStatus[];
  /** Effective heading known or unknown. Default: any. */
  heading?: HeadingFilter;
  /** Effective position known or unknown. Default: any (`photosInBboxQuery` always needs one). */
  location?: LocationFilter;
  /** One source (`sources.id`). */
  dataSourceId?: string;
};

function filterConditions(f: PhotoFilter) {
  return [
    isNull(c.deletedAt),
    f.statuses
      ? f.statuses.length > 0
        ? inArray(c.sourceStatus, [...f.statuses])
        : sql`0`
      : undefined,
    f.heading === 'known' ? sql`${effectiveHeadingSql} IS NOT NULL` : undefined,
    f.heading === 'unknown' ? sql`${effectiveHeadingSql} IS NULL` : undefined,
    f.location === 'known' ? hasLocationSql : undefined,
    f.location === 'unknown' ? sql`NOT (${hasLocationSql})` : undefined,
    f.dataSourceId ? eq(c.dataSourceId, f.dataSourceId) : undefined,
  ];
}

/** Columns every list query returns: identity, status, time and the effective values. */
function listColumns() {
  return {
    id: c.id,
    dataSourceId: c.dataSourceId,
    sourceKind: c.sourceKind,
    sourceId: c.sourceId,
    sourceStatus: c.sourceStatus,
    takenAt: c.takenAt,
    takenOffsetMin: c.takenOffsetMin,
    width: c.width,
    height: c.height,
    orientation: c.orientation,
    /** Effective position (correction, else original). Null when unknown. */
    lat: effectiveLatSql,
    lng: effectiveLngSql,
    /** Effective heading in degrees clockwise from north. Null when unknown. */
    headingDeg: effectiveHeadingSql,
    placeName: c.correctedPlaceName,
  };
}

/**
 * Photos filtered by `PhotoFilter`, newest first. For the gallery and timeline.
 * There is no paging argument: drizzle's types do not allow `limit` after `orderBy` on a query
 * built for either SQLite driver, so slice the result (or use a FlashList over all of it).
 */
export function photoListQuery(db: SyncSqliteDb, filter: PhotoFilter = {}) {
  return db
    .select(listColumns())
    .from(c)
    .where(and(...filterConditions(filter)))
    .orderBy(desc(c.takenAt), desc(c.id));
}

/** Photos with a position inside `bbox` (effective position), newest first. For the map. */
export function photosInBboxQuery(
  db: SyncSqliteDb,
  bbox: Bbox,
  filter: Omit<PhotoFilter, 'location'> = {},
) {
  const lngInside =
    bbox.west <= bbox.east
      ? and(gte(effectiveLngSql, bbox.west), lte(effectiveLngSql, bbox.east))
      : or(gte(effectiveLngSql, bbox.west), lte(effectiveLngSql, bbox.east));
  return db
    .select(listColumns())
    .from(c)
    .where(
      and(
        ...filterConditions({ ...filter, location: 'known' }),
        gte(effectiveLatSql, bbox.south),
        lte(effectiveLatSql, bbox.north),
        lngInside,
      ),
    )
    .orderBy(desc(c.takenAt), desc(c.id));
}

/** One photo with every stored column plus the effective values under `effective*`. For the detail and fix screens. */
export function photoByIdQuery(db: SyncSqliteDb, id: string) {
  return db
    .select({
      ...getTableColumns(c),
      effectiveLat: effectiveLatSql,
      effectiveLng: effectiveLngSql,
      effectiveHeadingDeg: effectiveHeadingSql,
    })
    .from(c)
    .where(and(eq(c.id, id), isNull(c.deletedAt)))
    .limit(1);
}

export type SourceCounts = {
  /** All non-deleted records of the source, whatever the state of the original. */
  total: number;
  available: number;
  cloudOnly: number;
  /** Source file deleted; the record is kept. */
  missing: number;
  /** Access revoked; the record is kept. */
  noAccess: number;
};

/** Record counts grouped by source and original state. Fold the rows with `summarizeSourceCounts`. */
export function sourceCountsQuery(db: SyncSqliteDb) {
  return db
    .select({ dataSourceId: c.dataSourceId, status: c.sourceStatus, n: count() })
    .from(c)
    .where(isNull(c.deletedAt))
    .groupBy(c.dataSourceId, c.sourceStatus);
}

export const emptySourceCounts = (): SourceCounts => ({
  total: 0,
  available: 0,
  cloudOnly: 0,
  missing: 0,
  noAccess: 0,
});

/** Per-source counts from `sourceCountsQuery` rows. Sources without photos are absent. */
export function summarizeSourceCounts(
  rows: readonly { dataSourceId: string; status: SourceStatus; n: number }[],
): Map<string, SourceCounts> {
  const out = new Map<string, SourceCounts>();
  for (const r of rows) {
    const s = out.get(r.dataSourceId) ?? emptySourceCounts();
    s[r.status] += r.n;
    s.total += r.n;
    out.set(r.dataSourceId, s);
  }
  return out;
}

/** Sum over all sources, for the overview card. */
export function totalSourceCounts(counts: Iterable<SourceCounts>): SourceCounts {
  const out = emptySourceCounts();
  for (const s of counts) {
    out.total += s.total;
    out.available += s.available;
    out.cloudOnly += s.cloudOnly;
    out.missing += s.missing;
    out.noAccess += s.noAccess;
  }
  return out;
}

// ---- scanner support -------------------------------------------------------------------------

/** Index entries of some ids in one source: what the scanner compares scan results with. */
export function existingPhotosQuery(
  db: SyncSqliteDb,
  args: { dataSourceId: string; sourceIds: readonly string[] },
) {
  return db
    .select({
      sourceId: c.sourceId,
      status: c.sourceStatus,
      lat: c.lat,
      lng: c.lng,
      headingDeg: c.headingDeg,
      takenAt: c.takenAt,
      takenOffsetMin: c.takenOffsetMin,
      make: c.make,
      model: c.model,
      focalLengthMm: c.focalLengthMm,
      width: c.width,
      height: c.height,
      orientation: c.orientation,
      fingerprint: c.fingerprint,
    })
    .from(c)
    .where(
      and(
        eq(c.dataSourceId, args.dataSourceId),
        isNull(c.deletedAt),
        inArray(c.sourceId, [...args.sourceIds]),
      ),
    );
}

/** Every non-deleted record of a source with its state. */
export function indexedPhotosQuery(db: SyncSqliteDb, dataSourceId: string) {
  return db
    .select({ sourceId: c.sourceId, status: c.sourceStatus })
    .from(c)
    .where(and(eq(c.dataSourceId, dataSourceId), isNull(c.deletedAt)));
}

/** `sourceId` to fingerprint for a source's records, so a folder scan can skip unchanged files. */
export function fingerprintsQuery(db: SyncSqliteDb, dataSourceId: string) {
  return db
    .select({ sourceId: c.sourceId, fingerprint: c.fingerprint })
    .from(c)
    .where(
      and(eq(c.dataSourceId, dataSourceId), isNull(c.deletedAt), sql`${c.fingerprint} IS NOT NULL`),
    );
}

/** Sets the original's state for some ids of one source. At most `SQL_IN_CHUNK` ids per query. */
export function setPhotoStatusQuery(
  db: SyncSqliteDb,
  args: { dataSourceId: string; sourceIds: readonly string[]; status: SourceStatus; now: number },
) {
  return db
    .update(c)
    .set({ sourceStatus: args.status, updatedAt: args.now })
    .where(
      and(
        eq(c.dataSourceId, args.dataSourceId),
        isNull(c.deletedAt),
        inArray(c.sourceId, [...args.sourceIds]),
      ),
    );
}

/** Runs `setPhotoStatusQuery` in chunks. Call inside a transaction. */
export function setPhotoStatus(
  db: SyncSqliteDb,
  args: { dataSourceId: string; sourceIds: readonly string[]; status: SourceStatus; now: number },
) {
  for (const sourceIds of chunked(args.sourceIds, SQL_IN_CHUNK)) {
    setPhotoStatusQuery(db, { ...args, sourceIds }).run();
  }
}

/**
 * Statements that move a source between `ok` and `revoked`. Revoking marks the source's
 * available photos `noAccess`; restoring turns `noAccess` back into `available`. The index is
 * never deleted. Run them in order inside a transaction; the next scan then settles which
 * originals are really gone.
 */
export function setSourceAccessQueries(
  db: SyncSqliteDb,
  args: { sourceId: string; access: AccessState; now: number },
) {
  const [from, to]: [SourceStatus, SourceStatus] =
    args.access === 'revoked' ? ['available', 'noAccess'] : ['noAccess', 'available'];
  return [
    db
      .update(sources)
      .set({ accessState: args.access, updatedAt: args.now })
      .where(eq(sources.id, args.sourceId)),
    db
      .update(c)
      .set({ sourceStatus: to, updatedAt: args.now })
      .where(and(eq(c.dataSourceId, args.sourceId), eq(c.sourceStatus, from), isNull(c.deletedAt))),
  ] as const;
}

export function setSourceAccess(
  db: SyncSqliteDb,
  args: { sourceId: string; access: AccessState; now: number },
) {
  for (const q of setSourceAccessQueries(db, args)) q.run();
}

// ---- scan history ----------------------------------------------------------------------------

export type NewScanRun = typeof scanRuns.$inferInsert;

export function insertScanRunQuery(db: SyncSqliteDb, run: NewScanRun) {
  return db.insert(scanRuns).values(run);
}

/** The latest successful scan, optionally of one kind: zero or one row. */
export function lastScanRunQuery(db: SyncSqliteDb, kind?: ScanKind) {
  const r = scanRuns;
  const latest = sql`(SELECT ${r.id} FROM ${r} WHERE ${r.status} = 'succeeded' ${
    kind ? sql`AND ${r.kind} = ${kind}` : sql``
  } ORDER BY ${r.finishedAt} DESC LIMIT 1)`;
  return db.select().from(r).where(eq(r.id, latest));
}

/** Keeps the newest `keep` scan runs; auto-scans would otherwise add a row per app launch forever. */
export function pruneScanRunsQuery(db: SyncSqliteDb, keep = 50) {
  const r = scanRuns;
  return db
    .delete(r)
    .where(
      sql`${r.id} NOT IN (SELECT ${r.id} FROM ${r} ORDER BY ${r.finishedAt} DESC LIMIT ${keep})`,
    );
}

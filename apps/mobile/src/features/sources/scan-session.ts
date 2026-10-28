import {
  addTally,
  createReconciler,
  emptyTally,
  type IndexedEntry,
  type IndexPort,
  type ScanTally,
} from '@hereandthen/core';
import {
  chunked,
  existingPhotosQuery,
  fingerprintsQuery,
  indexedPhotosQuery,
  ingestPhotos,
  insertScanRunQuery,
  pruneScanRunsQuery,
  setPhotoStatus,
  setSourceAccess,
  SQL_IN_CHUNK,
  sources,
  type ScanKind,
  type ScanTrigger,
  type SyncSqliteDb,
} from '@hereandthen/db';
import { eq } from 'drizzle-orm';

import type { Db } from '@/db';
import {
  isFolderAccessError,
  type MediaIndex,
  type PermissionState,
  type ScannedPhoto,
} from '@/platform/media-index';

import { listSources, type Source } from './sources-repo';

/**
 * One scan over all sources, written to the index. This is the only code that writes scanned
 * photos. It never touches the originals; photos that vanish are marked `missing`, never deleted.
 *
 * Per source:
 * - Album: incremental through the platform cursor (new and changed photos), then the list of
 *   current ids is diffed with the index to find deleted photos. A full scan (no cursor) is used
 *   the first time, and again when the permission level changed, because photos that became
 *   visible then are not reported by a cursor scan.
 * - Folder: always a walk of the whole tree. Files with an unchanged fingerprint are not read
 *   again; the ids it saw are diffed with the index the same way.
 * Both feed `createReconciler`, which counts added / removed / changed.
 */

export type ScanDeps = {
  db: Db;
  mediaIndex: MediaIndex;
  newId: () => string;
  now: () => number;
};

export type ScanProgress = {
  /** Source being read now. */
  source: Source | null;
  /** Photos delivered by the scanners so far. */
  processed: number;
  /** Photos expected in total when every source is read in full from a known size; else null. */
  total: number | null;
};

export type SessionOptions = {
  trigger: ScanTrigger;
  /** Scan these sources only (default: all). Used by the S1 benchmark. */
  onlyKinds?: readonly Source['kind'][];
  /** Ignore saved cursors and fingerprints. */
  forceFull?: boolean;
  /** The album permission seen by the last scan; a different level forces a full album scan. */
  albumPermissionSeen?: string | null;
  onProgress?: (progress: ScanProgress) => void;
  /** Called after each batch was written, for live counts. */
  onBatchWritten?: () => void;
};

export type ScanOutcome = {
  kind: ScanKind;
  tally: ScanTally;
  photos: number;
  batches: number;
  skipped: number;
  nativeMs: number;
  dbMs: number;
  totalMs: number;
  /** Album permission at the time of the scan; null if there is no album source. */
  albumPermission: PermissionState | null;
  /** Sources that were read. */
  sourcesScanned: number;
  /** Sources that could not be read because access is missing or was lost. */
  sourcesRevoked: number;
  /** Sources whose access was found to be lost during this scan. */
  revoked: string[];
};

class ScanSession {
  private tally = emptyTally();
  private photos = 0;
  private batches = 0;
  private skipped = 0;
  private nativeMs = 0;
  private dbMs = 0;
  /** Sum of photo counts known up front (album scans from scratch). */
  private knownTotal = 0;
  /** True once a source is read whose size is not known up front. */
  private totalUnknown = false;
  private sourcesScanned = 0;
  private sourcesRevoked = 0;
  private full = false;
  private albumPermission: PermissionState | null = null;
  private revoked: string[] = [];

  constructor(
    private readonly deps: ScanDeps,
    private readonly opts: SessionOptions,
  ) {}

  async run(): Promise<ScanOutcome> {
    const { db, mediaIndex, now } = this.deps;
    if (!mediaIndex.isSupported()) throw new ScanError('unsupported');
    const startedAt = now();

    let failure: unknown;
    try {
      const all = (await syncSourceAccess(this.deps)).filter(
        (s) => !this.opts.onlyKinds || this.opts.onlyKinds.includes(s.kind),
      );
      for (const source of all) {
        if (source.accessState === 'revoked') {
          this.sourcesRevoked++; // kept as is until the user re-grants
          continue;
        }
        try {
          if (source.kind === 'folder') await this.scanFolder(source);
          else await this.scanAlbum(source);
        } catch (error) {
          if (source.kind === 'folder' && isFolderAccessError(error)) {
            this.sourcesScanned = Math.max(0, this.sourcesScanned - 1);
            this.markRevoked(source);
          } else {
            failure ??= error;
          }
        }
      }
    } catch (error) {
      failure ??= error;
    }

    const finishedAt = now();
    const outcome: ScanOutcome = {
      kind: this.full ? 'full' : 'incremental',
      tally: this.tally,
      photos: this.photos,
      batches: this.batches,
      skipped: this.skipped,
      nativeMs: this.nativeMs,
      dbMs: this.dbMs,
      totalMs: finishedAt - startedAt,
      albumPermission: this.albumPermission,
      sourcesScanned: this.sourcesScanned,
      sourcesRevoked: this.sourcesRevoked + this.revoked.length,
      revoked: this.revoked,
    };
    if (this.sourcesScanned > 0) {
      db.transaction((tx) => {
        insertScanRunQuery(tx, {
          id: this.deps.newId(),
          kind: outcome.kind,
          trigger: this.opts.trigger,
          status: failure ? 'failed' : 'succeeded',
          startedAt,
          finishedAt,
          addedCount: this.tally.added,
          removedCount: this.tally.removed,
          changedCount: this.tally.changed,
          error: failure ? String(failure instanceof Error ? failure.message : failure) : null,
        }).run();
        pruneScanRunsQuery(tx).run();
      });
    }
    if (failure) throw failure;
    return outcome;
  }

  private report(source: Source | null) {
    this.opts.onProgress?.({
      source,
      processed: this.photos,
      total: this.totalUnknown || this.knownTotal === 0 ? null : this.knownTotal,
    });
  }

  private markRevoked(source: Source) {
    const now = this.deps.now();
    this.deps.db.transaction((tx) =>
      setSourceAccess(tx, { sourceId: source.id, access: 'revoked', now }),
    );
    this.revoked.push(source.id);
  }

  /** Runs `fn` inside one transaction and lets the index port see the transaction handle. */
  private inTransaction<T>(handle: { current: SyncSqliteDb }, fn: () => T): T {
    return this.deps.db.transaction((tx) => {
      handle.current = tx;
      try {
        return fn();
      } finally {
        handle.current = this.deps.db;
      }
    });
  }

  private async scanAlbum(source: Source) {
    const { db, mediaIndex, now } = this.deps;
    const permission = await mediaIndex.getPermission();
    this.albumPermission = permission.state;
    if (permission.state !== 'full' && permission.state !== 'limited') {
      this.sourcesRevoked++; // not decided or just revoked; nothing can be read
      return;
    }
    const permissionChanged =
      this.opts.albumPermissionSeen != null && this.opts.albumPermissionSeen !== permission.state;
    const cursor = this.opts.forceFull || permissionChanged ? null : source.scanCursor;
    if (cursor) {
      this.totalUnknown = true; // an incremental scan delivers an unknown number of changes
    } else {
      this.full = true;
      this.knownTotal += (await mediaIndex.listIds()).length;
    }
    this.sourcesScanned++;
    this.report(source);

    const handle = { current: db as SyncSqliteDb };
    const reconciler = createReconciler(createPort(this.deps, source, handle));
    const summary = await mediaIndex.scan({
      cursor,
      onBatch: (batch) => {
        const t0 = now();
        this.inTransaction(handle, () => reconciler.ingest(batch));
        this.dbMs += now() - t0;
        this.batches++;
        this.photos += batch.length;
        this.report(source);
        this.opts.onBatchWritten?.();
      },
    });
    this.nativeMs += summary.nativeElapsedMs;

    // After the scan, so a photo added while it ran cannot be taken for a deleted one.
    const currentIds = await mediaIndex.listIds();
    this.inTransaction(handle, () => reconciler.finish(currentIds));
    this.tally = addTally(this.tally, reconciler.tally());

    const finishedAt = now();
    db.update(sources)
      .set({ scanCursor: summary.nextCursor, lastScannedAt: finishedAt, updatedAt: finishedAt })
      .where(eq(sources.id, source.id))
      .run();
  }

  private async scanFolder(source: Source) {
    const { db, mediaIndex, now } = this.deps;
    if (!source.grantRef) return;
    if (source.lastScannedAt == null || this.opts.forceFull) this.full = true;
    this.totalUnknown = true; // the size of a folder is not known before walking it
    this.sourcesScanned++;
    this.report(source);

    const known: Record<string, string> = {};
    if (!this.opts.forceFull) {
      for (const r of fingerprintsQuery(db, source.id).all()) {
        if (r.fingerprint) known[r.sourceId] = r.fingerprint;
      }
    }

    const handle = { current: db as SyncSqliteDb };
    const reconciler = createReconciler(createPort(this.deps, source, handle));
    const summary = await mediaIndex.scanFolder({
      folderRef: source.grantRef,
      known,
      onBatch: (batch) => {
        const t0 = now();
        this.inTransaction(handle, () => reconciler.ingest(batch));
        this.dbMs += now() - t0;
        this.batches++;
        this.photos += batch.length;
        this.report(source);
        this.opts.onBatchWritten?.();
      },
    });
    this.nativeMs += summary.nativeElapsedMs;
    this.skipped += summary.skipped;

    this.inTransaction(handle, () => reconciler.finish(summary.seenIds));
    this.tally = addTally(this.tally, reconciler.tally());

    const finishedAt = now();
    db.update(sources)
      .set({ lastScannedAt: finishedAt, updatedAt: finishedAt })
      .where(eq(sources.id, source.id))
      .run();
  }
}

/** The scanner's view of one source's records: reads and writes through drizzle. */
function createPort(
  deps: ScanDeps,
  source: Source,
  handle: { current: SyncSqliteDb },
): IndexPort<ScannedPhoto> {
  return {
    loadExisting(sourceIds) {
      const out = new Map<string, IndexedEntry>();
      for (const part of chunked(sourceIds, SQL_IN_CHUNK)) {
        const rows = existingPhotosQuery(handle.current, {
          dataSourceId: source.id,
          sourceIds: part,
        }).all();
        for (const row of rows) out.set(row.sourceId, row);
      }
      return out;
    },
    write(items) {
      ingestPhotos(handle.current, {
        dataSourceId: source.id,
        photos: items,
        now: deps.now(),
        newId: deps.newId,
      });
    },
    listIndexed: () => indexedPhotosQuery(handle.current, source.id).all(),
    setStatus(sourceIds, status) {
      setPhotoStatus(handle.current, {
        dataSourceId: source.id,
        sourceIds,
        status,
        now: deps.now(),
      });
    },
  };
}

export class ScanError extends Error {
  constructor(readonly reason: 'unsupported') {
    super(reason);
  }
}

/**
 * Compares each source's access with what the system says and updates `access_state`: revoked
 * sources have their photos marked `noAccess`, restored ones get them back. The index is kept.
 * Returns the sources as they are afterwards. Cheap: no scanning.
 */
export async function syncSourceAccess(deps: ScanDeps): Promise<Source[]> {
  const { db, mediaIndex, now } = deps;
  const current = listSources(db);
  const out: Source[] = [];
  for (const source of current) {
    let desired = source.accessState;
    if (source.kind === 'folder') {
      desired =
        source.grantRef && (await mediaIndex.hasFolderAccess(source.grantRef)) ? 'ok' : 'revoked';
    } else {
      const { state } = await mediaIndex.getPermission();
      if (state === 'full' || state === 'limited') desired = 'ok';
      else if (state === 'denied') desired = 'revoked';
      // notDetermined: nothing has been decided yet, keep whatever is stored
    }
    if (desired !== source.accessState) {
      db.transaction((tx) =>
        setSourceAccess(tx, { sourceId: source.id, access: desired, now: now() }),
      );
      out.push({ ...source, accessState: desired });
    } else {
      out.push(source);
    }
  }
  return out;
}

export function runScanSession(deps: ScanDeps, opts: SessionOptions): Promise<ScanOutcome> {
  return new ScanSession(deps, opts).run();
}

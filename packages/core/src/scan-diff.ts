/**
 * Pure logic that turns scan results into the three-way summary of docs/tech-stack.md (M1, #10):
 * added, removed (source file deleted) and changed (metadata differs). It never touches a
 * database or a platform API: the scanner talks to the index through an `IndexPort`.
 *
 * Rules:
 * - A photo is identified by `sourceKind` + `sourceId`; here every function works inside one
 *   source, so `sourceId` alone is the key.
 * - Records are never deleted. A photo that is no longer in the library becomes `missing`; if
 *   it shows up again it becomes `available` and counts as added.
 * - Corrections made by the user live in other columns, so they never take part in the comparison.
 */

export type PhotoStatus = 'available' | 'cloudOnly' | 'missing' | 'noAccess';

/** The scanned fields that decide whether a photo's metadata changed. Null means absent. */
export type ScanMeta = {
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
  /** Change token of the original (folders: size and modification time). */
  fingerprint: string | null;
};

export type ScannedItem = ScanMeta & { sourceId: string };

/** What the index already knows about a photo. */
export type IndexedEntry = ScanMeta & { status: PhotoStatus };

export type ScanTally = { added: number; removed: number; changed: number };

export const emptyTally = (): ScanTally => ({ added: 0, removed: 0, changed: 0 });

export function addTally(a: ScanTally, b: ScanTally): ScanTally {
  return {
    added: a.added + b.added,
    removed: a.removed + b.removed,
    changed: a.changed + b.changed,
  };
}

const META_KEYS: readonly (keyof ScanMeta)[] = [
  'lat',
  'lng',
  'headingDeg',
  'takenAt',
  'takenOffsetMin',
  'make',
  'model',
  'focalLengthMm',
  'width',
  'height',
  'orientation',
  'fingerprint',
];

/** True when any scanned field differs. Absent (null or undefined) values compare equal. */
export function metadataChanged(a: ScanMeta, b: ScanMeta): boolean {
  return META_KEYS.some((k) => (a[k] ?? null) !== (b[k] ?? null));
}

export type BatchClassification<P extends ScannedItem> = {
  /** Not in the index yet. */
  added: P[];
  /** In the index and available, with different metadata. */
  changed: P[];
  /** In the index as `missing` and present again. Counted as added. */
  reappeared: P[];
  /** In the index as `noAccess` or `cloudOnly` and readable now. Not counted, but must be rewritten. */
  restored: P[];
  /** Same as the index; nothing to write. */
  unchanged: P[];
};

/** Sorts a batch of scanned items against what the index already holds. */
export function classifyBatch<P extends ScannedItem>(
  existing: ReadonlyMap<string, IndexedEntry>,
  scanned: readonly P[],
): BatchClassification<P> {
  const out: BatchClassification<P> = {
    added: [],
    changed: [],
    reappeared: [],
    restored: [],
    unchanged: [],
  };
  for (const item of scanned) {
    const known = existing.get(item.sourceId);
    if (!known) out.added.push(item);
    else if (known.status === 'missing') out.reappeared.push(item);
    else if (known.status !== 'available') out.restored.push(item);
    else if (metadataChanged(known, item)) out.changed.push(item);
    else out.unchanged.push(item);
  }
  return out;
}

export type PresenceDiff = {
  /** Available in the index but no longer in the library: to be marked `missing`. */
  gone: string[];
  /** Marked `missing` in the index but present again: to be marked `available`. */
  back: string[];
  /**
   * The library reported nothing at all while the index has available photos. That is more likely
   * a failed or restricted read than a wiped library, so nothing is marked.
   */
  suspicious: boolean;
};

/**
 * Compares the index of one source with the ids currently present in it. Records that are
 * `noAccess` or `cloudOnly` are left alone: their state is about access, not about existence.
 */
export function diffPresence(
  indexed: Iterable<{ sourceId: string; status: PhotoStatus }>,
  currentIds: Iterable<string>,
): PresenceDiff {
  const current = new Set(currentIds);
  const gone: string[] = [];
  const back: string[] = [];
  let available = 0;
  for (const { sourceId, status } of indexed) {
    if (status === 'available') {
      available++;
      if (!current.has(sourceId)) gone.push(sourceId);
    } else if (status === 'missing' && current.has(sourceId)) {
      back.push(sourceId);
    }
  }
  if (current.size === 0 && available > 0) return { gone: [], back: [], suspicious: true };
  return { gone, back, suspicious: false };
}

/** The scanner's view of one source's slice of the index. */
export interface IndexPort<P extends ScannedItem = ScannedItem> {
  /** Index entries of the given ids in this source. Unknown ids are absent from the map. */
  loadExisting(sourceIds: readonly string[]): Map<string, IndexedEntry>;
  /** Inserts or refreshes the items and sets their status to `available`. */
  write(items: readonly P[]): void;
  /** Every non-deleted record of this source with its status. */
  listIndexed(): Iterable<{ sourceId: string; status: PhotoStatus }>;
  setStatus(sourceIds: readonly string[], status: PhotoStatus): void;
}

export type Reconciler<P extends ScannedItem> = {
  /** Handle one batch from the scanner. Call inside a transaction. */
  ingest(batch: readonly P[]): { written: number };
  /**
   * After the scan: compare with the ids that exist now and mark photos `missing` or `available`.
   * Call only with the complete list of ids present in the source (not with the delta).
   */
  finish(currentIds: Iterable<string>): PresenceDiff;
  tally(): ScanTally;
};

/** Writes scan results through `port` and keeps the added/removed/changed tally. */
export function createReconciler<P extends ScannedItem>(port: IndexPort<P>): Reconciler<P> {
  const tally = emptyTally();
  return {
    ingest(batch) {
      const existing = port.loadExisting(batch.map((p) => p.sourceId));
      const c = classifyBatch(existing, batch);
      const toWrite = [...c.added, ...c.changed, ...c.reappeared, ...c.restored];
      if (toWrite.length > 0) port.write(toWrite);
      tally.added += c.added.length + c.reappeared.length;
      tally.changed += c.changed.length;
      return { written: toWrite.length };
    },
    finish(currentIds) {
      const diff = diffPresence(port.listIndexed(), currentIds);
      if (diff.gone.length > 0) port.setStatus(diff.gone, 'missing');
      if (diff.back.length > 0) port.setStatus(diff.back, 'available');
      tally.removed += diff.gone.length;
      tally.added += diff.back.length;
      return diff;
    },
    tally: () => ({ ...tally }),
  };
}

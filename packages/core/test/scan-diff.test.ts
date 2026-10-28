import { describe, expect, it } from 'vitest';
import {
  addTally,
  classifyBatch,
  createReconciler,
  diffPresence,
  emptyTally,
  metadataChanged,
  type IndexedEntry,
  type IndexPort,
  type PhotoStatus,
  type ScannedItem,
} from '../src';

const item = (id: string, patch: Partial<ScannedItem> = {}): ScannedItem => ({
  sourceId: id,
  lat: 35,
  lng: 139,
  headingDeg: 90,
  takenAt: 1_700_000_000_000,
  takenOffsetMin: 540,
  make: 'Google',
  model: 'Pixel',
  focalLengthMm: 4.4,
  width: 4000,
  height: 3000,
  orientation: 1,
  fingerprint: null,
  ...patch,
});

const entry = (
  id: string,
  status: PhotoStatus = 'available',
  patch: Partial<ScannedItem> = {},
): [string, IndexedEntry] => [id, { ...item(id, patch), status }];

/** An in-memory index standing in for the database. */
function memoryPort(initial: [string, IndexedEntry][] = []) {
  const rows = new Map<string, IndexedEntry>(initial);
  const port: IndexPort = {
    loadExisting: (ids) =>
      new Map(ids.flatMap((id) => (rows.has(id) ? [[id, rows.get(id)!]] : []))),
    write: (items) => items.forEach((p) => rows.set(p.sourceId, { ...p, status: 'available' })),
    listIndexed: () => [...rows].map(([sourceId, e]) => ({ sourceId, status: e.status })),
    setStatus: (ids, status) => ids.forEach((id) => rows.set(id, { ...rows.get(id)!, status })),
  };
  return { rows, port };
}

describe('metadataChanged', () => {
  it('is false for equal metadata and treats null and undefined alike', () => {
    expect(metadataChanged(item('a'), item('a'))).toBe(false);
    expect(
      metadataChanged(item('a', { make: null }), { ...item('a'), make: undefined } as never),
    ).toBe(false);
  });

  it('is true when any scanned field differs', () => {
    expect(metadataChanged(item('a'), item('a', { lat: 36 }))).toBe(true);
    expect(metadataChanged(item('a'), item('a', { headingDeg: null }))).toBe(true);
    expect(metadataChanged(item('a'), item('a', { takenOffsetMin: 0 }))).toBe(true);
    expect(metadataChanged(item('a'), item('a', { fingerprint: '1:2' }))).toBe(true);
  });
});

describe('classifyBatch', () => {
  it('separates added, changed, reappeared, restored and unchanged', () => {
    const existing = new Map([
      entry('same'),
      entry('edited'),
      entry('gone', 'missing'),
      entry('locked', 'noAccess'),
    ]);
    const c = classifyBatch(existing, [
      item('new'),
      item('same'),
      item('edited', { lat: 40 }),
      item('gone'),
      item('locked'),
    ]);
    expect(c.added.map((p) => p.sourceId)).toEqual(['new']);
    expect(c.unchanged.map((p) => p.sourceId)).toEqual(['same']);
    expect(c.changed.map((p) => p.sourceId)).toEqual(['edited']);
    expect(c.reappeared.map((p) => p.sourceId)).toEqual(['gone']);
    expect(c.restored.map((p) => p.sourceId)).toEqual(['locked']);
  });
});

describe('diffPresence', () => {
  it('finds deleted and returned photos and ignores access states', () => {
    const d = diffPresence(
      [
        { sourceId: 'a', status: 'available' },
        { sourceId: 'b', status: 'available' },
        { sourceId: 'c', status: 'missing' },
        { sourceId: 'd', status: 'missing' },
        { sourceId: 'e', status: 'noAccess' },
        { sourceId: 'f', status: 'cloudOnly' },
      ],
      ['a', 'c'],
    );
    expect(d).toEqual({ gone: ['b'], back: ['c'], suspicious: false });
  });

  it('refuses to mark everything missing when the library reports no ids', () => {
    const d = diffPresence([{ sourceId: 'a', status: 'available' }], []);
    expect(d).toEqual({ gone: [], back: [], suspicious: true });
  });

  it('accepts an empty library when the index has nothing available', () => {
    expect(diffPresence([{ sourceId: 'a', status: 'missing' }], [])).toEqual({
      gone: [],
      back: [],
      suspicious: false,
    });
  });
});

describe('createReconciler', () => {
  it('counts a first scan as all added', () => {
    const { rows, port } = memoryPort();
    const r = createReconciler(port);
    r.ingest([item('a'), item('b')]);
    r.finish(['a', 'b']);
    expect(r.tally()).toEqual({ added: 2, removed: 0, changed: 0 });
    expect(rows.size).toBe(2);
  });

  it('reports added, removed and changed in one incremental scan', () => {
    const { rows, port } = memoryPort([entry('keep'), entry('edited'), entry('deleted')]);
    const r = createReconciler(port);
    // The generation cursor delivers only new and touched items.
    r.ingest([item('new1'), item('new2'), item('edited', { headingDeg: 180 })]);
    // The id list tells what still exists.
    const diff = r.finish(['keep', 'edited', 'new1', 'new2']);
    expect(diff.gone).toEqual(['deleted']);
    expect(r.tally()).toEqual({ added: 2, removed: 1, changed: 1 });
    expect(rows.get('deleted')?.status).toBe('missing'); // kept, never removed
    expect(rows.get('edited')?.headingDeg).toBe(180);
  });

  it('does not write or count items that did not change', () => {
    const { port } = memoryPort([entry('a')]);
    const r = createReconciler(port);
    expect(r.ingest([item('a')])).toEqual({ written: 0 });
    r.finish(['a']);
    expect(r.tally()).toEqual(emptyTally());
  });

  it('marks a returned photo available again and counts it once as added', () => {
    // Case 1: the scan re-delivers it.
    const one = memoryPort([entry('x', 'missing')]);
    const r1 = createReconciler(one.port);
    r1.ingest([item('x')]);
    r1.finish(['x']);
    expect(one.rows.get('x')?.status).toBe('available');
    expect(r1.tally()).toEqual({ added: 1, removed: 0, changed: 0 });

    // Case 2: only the id list shows it again.
    const two = memoryPort([entry('y', 'missing')]);
    const r2 = createReconciler(two.port);
    r2.finish(['y']);
    expect(two.rows.get('y')?.status).toBe('available');
    expect(r2.tally()).toEqual({ added: 1, removed: 0, changed: 0 });
  });

  it('rewrites records that were noAccess without counting them', () => {
    const { rows, port } = memoryPort([entry('p', 'noAccess')]);
    const r = createReconciler(port);
    expect(r.ingest([item('p')])).toEqual({ written: 1 });
    r.finish(['p']);
    expect(rows.get('p')?.status).toBe('available');
    expect(r.tally()).toEqual(emptyTally());
  });

  it('leaves the index alone when the id list looks broken', () => {
    const { rows, port } = memoryPort([entry('a'), entry('b')]);
    const r = createReconciler(port);
    expect(r.finish([]).suspicious).toBe(true);
    expect([...rows.values()].every((e) => e.status === 'available')).toBe(true);
    expect(r.tally().removed).toBe(0);
  });
});

describe('addTally', () => {
  it('sums field by field', () => {
    expect(
      addTally({ added: 1, removed: 2, changed: 3 }, { added: 4, removed: 5, changed: 6 }),
    ).toEqual({
      added: 5,
      removed: 7,
      changed: 9,
    });
  });
});

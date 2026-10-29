import { describe, expect, it } from 'vitest';
import {
  allSelected,
  buildBatchItems,
  countSelectedIn,
  countSelectedInZones,
  EMPTY_SELECTION,
  groupTimeline,
  idsInPrivacyZones,
  planStorageChange,
  pruneSelection,
  setIds,
  summaryParts,
  toggleAll,
  toggleId,
  type TimelinePhoto,
  type TransitionPhoto,
} from '../src';

const device = { deviceOffsetMinAt: () => 480 };

function photo(id: string, over: Partial<TimelinePhoto> = {}): TimelinePhoto {
  return {
    id,
    takenAt: Date.UTC(2026, 9, 3, 4, 0, 0),
    takenOffsetMin: 480,
    lat: 30.2,
    lng: 120.1,
    headingDeg: null,
    placeName: null,
    ...over,
  };
}

describe('selection', () => {
  it('toggles one id without changing the original set', () => {
    const a = toggleId(EMPTY_SELECTION, 'a');
    expect([...a]).toEqual(['a']);
    expect(EMPTY_SELECTION.size).toBe(0);
    expect(toggleId(a, 'a').size).toBe(0);
  });

  it('selects and clears a group of ids', () => {
    const on = setIds(new Set(['x']), ['a', 'b'], true);
    expect([...on].sort()).toEqual(['a', 'b', 'x']);
    expect([...setIds(on, ['a', 'x'], false)]).toEqual(['b']);
  });

  it('knows when a group is completely selected', () => {
    const sel = new Set(['a', 'b', 'c']);
    expect(allSelected(sel, ['a', 'b'])).toBe(true);
    expect(allSelected(sel, ['a', 'z'])).toBe(false);
    expect(allSelected(sel, [])).toBe(false);
    expect(allSelected(new Set(['a']), ['a', 'b'])).toBe(false);
    expect(countSelectedIn(sel, ['a', 'z', 'c'])).toBe(2);
  });

  it('toggleAll selects everything, then clears', () => {
    const ids = ['a', 'b', 'c'];
    const all = toggleAll(new Set(['a']), ids);
    expect(all.size).toBe(3);
    expect(toggleAll(all, ids).size).toBe(0);
  });

  it('prunes ids that no longer exist', () => {
    expect([...pruneSelection(new Set(['a', 'gone']), ['a', 'b'])]).toEqual(['a']);
  });

  it('selects 20 000 photos at once', () => {
    const ids = Array.from({ length: 20_000 }, (_, i) => `id${i}`);
    const sel = toggleAll(EMPTY_SELECTION, ids);
    expect(sel.size).toBe(20_000);
    expect(allSelected(sel, ids)).toBe(true);
    expect(toggleId(sel, 'id5').size).toBe(19_999);
  });
});

describe('privacy zones', () => {
  const zone = { lat: 30.2, lng: 120.1, radiusM: 300 };

  it('finds photos inside a zone, including ones without a position as outside', () => {
    const photos = [
      photo('in'),
      photo('far', { lat: 35.68, lng: 139.76 }),
      photo('nopos', { lat: null, lng: null }),
    ];
    expect([...idsInPrivacyZones(photos, [zone])]).toEqual(['in']);
    expect(idsInPrivacyZones(photos, []).size).toBe(0);
  });

  it('counts the selected photos in zones from either side', () => {
    const zoneIds = new Set(['a', 'b']);
    expect(countSelectedInZones(new Set(['a', 'x', 'y', 'z']), zoneIds)).toBe(1);
    expect(countSelectedInZones(new Set(['b']), zoneIds)).toBe(1);
    expect(countSelectedInZones(new Set(), zoneIds)).toBe(0);
  });
});

describe('buildBatchItems', () => {
  it('lays groups out as a head followed by rows of the column count', () => {
    const day1 = Date.UTC(2026, 9, 3, 4);
    const day2 = Date.UTC(2026, 9, 2, 4);
    const photos = [
      ...Array.from({ length: 5 }, (_, i) => photo(`a${i}`, { takenAt: day1 + i * 1000 })),
      photo('b0', { takenAt: day2 }),
    ];
    const items = buildBatchItems(groupTimeline(photos, device), 4);
    expect(items.map((i) => i.type)).toEqual(['head', 'row', 'row', 'head', 'row']);
    const head = items[0]!;
    if (head.type !== 'head') throw new Error('head expected');
    expect(head.ids).toHaveLength(5);
    const rows = items.filter((i) => i.type === 'row');
    expect(rows.map((r) => (r.type === 'row' ? r.photos.length : 0))).toEqual([4, 1, 1]);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it('has no items for no photos', () => {
    expect(buildBatchItems(groupTimeline([], device), 4)).toEqual([]);
  });
});

describe('summaryParts', () => {
  const tp = (
    id: string,
    storageState: TransitionPhoto['storageState'],
    replicaState: TransitionPhoto['replicaState'],
  ): TransitionPhoto => ({ id, storageState, replicaState, point: null });

  it('names the categories of a change to Cloud private, as in the prototype', () => {
    const photos = [
      ...Array.from({ length: 6 }, (_, i) => tp(`l${i}`, 'localOnly', 'none')),
      tp('u0', 'cloudPublic', 'uploaded'),
      tp('u1', 'cloudPublic', 'uploaded'),
      ...Array.from({ length: 4 }, (_, i) => tp(`k${i}`, 'cloudPrivate', 'uploaded')),
    ];
    const plan = planStorageChange({ photos, target: 'cloudPrivate', zones: [] });
    expect(plan.summary.total).toBe(12);
    expect(summaryParts('cloudPrivate', plan.summary)).toEqual([
      { kind: 'upload', n: 6 },
      { kind: 'unpublish', n: 2 },
      { kind: 'unchanged', n: 4 },
    ]);
  });

  it('leaves out empty categories', () => {
    const plan = planStorageChange({
      photos: [tp('a', 'cloudPrivate', 'uploaded')],
      target: 'localOnly',
      zones: [],
    });
    expect(summaryParts('localOnly', plan.summary)).toEqual([{ kind: 'deleteReplica', n: 1 }]);
    const none = planStorageChange({
      photos: [tp('a', 'localOnly', 'none')],
      target: 'cloudPrivate',
      zones: [],
    });
    expect(summaryParts('cloudPrivate', none.summary)).toEqual([{ kind: 'upload', n: 1 }]);
  });

  it('counts skipped privacy-zone photos for a public target', () => {
    const zone = { lat: 1, lng: 1, radiusM: 100 };
    const plan = planStorageChange({
      photos: [
        { id: 'a', storageState: 'localOnly', replicaState: 'none', point: { lat: 1, lng: 1 } },
      ],
      target: 'cloudPublic',
      zones: [zone],
    });
    expect(summaryParts('cloudPublic', plan.summary)).toEqual([
      { kind: 'skippedPrivacyZone', n: 1 },
    ]);
  });
});

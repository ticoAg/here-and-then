import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { describe, expect, it } from 'vitest';
import {
  createCustomPoi,
  markPoiUsed,
  nearbyPois,
  poiByIdQuery,
  recentlyUsedPoisQuery,
  searchPois,
  setPhotoPoi,
  upsertPois,
  type PoiInput,
  type SyncSqliteDb,
} from '../src';
import { all, openMigrated, seedPhoto, seedSource } from './helpers';

/** Runs statements on node:sqlite synchronously inside the proxy callback (see corrections.test). */
function executing(db: DatabaseSync) {
  return drizzle(async (sql, params, method) => {
    const stmt = db.prepare(sql);
    const args = params as SQLInputValue[];
    if (method === 'run') {
      stmt.run(...args);
      return { rows: [] };
    }
    stmt.setReturnArrays(true);
    return { rows: stmt.all(...args) as unknown as unknown[][] };
  }) as unknown as SyncSqliteDb;
}

const now = 1_760_000_000_000;
let counter = 0;
const newId = () => `poi-${++counter}`;
const opts = { now, newId };

const daocheng = { lat: 28.4, lng: 100.35 };

const osm = (providerId: string, names: Record<string, string>, extra: Partial<PoiInput> = {}) =>
  ({
    provider: 'osm',
    providerId,
    lat: daocheng.lat,
    lng: daocheng.lng,
    names,
    type: 'lake',
    subtitle: null,
    ...extra,
  }) satisfies PoiInput;

const setup = () => {
  const db = openMigrated();
  return { db, exec: executing(db) };
};

describe('upsertPois', () => {
  it('inserts places with their search columns and fills the FTS table', async () => {
    const { db, exec } = setup();
    const [p] = await upsertPois(
      exec,
      [osm('way/1', { 'zh-Hans': '牛奶海', en: 'Milk Lake' })],
      opts,
    );
    expect(p).toMatchObject({
      provider: 'osm',
      providerId: 'way/1',
      searchText: '牛奶海 milk lake',
      searchPinyin: 'niunaihai',
      searchInitials: 'nnh',
      cachedAt: now,
      lastUsedAt: null,
    });
    const hit = db
      .prepare("SELECT poi_id FROM pois_fts WHERE pois_fts MATCH 'search_initials : nnh*'")
      .all();
    expect(hit).toEqual([{ poi_id: p!.id }]);
  });

  it('refreshes a cached place in place: same id, merged names, kept lastUsedAt', async () => {
    const { db, exec } = setup();
    const [first] = await upsertPois(exec, [osm('way/1', { en: 'Milk Lake' })], opts);
    await markPoiUsed(exec, first!.id, now + 5);
    const [again] = await upsertPois(
      exec,
      [osm('way/1', { 'zh-Hans': '牛奶海' }, { lat: 28.5, type: 'water' })],
      { now: now + 10, newId },
    );
    expect(again!.id).toBe(first!.id);
    expect(again).toMatchObject({
      names: { en: 'Milk Lake', 'zh-Hans': '牛奶海' },
      searchInitials: 'nnh',
      lat: 28.5,
      type: 'water',
      cachedAt: now + 10,
      lastUsedAt: now + 5,
    });
    expect(db.prepare('SELECT count(*) n FROM pois').get()).toEqual({ n: 1 });
    expect(
      db
        .prepare("SELECT count(*) n FROM pois_fts WHERE pois_fts MATCH 'search_text : milk*'")
        .get(),
    ).toEqual({ n: 1 });
  });

  it('revives a soft-deleted place and merges duplicates in one call', async () => {
    const { db, exec } = setup();
    const [p] = await upsertPois(exec, [osm('node/9', { en: 'A' })], opts);
    db.prepare('UPDATE pois SET deleted_at = 5 WHERE id = ?').run(p!.id);
    const out = await upsertPois(
      exec,
      [osm('node/9', { en: 'A' }), osm('node/9', { ja: 'エー' }), osm('node/10', { en: 'B' })],
      opts,
    );
    expect(out.map((r) => r.providerId)).toEqual(['node/9', 'node/9', 'node/10']);
    expect(out[0]!.id).toBe(p!.id);
    expect(out[0]).toMatchObject({ deletedAt: null, names: { en: 'A', ja: 'エー' } });
  });

  it('handles more rows than fit one statement', async () => {
    const { db, exec } = setup();
    const inputs = Array.from({ length: 95 }, (_, i) => osm(`node/${i}`, { en: `Place ${i}` }));
    const out = await upsertPois(exec, inputs, opts);
    expect(out).toHaveLength(95);
    expect(db.prepare('SELECT count(*) n FROM pois').get()).toEqual({ n: 95 });
  });
});

describe('createCustomPoi', () => {
  it('creates a custom place that search finds, marked as used', async () => {
    const { exec } = setup();
    const p = await createCustomPoi(exec, {
      id: 'c1',
      name: ' 我家后山 ',
      lang: 'zh-Hans',
      ...daocheng,
      now,
    });
    expect(p).toMatchObject({
      provider: 'custom',
      providerId: 'c1',
      names: { 'zh-Hans': '我家后山' },
      searchInitials: 'wjhs',
      cachedAt: null,
      lastUsedAt: now,
    });
    expect((await searchPois(exec, 'wjhs'))[0]?.poi.id).toBe('c1');
    await expect(
      createCustomPoi(exec, { id: 'c2', name: '  ', lang: 'en', ...daocheng, now }),
    ).rejects.toThrow(RangeError);
  });
});

describe('searchPois', () => {
  const seed = async () => {
    const { db, exec } = setup();
    await upsertPois(
      exec,
      [
        osm('way/1', { 'zh-Hans': '牛奶海', en: 'Milk Lake' }, { lat: 28.395, lng: 100.35 }),
        osm('way/2', { 'zh-Hans': '洛绒牛场' }, { type: 'grassland', lat: 28.41, lng: 100.36 }),
        osm('way/3', { 'zh-Hans': '五色海', en: 'Five Color Lake' }, { lat: 28.38, lng: 100.35 }),
        osm('way/4', { 'zh-Hans': '珍珠海' }, { lat: 28.5, lng: 100.4 }),
        osm('node/5', { ja: '東京タワー', en: 'Tokyo Tower', 'zh-Hans': '东京塔' }),
        osm('node/6', { ja: 'とうきょうえき', en: 'Tokyo Station' }),
        osm('node/7', { ja: 'シンジュク', en: 'Shinjuku' }),
      ],
      opts,
    );
    return { db, exec };
  };
  const ids = async (exec: SyncSqliteDb, q: string, near?: { lat: number; lng: number }) =>
    (await searchPois(exec, q, { near })).map((h) => h.poi.providerId);

  it('finds by pinyin initials: nnh gives 牛奶海', async () => {
    const { exec } = await seed();
    expect(await ids(exec, 'nnh')).toEqual(['way/1']);
    expect(await ids(exec, 'NNH')).toEqual(['way/1']);
  });

  it('finds by ordered subsequence: 洛场 gives 洛绒牛场', async () => {
    const { exec } = await seed();
    expect(await ids(exec, '洛场')).toEqual(['way/2']);
    expect(await ids(exec, '场洛')).toEqual([]);
  });

  it('finds by substring and by full pinyin', async () => {
    const { exec } = await seed();
    expect((await ids(exec, '海')).sort()).toEqual(['way/1', 'way/3', 'way/4']);
    expect(await ids(exec, 'wusehai')).toEqual(['way/3']);
    expect(await ids(exec, 'sehai')).toEqual(['way/3']);
  });

  it('finds Japanese places by kana, katakana and romaji', async () => {
    const { exec } = await seed();
    expect(await ids(exec, 'とうきょうえき')).toEqual(['node/6']);
    expect(await ids(exec, 'トウキョウ')).toEqual(['node/6']);
    expect(await ids(exec, 'toukyou')).toEqual(['node/6']);
    expect(await ids(exec, 'tokyo')).toEqual(expect.arrayContaining(['node/5', 'node/6']));
    expect(await ids(exec, 'シンジュク')).toEqual(['node/7']);
    expect(await ids(exec, 'shinjuku')).toEqual(['node/7']);
    expect(await ids(exec, 'tawa')).toEqual(['node/5']);
  });

  it('finds the same place by any language it has a name in', async () => {
    const { exec } = await seed();
    expect(await ids(exec, '东京塔')).toEqual(['node/5']);
    expect(await ids(exec, '東京タワー')).toEqual(['node/5']);
    expect(await ids(exec, 'tokyo tower')).toEqual(['node/5']);
    expect(await ids(exec, 'djt')).toEqual(['node/5']);
  });

  it('orders by match quality, then by distance from the given point', async () => {
    const { exec } = await seed();
    // "海": 五色海 (28.38) and 牛奶海 (28.395) and 珍珠海 (28.5) all end with it.
    expect(await ids(exec, '海', { lat: 28.5, lng: 100.4 })).toEqual(['way/4', 'way/1', 'way/3']);
    expect(await ids(exec, '海', { lat: 28.37, lng: 100.35 })).toEqual(['way/3', 'way/1', 'way/4']);
    const hits = await searchPois(exec, 'lake', { near: { lat: 28.395, lng: 100.35 } });
    expect(hits.map((h) => h.match.kind)).toEqual(['contains', 'contains']);
    expect(hits[0]!.poi.providerId).toBe('way/1');
    expect(hits[0]!.distanceM).toBeCloseTo(0, 0);
  });

  it('is safe with odd input', async () => {
    const { exec } = await seed();
    expect(await ids(exec, '')).toEqual([]);
    expect(await ids(exec, '   ')).toEqual([]);
    expect(await ids(exec, '"')).toEqual([]);
    expect(await ids(exec, '100%')).toEqual([]);
    expect(await ids(exec, "o'brien_*")).toEqual([]);
  });

  it('skips soft-deleted places and respects the limit', async () => {
    const { db, exec } = await seed();
    db.prepare("UPDATE pois SET deleted_at = 1 WHERE provider_id = 'way/1'").run();
    expect(await ids(exec, 'nnh')).toEqual([]);
    expect(await searchPois(exec, '海', { limit: 1 })).toHaveLength(1);
  });

  it('ranks places the user used before the others when nothing else separates them', async () => {
    const { exec } = await seed();
    const [p] = await upsertPois(exec, [osm('way/4', { 'zh-Hans': '珍珠海' })], opts);
    await markPoiUsed(exec, p!.id, now + 1);
    expect((await searchPois(exec, '海'))[0]!.poi.providerId).toBe('way/4');
  });
});

describe('nearbyPois', () => {
  it('lists cached places in range, nearest first', async () => {
    const { exec } = setup();
    await upsertPois(
      exec,
      [
        osm('n/1', { en: 'Near' }, { lat: 28.4001, lng: 100.35 }),
        osm('n/2', { en: 'Mid' }, { lat: 28.402, lng: 100.35 }),
        osm('n/3', { en: 'Far' }, { lat: 28.45, lng: 100.35 }),
        osm('n/4', { en: 'Diag' }, { lat: 28.4, lng: 100.3515 }),
      ],
      opts,
    );
    const out = await nearbyPois(exec, daocheng, 500);
    expect(out.map((r) => r.poi.providerId)).toEqual(['n/1', 'n/4', 'n/2']);
    expect(out[0]!.distanceM).toBeLessThan(20);
    expect((await nearbyPois(exec, daocheng, 500, 2)).length).toBe(2);
    expect((await nearbyPois(exec, daocheng, 10)).length).toBe(0);
  });

  it('uses the lat/lng index for the box', () => {
    const { db } = setup();
    const plan = db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM pois WHERE deleted_at IS NULL AND lat BETWEEN 1 AND 2 AND lng BETWEEN 3 AND 4',
      )
      .all()
      .map((r) => String(r.detail))
      .join('\n');
    expect(plan).toContain('pois_lat_lng');
  });
});

describe('setPhotoPoi and poiByIdQuery', () => {
  it('writes the index only and can clear', async () => {
    const { db, exec } = setup();
    seedSource(db);
    seedPhoto(db, { id: 'ph', lat: 1, lng: 2, takenAt: 1 });
    const [p] = await upsertPois(exec, [osm('n/1', { en: 'X' })], opts);
    const before = db.prepare('SELECT * FROM photo_records WHERE id = ?').get('ph')!;
    await setPhotoPoi(exec, { photoId: 'ph', poiId: p!.id, source: 'manual', now: 7 });
    const row = db.prepare('SELECT * FROM photo_records WHERE id = ?').get('ph')!;
    expect(row).toMatchObject({ poi_id: p!.id, poi_source: 'manual', updated_at: 7 });
    expect({ ...row, poi_id: null, poi_source: null, updated_at: 0 }).toEqual({
      ...before,
      updated_at: 0,
    });
    await setPhotoPoi(exec, { photoId: 'ph', poiId: null, source: 'manual', now: 8 });
    expect(db.prepare('SELECT poi_id, poi_source FROM photo_records').get()).toEqual({
      poi_id: null,
      poi_source: 'manual',
    });
    expect(all(db, poiByIdQuery(exec, p!.id))).toHaveLength(1);
  });
});

describe('recentlyUsedPoisQuery', () => {
  it('lists used places, most recent first', async () => {
    const { exec } = setup();
    const [a, b] = await upsertPois(exec, [osm('n/1', { en: 'A' }), osm('n/2', { en: 'B' })], opts);
    await upsertPois(exec, [osm('n/3', { en: 'Never used' })], opts);
    await markPoiUsed(exec, a!.id, now + 1);
    await markPoiUsed(exec, b!.id, now + 2);
    const rows = await recentlyUsedPoisQuery(exec, 10);
    expect(rows.map((r) => r.providerId)).toEqual(['n/2', 'n/1']);
  });
});

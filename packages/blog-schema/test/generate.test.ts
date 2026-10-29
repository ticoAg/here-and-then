import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import {
  buildBlogDraft,
  collectNoteIds,
  collectPhotoIds,
  docStats,
  extractStops,
  groupSizes,
  mergeRegenerated,
  photosForEvent,
  pickPlaceName,
  selectPhotos,
  validateDoc,
  type BlogBlock,
  type DraftEvent,
  type DraftInput,
  type DraftNote,
  type DraftPhoto,
} from '../src';
import { blogExtensions } from '../src/tiptap';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 26, 1, 0, 0); // 09:00 at +08:00

const labels: DraftInput['labels'] = {
  dayTitle: ({ day, from, to }) =>
    from ? `Day ${day}: ${from}${to ? ` to ${to}` : ''}` : `Day ${day}`,
  daySummary: ({ places, photoCount, noteCount }) =>
    `${places.length} places, ${photoCount} photos, ${noteCount} notes`,
  unnamedPlace: ({ lat, lng }) => `Near ${lat.toFixed(2)}, ${lng.toFixed(2)}`,
};

const place = (id: string, name: string, lat: number, lng: number) =>
  ({
    provider: 'osm',
    providerId: `node/${id}`,
    names: { en: name, 'zh-Hans': `${name}-zh` },
    kind: 'tourism',
    lat,
    lng,
  }) as const;

const event = (
  id: string,
  day: number,
  order: number,
  over: Partial<DraftEvent> = {},
): DraftEvent => ({
  id,
  poiId: null,
  place: null,
  startAt: T0 + (day - 1) * DAY + order * 3_600_000,
  endAt: T0 + (day - 1) * DAY + order * 3_600_000 + 1_800_000,
  center: { lat: 30 + order * 0.1, lng: 100 + order * 0.1 },
  orderIndex: order,
  day,
  ...over,
});

const photo = (
  id: string,
  eventId: string | null,
  at: number,
  over: Partial<DraftPhoto> = {},
): DraftPhoto => ({
  id,
  takenAt: at,
  lat: null,
  lng: null,
  positionCorrected: false,
  headingDeg: null,
  eventId,
  poiId: null,
  placeName: null,
  ...over,
});

const note = (id: string, eventId: string | null, over: Partial<DraftNote> = {}): DraftNote => ({
  id,
  kind: 'text',
  text: 'hello',
  createdAt: T0 + 1000,
  lat: null,
  lng: null,
  eventId,
  checkIn: false,
  onSite: false,
  ...over,
});

const base = (over: Partial<DraftInput> = {}): DraftInput => ({
  trip: { name: 'Sichuan', startAt: T0, endAt: T0 + 2 * DAY, offsetMin: 480, distanceM: 786_000 },
  events: [],
  photos: [],
  notes: [],
  language: 'en',
  labels,
  ...over,
});

const blocksOf = (day: number, draft: ReturnType<typeof buildBlogDraft>): BlogBlock[] =>
  draft.doc.content.find((d) => d.attrs.day === day)?.content ?? [];

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('selectPhotos', () => {
  const ps = (n: number, rank: (i: number) => number = () => 0) =>
    Array.from({ length: n }, (_, i) => ({ id: `p${i}`, takenAt: 1000 + i, rank: rank(i) }));

  it('returns everything in time order when there are no more than asked for', () => {
    const all = ps(3);
    const shuffled = [all[2]!, all[0]!, all[1]!];
    expect(selectPhotos(shuffled, 5).map((p) => p.id)).toEqual(['p0', 'p1', 'p2']);
  });

  it('spreads the picks over the time range', () => {
    const picked = selectPhotos(ps(30), 3).map((p) => p.id);
    expect(picked).toEqual(['p4', 'p14', 'p24']);
  });

  it('prefers the best-ranked tier that is large enough', () => {
    const photos = ps(10, (i) => (i % 5 === 0 ? 3 : 1)); // p0 and p5 are best
    expect(selectPhotos(photos, 2).map((p) => p.id)).toEqual(['p0', 'p5']);
    expect(selectPhotos(photos, 4)).toHaveLength(4);
  });

  it('puts photos without a time last and handles target 0', () => {
    const photos = [
      { id: 'a', takenAt: null, rank: 0 },
      { id: 'b', takenAt: 5, rank: 0 },
    ];
    expect(selectPhotos(photos, 2).map((p) => p.id)).toEqual(['b', 'a']);
    expect(selectPhotos(photos, 0)).toEqual([]);
  });

  it('is deterministic', () => {
    expect(selectPhotos(ps(50), 6)).toEqual(selectPhotos(ps(50), 6));
  });
});

describe('sizes', () => {
  it('shows a few photos per event, more for big events, never above the cap', () => {
    expect([0, 1, 3, 4, 11, 19, 100].map((n) => photosForEvent(n, 6))).toEqual([
      0, 1, 3, 3, 4, 5, 6,
    ]);
    expect(photosForEvent(100, 4)).toBe(4);
  });

  it('splits photos into even groups', () => {
    expect(groupSizes(0, 3)).toEqual([]);
    expect(groupSizes(1, 3)).toEqual([1]);
    expect(groupSizes(3, 3)).toEqual([3]);
    expect(groupSizes(4, 3)).toEqual([2, 2]);
    expect(groupSizes(5, 3)).toEqual([3, 2]);
    expect(groupSizes(7, 3)).toEqual([3, 2, 2]);
  });
});

describe('pickPlaceName', () => {
  it('prefers the exact tag, then the language, then English, then any', () => {
    const names = { en: 'Lake', 'zh-Hans': '湖', ja: '湖JA' };
    expect(pickPlaceName(names, 'zh-Hans')).toBe('湖');
    expect(pickPlaceName(names, 'ja-JP')).toBe('湖JA');
    expect(pickPlaceName({ en: 'Lake', fr: 'Lac' }, 'de')).toBe('Lake');
    expect(pickPlaceName({ fr: 'Lac' }, 'de')).toBe('Lac');
    expect(pickPlaceName({ en: ' ' }, 'en')).toBeNull();
    expect(pickPlaceName(null, 'en')).toBeNull();
  });
});

describe('buildBlogDraft', () => {
  it('makes a valid one-day document for a trip with nothing in it', () => {
    const draft = buildBlogDraft(base({ trip: { ...base().trip, startAt: null, endAt: null } }));
    expect(validateDoc(draft.doc).ok).toBe(true);
    expect(draft.doc.content).toHaveLength(1);
    expect(draft.doc.content[0]!.attrs).toMatchObject({ day: 1, title: 'Day 1', genKey: 'd1' });
    expect(draft.doc.content[0]!.content).toEqual([]);
    expect(draft.coverPhotoId).toBeNull();
    expect(draft.stats).toEqual({ days: 1, stops: 0, photos: 0 });
    expect(draft.title).toBe('Sichuan');
  });

  it('makes one day section per day of the trip, also days without records', () => {
    const draft = buildBlogDraft(
      base({ events: [event('e1', 1, 0, { place: place('1', 'Chengdu', 30.6, 104.0) })] }),
    );
    expect(draft.doc.content.map((d) => d.attrs.day)).toEqual([1, 2, 3]);
    expect(draft.doc.content.map((d) => d.attrs.genKey)).toEqual(['d1', 'd2', 'd3']);
    expect(draft.doc.content[1]!.content).toEqual([]);
  });

  it('writes the day title, a summary, the route and the poi cards of a day', () => {
    const events = [
      event('e1', 1, 0, { poiId: 'poi1', place: place('1', 'Chengdu', 30.6, 104.0) }),
      event('e2', 1, 1, { poiId: 'poi2', place: place('2', 'Xinduqiao', 30.05, 101.5) }),
      event('e3', 1, 2, { center: { lat: 30.0, lng: 101.0 } }),
    ];
    const draft = buildBlogDraft(base({ events }));
    const blocks = blocksOf(1, draft);
    expect(draft.doc.content[0]!.attrs.title).toBe('Day 1: Chengdu to Near 30.00, 101.00');
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'routeMap',
      'poiCard',
      'poiCard',
      'poiCard',
    ]);
    expect(blocks[0]!.attrs.genKey).toBe('d1:summary');
    expect(blocks[1]!.attrs).toMatchObject({ day: 1, genKey: 'd1:route' });
    const cards = blocks.filter((b) => b.type === 'poiCard');
    expect(cards.map((c) => c.attrs.genKey)).toEqual([
      'd1:poi:osm/node/1',
      'd1:poi:osm/node/2',
      'd1:poi:point/30.000,101.000',
    ]);
    expect(cards[2]!.attrs).toMatchObject({ provider: 'point', providerId: '', onSite: false });
  });

  it('names places in the language, with fallbacks for unnamed ones', () => {
    const events = [
      event('e1', 1, 0, { place: place('1', 'Lake', 30.6, 104.0) }),
      event('e2', 1, 1, {}),
      event('e3', 1, 2, {}),
    ];
    const photos = [photo('p1', 'e2', T0, { placeName: ' Old Town ' })];
    const draft = buildBlogDraft(base({ events, photos, language: 'zh-Hans' }));
    const names = blocksOf(1, draft)
      .filter((b) => b.type === 'poiCard')
      .map((b) => (b.attrs as { name: string }).name);
    expect(names).toEqual(['Lake-zh', 'Old Town', 'Near 30.20, 100.20']);
  });

  it('marks a place on site when a check-in there was made on site', () => {
    const events = [
      event('e1', 1, 0, { place: place('1', 'A', 30.6, 104.0) }),
      event('e2', 1, 1, { place: place('2', 'B', 30.7, 104.1) }),
    ];
    const notes = [
      note('n1', 'e1', { checkIn: true, onSite: true, text: null }),
      note('n2', 'e2', { checkIn: true, onSite: false, text: null }),
    ];
    const cards = blocksOf(1, buildBlogDraft(base({ events, notes }))).filter(
      (b) => b.type === 'poiCard',
    );
    expect(cards.map((c) => (c.attrs as { onSite: boolean }).onSite)).toEqual([true, false]);
  });

  it('quotes notes with text (voice notes by their transcript) and leaves out empty ones', () => {
    const events = [event('e1', 1, 0, { place: place('1', 'A', 30.6, 104.0) })];
    const notes = [
      note('n1', 'e1', {
        kind: 'voice',
        text: '  The lake is blue.  ',
        createdAt: T0 + 2000,
        lat: 30.6,
        lng: 104,
      }),
      note('n2', 'e1', { text: 'Early note', createdAt: T0 + 1000 }),
      note('n3', 'e1', { text: '   ' }),
      note('n4', 'e1', { kind: 'video', text: null }),
      note('n5', null, { text: 'Loose', createdAt: T0 + DAY + 5000 }),
    ];
    const draft = buildBlogDraft(base({ events, notes }));
    const quotes = draft.doc.content
      .flatMap((d) => d.content)
      .filter((b) => b.type === 'noteQuote');
    expect(quotes.map((q) => (q.attrs as { text: string }).text)).toEqual([
      'Early note',
      'The lake is blue.',
      'Loose',
    ]);
    expect(quotes[1]!.attrs).toMatchObject({
      noteId: 'n1',
      kind: 'voice',
      time: T0 + 2000,
      offsetMin: 480,
      place: 'A',
      lat: 30.6,
      lng: 104,
      genKey: 'd1:note:n1',
    });
    expect(quotes[0]!.attrs).toMatchObject({ kind: 'text', lat: null, lng: null });
    // The loose note is in the day it was made on.
    expect(draft.doc.content[1]!.content.map((b) => b.type)).toContain('noteQuote');
    expect(collectNoteIds(draft.doc).sort()).toEqual(['n1', 'n2', 'n5']);
  });

  it('picks a few photos per event, grids of at most three, and a cover', () => {
    const events = [event('e1', 1, 0, { poiId: 'poi1', place: place('1', 'A', 30.6, 104.0) })];
    const photos = Array.from({ length: 24 }, (_, i) =>
      photo(`p${String(i).padStart(2, '0')}`, 'e1', T0 + i * 60_000, {
        poiId: i === 10 ? 'poi1' : null,
        headingDeg: i === 10 || i === 11 ? 90 : null,
      }),
    );
    const draft = buildBlogDraft(base({ events, photos }));
    const blocks = blocksOf(1, draft);
    const shown = blocks.filter((b) => b.type === 'photo' || b.type === 'photoGrid');
    expect(collectPhotoIds(draft.doc)).toHaveLength(5); // 3 + floor(21 / 8)
    expect(shown.map((b) => b.type)).toEqual(['photoGrid', 'photoGrid']);
    expect(shown.map((b) => (b.attrs as { photoIds: string[] }).photoIds.length)).toEqual([3, 2]);
    expect(draft.stats.photos).toBe(5);
    // The place's own photo with a heading is in the draft and is the cover.
    expect(collectPhotoIds(draft.doc)).toContain('p10');
    expect(draft.coverPhotoId).toBe('p10');
    expect(shown[0]!.attrs.genKey).toMatch(/^d1:grid:p\d\d$/);
  });

  it('makes a single photo block for one photo, and none for photos outside an event', () => {
    const events = [event('e1', 1, 0, { place: place('1', 'A', 30.6, 104.0) })];
    const photos = [photo('only', 'e1', T0), photo('stray', null, T0 + 5)];
    const draft = buildBlogDraft(base({ events, photos }));
    expect(blocksOf(1, draft).map((b) => b.type)).toEqual(['paragraph', 'poiCard', 'photo']);
    expect(collectPhotoIds(draft.doc)).toEqual(['only']);
  });

  it('keeps a day within the photo cap', () => {
    const events = Array.from({ length: 5 }, (_, i) =>
      event(`e${i}`, 1, i, { place: place(String(i), `P${i}`, 30 + i, 100 + i) }),
    );
    const photos = events.flatMap((e, i) =>
      Array.from({ length: 40 }, (_, j) => photo(`p${i}-${j}`, e.id, T0 + i * 100_000 + j)),
    );
    const draft = buildBlogDraft(base({ events, photos, options: { maxPhotosPerDay: 12 } }));
    expect(collectPhotoIds(draft.doc).length).toBeLessThanOrEqual(12);
    // Every event still shows something.
    for (let i = 0; i < 5; i++) {
      expect(collectPhotoIds(draft.doc).some((id) => id.startsWith(`p${i}-`))).toBe(true);
    }
  });

  it('numbers the second visit of a place in a day', () => {
    const a = place('1', 'A', 30.6, 104.0);
    const events = [
      event('e1', 1, 0, { place: a }),
      event('e2', 1, 1, { place: place('2', 'B', 30.7, 104.1) }),
      event('e3', 1, 2, { place: a }),
    ];
    const keys = blocksOf(1, buildBlogDraft(base({ events })))
      .filter((b) => b.type === 'poiCard')
      .map((b) => b.attrs.genKey);
    expect(keys).toEqual(['d1:poi:osm/node/1', 'd1:poi:osm/node/2', 'd1:poi:osm/node/1#2']);
  });

  it('gives every block a unique genKey and produces a document the schema accepts', () => {
    const events = [
      event('e1', 1, 0, { poiId: 'poi1', place: place('1', 'A', 30.6, 104.0) }),
      event('e2', 2, 1, { center: { lat: 31, lng: 105 } }),
      event('e3', 2, 2, { center: { lat: 31.1, lng: 105.1 } }),
    ];
    const photos = [photo('p1', 'e1', T0), photo('p2', 'e1', T0 + 1), photo('p3', 'e2', T0 + DAY)];
    const notes = [note('n1', 'e3', { kind: 'voice' })];
    const draft = buildBlogDraft(base({ events, photos, notes }));
    expect(validateDoc(draft.doc)).toEqual({ ok: true, doc: draft.doc });
    const keys = draft.doc.content.flatMap((d) => [
      d.attrs.genKey,
      ...d.content.map((b) => b.attrs.genKey),
    ]);
    expect(keys.every((k) => k !== null)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('describes the trip: dates, distance, origin and destination, and the banner numbers', () => {
    const events = [
      event('e1', 1, 0, { place: place('1', 'Chengdu', 30.6, 104.0) }),
      event('e2', 3, 1, { place: place('2', 'Yading', 28.4, 100.3) }),
    ];
    const photos = [photo('p1', 'e1', T0)];
    const draft = buildBlogDraft(base({ events, photos }));
    expect(draft.tripSummary).toEqual({
      startAt: T0,
      endAt: T0 + 2 * DAY,
      offsetMin: 480,
      distanceM: 786_000,
      originName: 'Chengdu',
      destinationName: 'Yading',
    });
    expect(draft.stats).toEqual({ days: 3, stops: 2, photos: 1 });
    expect(docStats(draft.doc)).toEqual(draft.stats);
    expect(extractStops(draft.doc).map((s) => s.day)).toEqual([1, 3]);
  });

  it('has no destination when the trip has one place', () => {
    const draft = buildBlogDraft(
      base({ events: [event('e1', 1, 0, { place: place('1', 'Chengdu', 30.6, 104.0) })] }),
    );
    expect(draft.tripSummary.originName).toBe('Chengdu');
    expect(draft.tripSummary.destinationName).toBeNull();
  });

  it('is stable: the same input gives the same draft, and merging it into itself changes nothing', () => {
    const events = [event('e1', 1, 0, { place: place('1', 'A', 30.6, 104.0) })];
    const photos = Array.from({ length: 9 }, (_, i) => photo(`p${i}`, 'e1', T0 + i));
    const one = buildBlogDraft(base({ events, photos }));
    const two = buildBlogDraft(base({ events, photos }));
    expect(two).toEqual(one);
    expect(mergeRegenerated(one.doc, two.doc)).toEqual(one.doc);
  });

  it('regenerating after new photos keeps what the user edited', () => {
    const events = [event('e1', 1, 0, { place: place('1', 'A', 30.6, 104.0) })];
    const photos = [photo('p1', 'e1', T0)];
    const first = buildBlogDraft(base({ events, photos }));
    // The user rewrites the summary of day 1.
    const edited = clone(first.doc);
    const summary = edited.content[0]!.content[0]!;
    summary.attrs.edited = true;
    (summary as { content?: unknown }).content = [{ type: 'text', text: 'My own words' }];
    const more = buildBlogDraft(
      base({ events, photos: [...photos, photo('p2', 'e1', T0 + 1), photo('p3', 'e1', T0 + 2)] }),
    );
    const merged = mergeRegenerated(edited, more.doc);
    expect(merged.content[0]!.content[0]).toEqual(summary);
    expect(collectPhotoIds(merged).sort()).toEqual(['p1', 'p2', 'p3']);
  });

  it('is a document the editor accepts, and round-trips through its schema', () => {
    const events = [
      event('e1', 1, 0, { poiId: 'poi1', place: place('1', 'A', 30.6, 104.0) }),
      event('e2', 1, 1, { center: { lat: 31, lng: 105 } }),
      event('e3', 2, 2, { place: place('3', 'C', 29.5, 100.5) }),
    ];
    const photos = Array.from({ length: 12 }, (_, i) => photo(`p${i}`, 'e1', T0 + i));
    const notes = [note('n1', 'e1', { kind: 'voice' }), note('n2', null, { createdAt: T0 + DAY })];
    const draft = buildBlogDraft(base({ events, photos, notes }));
    const schema = getSchema(blogExtensions());
    const node = schema.nodeFromJSON(draft.doc);
    node.check();
    expect(validateDoc(node.toJSON())).toEqual({ ok: true, doc: draft.doc });
  });
});

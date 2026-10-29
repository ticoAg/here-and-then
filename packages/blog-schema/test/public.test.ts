import { approximateLocation, type PublicOptions } from '@hereandthen/core';
import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  collectPhotoIds,
  daySection,
  extractStops,
  genKeys,
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  poiCard,
  routeMap,
  toPublicDoc,
  validateDoc,
  type BlogBlock,
  type BlogDoc,
} from '../src';
import { generatedDraft } from './fixtures';

const options: Pick<PublicOptions, 'location' | 'time'> = { location: 'exact', time: 'date' };
const home = { lat: 30.0, lng: 100.27, radiusM: 500 }; // around "Litang" of the fixture
const blocksOf = (doc: BlogDoc, day = 0): BlogBlock[] => doc.content[day]?.content ?? [];

describe('toPublicDoc: photos', () => {
  it('drops photos that are not public now, keeps the rest', () => {
    const pub = toPublicDoc(generatedDraft(), {
      visiblePhotoIds: ['p1', 'p3'],
      zones: [],
      options,
    });
    expect(collectPhotoIds(pub)).toEqual(['p1', 'p3']);
    // p2 and p4 are gone: the grid of three has p3 left and becomes a photo.
    expect(blocksOf(pub).some((b) => b.type === 'photoGrid')).toBe(false);
  });

  it('turns a grid with one photo left into a photo, and removes an empty one', () => {
    const doc = blogDoc([
      daySection(1, '', [photoGrid(['a', 'b']), photoGrid(['c', 'd']), photo('e', 'caption')]),
    ]);
    const pub = toPublicDoc(doc, { visiblePhotoIds: new Set(['b', 'e']), zones: [], options });
    expect(blocksOf(pub).map((b) => b.type)).toEqual(['photo', 'photo']);
    expect(blocksOf(pub)[0]).toMatchObject({ attrs: { photoId: 'b', caption: '' } });
    expect(blocksOf(pub)[1]).toMatchObject({ attrs: { photoId: 'e', caption: 'caption' } });
  });

  it('shows no photo at all when none is public', () => {
    const pub = toPublicDoc(generatedDraft(), { visiblePhotoIds: [], zones: [], options });
    expect(collectPhotoIds(pub)).toEqual([]);
    expect(validateDoc(pub).ok).toBe(true);
  });
});

describe('toPublicDoc: places', () => {
  const draft = () =>
    blogDoc([
      daySection(1, 'Day', [
        poiCard({
          provider: 'osm',
          providerId: 'node/1',
          name: 'Temple',
          lat: 30.0001,
          lng: 100.2701,
        }),
        poiCard({
          provider: 'custom',
          providerId: 'c1',
          name: 'Camp',
          lat: 31.123456,
          lng: 101.654321,
        }),
        poiCard({
          provider: 'point',
          providerId: '',
          name: 'Roadside',
          lat: 32.123456,
          lng: 102.654321,
        }),
      ]),
    ]);

  it('drops a stop inside a privacy zone, by its exact position', () => {
    const pub = toPublicDoc(draft(), { visiblePhotoIds: [], zones: [home], options });
    expect(extractStops(pub).map((s) => s.name)).toEqual(['Camp', 'Roadside']);
  });

  it('keeps OSM places exact, always snaps custom places, and snaps points only for ~500 m', () => {
    const exact = extractStops(toPublicDoc(draft(), { visiblePhotoIds: [], zones: [], options }));
    expect(exact[0]).toMatchObject({ lat: 30.0001, lng: 100.2701 });
    expect(exact[1]).toMatchObject(approximateLocation({ lat: 31.123456, lng: 101.654321 }));
    expect(exact[2]).toMatchObject({ lat: 32.123456, lng: 102.654321 });

    const approx = extractStops(
      toPublicDoc(draft(), {
        visiblePhotoIds: [],
        zones: [],
        options: { location: 'approx500m', time: 'date' },
      }),
    );
    expect(approx[0]).toMatchObject({ lat: 30.0001, lng: 100.2701 });
    expect(approx[2]).toMatchObject(approximateLocation({ lat: 32.123456, lng: 102.654321 }));
    expect(approx[2]).not.toMatchObject({ lat: 32.123456 });
  });
});

describe('toPublicDoc: notes', () => {
  const quote = (patch = {}) =>
    noteQuote({
      noteId: 'secret-note-id',
      text: 'The lake is milky blue.',
      kind: 'voice',
      time: 1_760_000_123_456,
      offsetMin: 480,
      place: 'Milk Lake',
      lat: 29.1,
      lng: 100.3,
      ...patch,
    });
  const publish = (block: BlogBlock, opts = options, zones = [] as (typeof home)[]) =>
    blocksOf(
      toPublicDoc(blogDoc([daySection(1, '', [block])]), {
        visiblePhotoIds: [],
        zones,
        options: opts,
      }),
    )[0];

  it('removes the note id and the exact position, keeps the text', () => {
    expect(publish(quote())).toMatchObject({
      type: 'noteQuote',
      attrs: {
        noteId: null,
        lat: null,
        lng: null,
        text: 'The lake is milky blue.',
        place: 'Milk Lake',
      },
    });
  });

  it('shows no time with date precision, the minute with minute precision', () => {
    expect(publish(quote())).toMatchObject({ attrs: { time: null, offsetMin: null } });
    expect(publish(quote(), { location: 'exact', time: 'minute' })).toMatchObject({
      attrs: { time: 1_760_000_100_000, offsetMin: 480 },
    });
  });

  it('removes the place label of a note made inside a privacy zone, keeps the quote', () => {
    const inside = quote({ lat: home.lat, lng: home.lng });
    expect(publish(inside, options, [home])).toMatchObject({
      attrs: { place: null, text: 'The lake is milky blue.' },
    });
  });
});

describe('toPublicDoc: bookkeeping and shape', () => {
  it('clears genKey and edited everywhere, and the collapsed state', () => {
    const doc = generatedDraft();
    doc.content[0]!.attrs.collapsed = true;
    doc.content[0]!.content[0] = {
      ...doc.content[0]!.content[0]!,
      attrs: { genKey: 'd1:note:secret', edited: true },
    } as BlogBlock;
    const pub = toPublicDoc(doc, { visiblePhotoIds: ['p1', 'p2', 'p3', 'p4'], zones: [], options });
    expect(JSON.stringify(pub)).not.toContain('secret');
    for (const day of pub.content) {
      expect(day.attrs).toMatchObject({ genKey: null, edited: false, collapsed: false });
      for (const b of day.content) expect(b.attrs).toMatchObject({ genKey: null, edited: false });
    }
  });

  it('keeps the days and the route map blocks, and does not change its input', () => {
    const doc = generatedDraft();
    const before = JSON.stringify(doc);
    const pub = toPublicDoc(doc, { visiblePhotoIds: [], zones: [], options });
    expect(JSON.stringify(doc)).toBe(before);
    expect(pub.content.map((d) => d.attrs.title)).toEqual(['Chengdu to Xinduqiao', 'Litang']);
    expect(blocksOf(pub).some((b) => b.type === 'routeMap')).toBe(true);
    expect(blocksOf(pub).find((b) => b.type === 'paragraph')).toEqual(
      paragraph('Left town at seven.'),
    );
    expect(routeMap(1, { genKey: genKeys.route(1) }).attrs.day).toBe(1);
    expect(validateDoc(pub).ok).toBe(true);
  });

  it('keeps an empty day when everything in it was dropped', () => {
    const doc = blogDoc([daySection(1, 'Only photos', [photo('x')])]);
    const pub = toPublicDoc(doc, { visiblePhotoIds: [], zones: [], options });
    expect(pub.content).toHaveLength(1);
    expect(blocksOf(pub)).toEqual([]);
  });
});

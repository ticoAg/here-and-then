import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  collectNoteIds,
  collectPhotoIds,
  daySection,
  extractStops,
  genKeys,
  hasPlacePage,
  heading,
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  plainTextExcerpt,
  poiCard,
  renderRouteSvg,
  withOccurrence,
} from '../src';
import { generatedDraft } from './fixtures';

const poi = (id: string, name: string, extra = {}) =>
  poiCard({ provider: 'osm', providerId: id, name, lat: 1, lng: 2, ...extra });

describe('extractStops', () => {
  it('lists the poiCards in reading order with their day', () => {
    const stops = extractStops(generatedDraft());
    expect(stops.map((s) => [s.ord, s.day, s.name])).toEqual([
      [0, 1, 'Zheduo Pass'],
      [1, 2, 'Litang'],
    ]);
    expect(stops[0]).toMatchObject({ provider: 'osm', providerId: 'node/100', onSite: true });
  });

  it('counts the same place twice in a row in one day once, and keeps onSite', () => {
    const doc = blogDoc([
      daySection(1, '', [
        poi('node/1', 'A'),
        poi('node/1', 'A', { onSite: true }),
        poi('node/2', 'B'),
        poi('node/1', 'A'),
      ]),
      daySection(2, '', [poi('node/1', 'A')]),
    ]);
    const stops = extractStops(doc);
    expect(stops.map((s) => `${s.day}:${s.providerId}`)).toEqual([
      '1:node/1',
      '1:node/2',
      '1:node/1',
      '2:node/1',
    ]);
    expect(stops[0]?.onSite).toBe(true);
    expect(stops.map((s) => s.ord)).toEqual([0, 1, 2, 3]);
  });

  it('tells points apart by position and says which stops have a place page', () => {
    const point = (lat: number) =>
      poiCard({ provider: 'point', providerId: '', name: 'Roadside', lat, lng: 2 });
    const stops = extractStops(blogDoc([daySection(1, '', [point(1), point(1), point(3)])]));
    expect(stops).toHaveLength(2);
    expect(stops.map(hasPlacePage)).toEqual([false, false]);
    expect(hasPlacePage({ provider: 'osm' })).toBe(true);
    expect(hasPlacePage({ provider: 'custom' })).toBe(false);
  });

  it('has no stops without cards', () => {
    expect(extractStops(blogDoc([daySection(1, '', [paragraph('x')])]))).toEqual([]);
  });
});

describe('collect', () => {
  it('lists photo ids once in reading order, and the note ids', () => {
    const doc = blogDoc([
      daySection(1, '', [
        photo('a'),
        photoGrid(['b', 'a', 'c']),
        noteQuote({ text: 't', noteId: 'n1' }),
      ]),
      daySection(2, '', [
        photo('c'),
        photo('d'),
        noteQuote({ text: 't', noteId: 'n1' }),
        noteQuote({ text: 'u' }),
      ]),
    ]);
    expect(collectPhotoIds(doc)).toEqual(['a', 'b', 'c', 'd']);
    expect(collectNoteIds(doc)).toEqual(['n1']);
  });
});

describe('plainTextExcerpt', () => {
  const doc = blogDoc([
    daySection(1, '', [
      heading('Morning'),
      paragraph('Left   town\nat seven.'),
      photo('a', 'not text'),
      noteQuote({ text: 'Quoted words.' }),
    ]),
  ]);
  it('joins paragraphs, headings and quotes without captions', () => {
    expect(plainTextExcerpt(doc, 200)).toBe('Morning Left town at seven. Quoted words.');
  });
  it('cuts at the limit with an ellipsis, not inside a surrogate pair', () => {
    expect(plainTextExcerpt(doc, 10)).toBe('Morning Le…');
    const emoji = blogDoc([daySection(1, '', [paragraph('😀😀😀😀😀')])]);
    expect(plainTextExcerpt(emoji, 3)).toBe('😀…');
  });
  it('is empty for a document without text', () => {
    expect(plainTextExcerpt(blogDoc([daySection(1, '')]), 100)).toBe('');
  });
});

describe('gen keys', () => {
  it('name the same thing the same way, and are unique per day', () => {
    expect(genKeys.poi(2, 'osm', 'node/123')).toBe('d2:poi:osm/node/123');
    expect(genKeys.route(null)).toBe('route:all');
    expect(genKeys.route(3)).toBe('d3:route');
    expect(withOccurrence('d1:poi:osm/node/1', 1)).toBe('d1:poi:osm/node/1');
    expect(withOccurrence('d1:poi:osm/node/1', 2)).toBe('d1:poi:osm/node/1#2');
  });
});

describe('renderRouteSvg', () => {
  it('draws numbered dots joined by a line, inside the box', () => {
    const svg = renderRouteSvg([
      { lat: 30, lng: 100 },
      { lat: 31, lng: 101 },
      { lat: 30.5, lng: 102 },
    ]);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('<polyline');
    expect(svg.match(/<circle/g)).toHaveLength(3);
    for (const m of svg.matchAll(/cx="([\d.]+)" cy="([\d.]+)"/g)) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(0);
      expect(Number(m[1])).toBeLessThanOrEqual(640);
      expect(Number(m[2])).toBeGreaterThanOrEqual(0);
      expect(Number(m[2])).toBeLessThanOrEqual(360);
    }
  });

  it('puts north up', () => {
    const svg = renderRouteSvg([
      { lat: 30, lng: 100 },
      { lat: 31, lng: 100 },
    ]);
    const ys = [...svg.matchAll(/cy="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(ys[1]).toBeLessThan(ys[0] as number);
  });

  it('handles one point, no points, and escapes the label', () => {
    expect(renderRouteSvg([{ lat: 1, lng: 1 }])).toContain('cx="320" cy="180"');
    expect(renderRouteSvg([])).not.toContain('<circle');
    expect(renderRouteSvg([], { label: '"><script>' })).not.toContain('<script>');
  });
});

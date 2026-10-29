import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  daySection,
  extractStops,
  paragraph,
  poiCard,
  poiCardNumbers,
  type BlogBlock,
} from '../src';
import { generatedDraft } from './fixtures';

const osm = (id: string, name = id) =>
  poiCard({ provider: 'osm', providerId: id, name, lat: 1, lng: 2 });
const point = (lat: number, lng: number) =>
  poiCard({ provider: 'point', providerId: '', name: 'Spot', lat, lng });

describe('poiCardNumbers', () => {
  it('numbers the cards like the route does', () => {
    const doc = blogDoc([
      daySection(1, '', [osm('node/1'), paragraph('x'), osm('node/2')]),
      daySection(2, '', [osm('node/3')]),
    ]);
    expect(poiCardNumbers(doc)).toEqual([1, 2, 3]);
  });

  it('gives a repeated card the number of the place before it', () => {
    const doc = blogDoc([
      daySection(1, '', [osm('node/1'), osm('node/1'), osm('node/2'), point(5, 6), point(5, 6)]),
      // The same place on the next day, and again later, are stops of their own.
      daySection(2, '', [osm('node/2'), osm('node/1'), osm('node/2')]),
    ]);
    expect(poiCardNumbers(doc)).toEqual([1, 1, 2, 3, 3, 4, 5, 6]);
  });

  it('ends at the number of stops of the route', () => {
    for (const doc of [
      generatedDraft(),
      blogDoc([daySection(1, '', [osm('a'), osm('a'), osm('b'), osm('a')] as BlogBlock[])]),
      blogDoc([daySection(1, '', [])]),
    ]) {
      const numbers = poiCardNumbers(doc);
      expect(Math.max(0, ...numbers)).toBe(extractStops(doc).length);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { countGalleryFacets, filterGalleryPhotos, NO_GALLERY_FILTER } from '../src';

const photos = [
  { id: 'a', lat: 1, lng: 2, headingDeg: 90 },
  { id: 'b', lat: 1, lng: 2, headingDeg: null },
  { id: 'c', lat: null, lng: null, headingDeg: null },
  { id: 'd', lat: 1, lng: null, headingDeg: 0 }, // half a position is no position
];
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);

describe('filterGalleryPhotos', () => {
  it('passes everything through unchanged without a filter', () => {
    expect(filterGalleryPhotos(photos, NO_GALLERY_FILTER)).toBe(photos);
  });

  it('filters by position', () => {
    expect(ids(filterGalleryPhotos(photos, { location: 'known', heading: 'any' }))).toEqual([
      'a',
      'b',
    ]);
    expect(ids(filterGalleryPhotos(photos, { location: 'unknown', heading: 'any' }))).toEqual([
      'c',
      'd',
    ]);
  });

  it('treats heading 0 as a known heading', () => {
    expect(ids(filterGalleryPhotos(photos, { location: 'any', heading: 'known' }))).toEqual([
      'a',
      'd',
    ]);
    expect(ids(filterGalleryPhotos(photos, { location: 'any', heading: 'unknown' }))).toEqual([
      'b',
      'c',
    ]);
  });

  it('combines both and may end up empty', () => {
    expect(ids(filterGalleryPhotos(photos, { location: 'known', heading: 'known' }))).toEqual([
      'a',
    ]);
    expect(filterGalleryPhotos(photos, { location: 'unknown', heading: 'unknown' })).toHaveLength(
      1,
    );
    expect(filterGalleryPhotos(photos.slice(2, 3), { location: 'known', heading: 'any' })).toEqual(
      [],
    );
  });
});

describe('countGalleryFacets', () => {
  it('counts both dimensions of the whole list', () => {
    expect(countGalleryFacets(photos)).toEqual({
      total: 4,
      withLocation: 2,
      withoutLocation: 2,
      withHeading: 2,
      withoutHeading: 2,
    });
    expect(countGalleryFacets([]).total).toBe(0);
  });
});

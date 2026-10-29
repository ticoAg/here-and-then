import { describe, expect, it } from 'vitest';
import {
  parsePublicPhotosQuery,
  publicImagePath,
  publicPhotosQueryString,
  PUBLIC_PHOTOS_MAX_LIMIT,
} from '../src';

/** A minimal stand-in for URLSearchParams (the core package has no DOM types). */
const params = (query: string) => {
  const map = new Map(
    query
      .split('&')
      .filter(Boolean)
      .map((kv) => kv.split('=') as [string, string]),
  );
  return { get: (name: string) => map.get(name) ?? null };
};

describe('public photos query', () => {
  it('round-trips through the query string', () => {
    const q = {
      bbox: { west: 139.7, south: 35.6, east: 139.8, north: 35.7 },
      since: 1_700_000_000_000,
      headingOnly: true,
      limit: 100,
    };
    expect(parsePublicPhotosQuery(params(publicPhotosQueryString(q)))).toEqual(q);
  });

  it('rejects a `since` that is not an instant a Date can hold', () => {
    const parse = (s: string) => parsePublicPhotosQuery(params(s));
    expect(parse('bbox=1,2,3,4&since=8640000000000000')?.since).toBe(8.64e15);
    expect(parse('bbox=1,2,3,4&since=8640000000000001')).toBeNull();
    expect(parse('bbox=1,2,3,4&since=9000000000000000')).toBeNull();
    expect(parse('bbox=1,2,3,4&since=1e300')).toBeNull();
    expect(parse('bbox=1,2,3,4&since=-1')).toBeNull();
  });

  it('needs a valid bbox and caps the limit', () => {
    const parse = (s: string) => parsePublicPhotosQuery(params(s));
    expect(parse('')).toBeNull();
    expect(parse('bbox=1,2,3')).toBeNull();
    expect(parse('bbox=1,2,3,x')).toBeNull();
    expect(parse('bbox=1,50,3,40')).toBeNull(); // south above north
    expect(parse('bbox=1,2,300,4')).toBeNull();
    expect(parse('bbox=1,2,3,4&limit=0')).toBeNull();
    expect(parse('bbox=1,2,3,4&limit=99999')?.limit).toBe(PUBLIC_PHOTOS_MAX_LIMIT);
    // west > east is a box across the antimeridian, which is allowed.
    expect(parse('bbox=170,-10,-170,10')?.bbox).toEqual({
      west: 170,
      south: -10,
      east: -170,
      north: 10,
    });
  });
});

describe('publicImagePath', () => {
  it('builds the image route', () => {
    expect(publicImagePath('abc', 'thumb')).toBe('/public/photos/abc/image?variant=thumb');
    expect(publicImagePath('a/b', 'display')).toBe('/public/photos/a%2Fb/image?variant=display');
  });
});

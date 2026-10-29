import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX_LENGTH,
  decodePageCursor,
  encodePageCursor,
  parseCommentBody,
  parseFavoriteBody,
  parseFollowBody,
  parsePageQuery,
  parsePlaceRef,
  parsePlaceTarget,
  parsePublicBlogsQuery,
  parsePublicPlaceQuery,
  placeTarget,
  publicBlogCommentsPath,
  publicBlogPath,
  publicBlogsQueryString,
  publicPhotoPath,
  publicPlacePath,
  publicPlaceQueryString,
  publicSameSpotPath,
  publicUserPath,
  webBlogPath,
  webPlacePath,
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

describe('paths', () => {
  it('encodes ids, and a provider id with a slash is one segment', () => {
    expect(publicBlogPath('b 1')).toBe('/public/blogs/b%201');
    expect(publicBlogCommentsPath('b1')).toBe('/public/blogs/b1/comments');
    expect(publicUserPath('u1')).toBe('/public/users/u1');
    expect(publicPhotoPath('p1')).toBe('/public/photos/p1');
    expect(publicSameSpotPath('p1')).toBe('/public/photos/p1/same-spot');
    expect(publicPlacePath('osm', 'node/123')).toBe('/public/places/osm/node%2F123');
  });

  it('builds the Web share paths the web Worker serves', () => {
    expect(webBlogPath('b1')).toBe('/b/b1');
    expect(webPlacePath('osm', 'node/123')).toBe('/p/osm/node%2F123');
  });
});

describe('places', () => {
  it('accepts OSM ids and custom ids only in their own form', () => {
    expect(parsePlaceRef('osm', 'node/123')).toEqual({ provider: 'osm', providerId: 'node/123' });
    expect(parsePlaceRef('osm', 'way/9')).not.toBeNull();
    expect(parsePlaceRef('osm', 'relation/9')).not.toBeNull();
    expect(parsePlaceRef('osm', 'node/0')).toBeNull();
    expect(parsePlaceRef('osm', 'node/12a')).toBeNull();
    expect(parsePlaceRef('osm', 'poi/12')).toBeNull();
    expect(parsePlaceRef('osm', '../etc')).toBeNull();
    expect(parsePlaceRef('custom', 'abc-123_X')).not.toBeNull();
    expect(parsePlaceRef('custom', 'a/b')).toBeNull();
    expect(parsePlaceRef('google', 'x')).toBeNull();
    expect(parsePlaceRef(undefined, undefined)).toBeNull();
  });

  it('round-trips a favorites target', () => {
    const t = placeTarget('osm', 'node/123');
    expect(t).toBe('osm:node/123');
    expect(parsePlaceTarget(t)).toEqual({ provider: 'osm', providerId: 'node/123' });
    expect(parsePlaceTarget('nonsense')).toBeNull();
    expect(parsePlaceTarget('osm:')).toBeNull();
  });
});

describe('paging', () => {
  it('caps the limit and rejects bad values', () => {
    expect(parsePageQuery(params('limit=500'))).toEqual({ limit: 50 });
    expect(parsePageQuery(params('limit=500'), 200)).toEqual({ limit: 200 });
    expect(parsePageQuery(params(''))).toEqual({});
    expect(parsePageQuery(params('limit=0'))).toBeNull();
    expect(parsePageQuery(params('limit=x'))).toBeNull();
    expect(parsePageQuery(params('cursor='))).toBeNull();
    expect(parsePageQuery(params(`cursor=${'a'.repeat(201)}`))).toBeNull();
  });

  it('encodes and decodes the time/id cursor', () => {
    const c = encodePageCursor(1_760_000_000_000.9, 'b-1_x');
    expect(c).toBe('1760000000000:b-1_x');
    expect(decodePageCursor(c)).toEqual({ t: 1_760_000_000_000, id: 'b-1_x' });
    expect(decodePageCursor('x:y')).toBeNull();
    expect(decodePageCursor(':id')).toBeNull();
    expect(decodePageCursor('12:a b')).toBeNull();
  });
});

describe('parsePublicBlogsQuery', () => {
  it('needs a bbox or an author', () => {
    expect(parsePublicBlogsQuery(params(''))).toBeNull();
    expect(parsePublicBlogsQuery(params('limit=5'))).toBeNull();
    expect(parsePublicBlogsQuery(params('bbox=100,20,121,31'))).toEqual({
      bbox: { west: 100, south: 20, east: 121, north: 31 },
    });
    expect(parsePublicBlogsQuery(params('authorId=u1&limit=10'))).toEqual({
      authorId: 'u1',
      limit: 10,
    });
    // A blog list builds every blog from its document: the page is cut shorter than other lists.
    expect(parsePublicBlogsQuery(params('authorId=u1&limit=500'))?.limit).toBe(20);
  });

  it('rejects an invalid bbox, author or cursor', () => {
    expect(parsePublicBlogsQuery(params('bbox=1,2,3'))).toBeNull();
    expect(parsePublicBlogsQuery(params('bbox=1,95,3,99'))).toBeNull();
    expect(parsePublicBlogsQuery(params('bbox=1,2,3,4&authorId=a b'))).toBeNull();
    expect(parsePublicBlogsQuery(params('bbox=170,-10,-170,10'))).not.toBeNull(); // antimeridian
  });

  it('round-trips through the query string', () => {
    const q = {
      bbox: { west: 1, south: 2, east: 3, north: 4 },
      authorId: 'u1',
      limit: 5,
      cursor: '1:b',
    };
    const s = publicBlogsQueryString(q);
    expect(s).toBe('bbox=1,2,3,4&authorId=u1&limit=5&cursor=1%3Ab');
    expect(parsePublicBlogsQuery(params(s.replace('%3A', ':')))).toEqual(q);
  });
});

describe('parsePublicPlaceQuery', () => {
  it('defaults to all photos', () => {
    expect(parsePublicPlaceQuery(params(''))).toEqual({ range: 'all' });
  });

  it('reads the filter, the hint and the page', () => {
    expect(parsePublicPlaceQuery(params('range=season&limit=30'))).toEqual({
      range: 'season',
      limit: 30,
    });
    expect(parsePublicPlaceQuery(params('lat=30.2&lng=120.1&name=Broken'))).toEqual({
      range: 'all',
      hint: { lat: 30.2, lng: 120.1, name: 'Broken' },
    });
  });

  it('rejects unknown filters and half or invalid hints', () => {
    expect(parsePublicPlaceQuery(params('range=year'))).toBeNull();
    expect(parsePublicPlaceQuery(params('lat=30'))).toBeNull();
    expect(parsePublicPlaceQuery(params('lat=95&lng=1'))).toBeNull();
    expect(parsePublicPlaceQuery(params('lat=x&lng=1'))).toBeNull();
  });

  it('ignores the removed slot param, valid or not, so older clients keep working', () => {
    expect(parsePublicPlaceQuery(params('range=season&slot=sunset'))).toEqual({ range: 'season' });
    expect(parsePublicPlaceQuery(params('slot=noon'))).toEqual({ range: 'all' });
  });

  it('builds the query string', () => {
    expect(publicPlaceQueryString({ range: 'recent30d' })).toBe('range=recent30d');
    expect(publicPlaceQueryString({ range: 'all', hint: { lat: 1, lng: 2, name: 'A B' } })).toBe(
      'range=all&lat=1&lng=2&name=A%20B',
    );
  });
});

describe('social bodies', () => {
  it('parses a favorite for a blog or a place', () => {
    expect(parseFavoriteBody({ kind: 'blog', target: 'b1', favorited: true })).toEqual({
      kind: 'blog',
      target: 'b1',
      favorited: true,
    });
    expect(
      parseFavoriteBody({ kind: 'place', target: 'osm:node/1', favorited: false }),
    ).not.toBeNull();
    expect(parseFavoriteBody({ kind: 'place', target: 'b1', favorited: true })).toBeNull();
    expect(parseFavoriteBody({ kind: 'blog', target: 'osm:node/1', favorited: true })).toBeNull();
    expect(parseFavoriteBody({ kind: 'photo', target: 'p', favorited: true })).toBeNull();
    expect(parseFavoriteBody({ kind: 'blog', target: 'b1' })).toBeNull();
    expect(parseFavoriteBody(null)).toBeNull();
  });

  it('parses a follow', () => {
    expect(parseFollowBody({ userId: 'u1', following: true })).toEqual({
      userId: 'u1',
      following: true,
    });
    expect(parseFollowBody({ userId: 'u 1', following: true })).toBeNull();
    expect(parseFollowBody({ userId: 'u1', following: 1 })).toBeNull();
  });

  it('parses a comment: trimmed plain text of 1 to 500 characters', () => {
    expect(parseCommentBody({ blogId: 'b1', body: '  hello \n world  ' })).toEqual({
      blogId: 'b1',
      body: 'hello \n world',
    });
    expect(parseCommentBody({ blogId: 'b1', body: '   ' })).toBeNull();
    expect(parseCommentBody({ blogId: 'b1', body: 'a'.repeat(COMMENT_MAX_LENGTH) })).not.toBeNull();
    expect(parseCommentBody({ blogId: 'b1', body: 'a'.repeat(COMMENT_MAX_LENGTH + 1) })).toBeNull();
    // Counted in characters, not UTF-16 units.
    expect(
      parseCommentBody({ blogId: 'b1', body: '😀'.repeat(COMMENT_MAX_LENGTH) }),
    ).not.toBeNull();
    expect(parseCommentBody({ blogId: 'b1', body: 'a\u0000b' })).toBeNull();
    expect(parseCommentBody({ blogId: 'b/1', body: 'x' })).toBeNull();
    expect(parseCommentBody({ blogId: 'b1', body: 5 })).toBeNull();
  });
});

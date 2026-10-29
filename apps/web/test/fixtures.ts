import type {
  PublicBlogDto,
  PublicPhotoDto,
  PublicPlaceDto,
  PublicStopDto,
} from '@hereandthen/core';

// DTOs as the API Worker answers them (packages/core/src/public-blog-api.ts), for the mocked `API`
// binding. Imported by the mock, which runs outside the Worker, so only types come from packages.

const meta = { genKey: null, edited: false };
const text = (value: string) => [{ type: 'text' as const, text: value }];

export const XSS = '<script>alert(1)</script>';

export function photo(id: string, overrides: Partial<PublicPhotoDto> = {}): PublicPhotoDto {
  return {
    id,
    lat: 30.25,
    lng: 120.15,
    approx: false,
    headingDeg: 270,
    takenAt: null,
    takenOffsetMin: null,
    takenDate: '2026-10-05',
    photographer: { id: 'u1', name: 'lin.walks' },
    width: 2048,
    height: 1365,
    ...overrides,
  };
}

const stops: PublicStopDto[] = [
  {
    ord: 0,
    day: 1,
    provider: 'osm',
    providerId: 'node/123',
    name: 'Broken Bridge',
    lat: 30.258,
    lng: 120.15,
    kind: 'tourism',
    onSite: true,
    hasPlacePage: true,
  },
  {
    ord: 1,
    day: 1,
    provider: 'custom',
    providerId: 'c1',
    name: 'My secret bench',
    lat: 30.25,
    lng: 120.14,
    kind: null,
    onSite: false,
    hasPlacePage: false,
  },
  {
    ord: 2,
    day: 2,
    provider: 'point',
    providerId: '',
    name: 'Somewhere',
    lat: 30.24,
    lng: 120.13,
    kind: null,
    onSite: false,
    hasPlacePage: false,
  },
];

export function blogDto(overrides: { title?: string; authorName?: string } = {}): PublicBlogDto {
  const title = overrides.title ?? 'A day around West Lake';
  const authorName = overrides.authorName ?? 'lin.walks';
  return {
    blog: {
      id: 'b1',
      title,
      coverPhotoId: 'p1',
      author: { id: 'u1', name: authorName },
      publishedAt: Date.UTC(2026, 9, 6),
      startDate: '2026-10-05',
      endDate: '2026-10-06',
      dayCount: 2,
      distanceM: 14200,
      originName: 'Hangzhou',
      destinationName: 'West Lake',
      photoCount: 2,
      excerpt: 'We walked from the bridge to the causeway.',
      stops,
      favoriteCount: 3,
      commentCount: 1,
    },
    doc: {
      type: 'doc',
      content: [
        {
          type: 'daySection',
          attrs: { ...meta, day: 1, title: 'Morning', collapsed: false },
          content: [
            { type: 'paragraph', attrs: meta, content: text(`Hello ${XSS} & <b>bold</b>`) },
            { type: 'photo', attrs: { ...meta, photoId: 'p1', caption: 'The "bridge"' } },
            { type: 'photo', attrs: { ...meta, photoId: 'gone', caption: 'Withdrawn' } },
            {
              type: 'poiCard',
              attrs: {
                ...meta,
                provider: 'osm',
                providerId: 'node/123',
                name: 'Broken Bridge',
                lat: 30.258,
                lng: 120.15,
                kind: 'tourism',
                onSite: true,
              },
            },
            {
              type: 'poiCard',
              attrs: {
                ...meta,
                provider: 'custom',
                providerId: 'c1',
                name: 'My secret bench',
                lat: 30.25,
                lng: 120.14,
                kind: null,
                onSite: false,
              },
            },
            { type: 'routeMap', attrs: { ...meta, day: 1 } },
          ],
        },
        {
          type: 'daySection',
          attrs: { ...meta, day: 2, title: '', collapsed: false },
          content: [
            { type: 'photoGrid', attrs: { ...meta, photoIds: ['p1', 'p2'] } },
            {
              type: 'noteQuote',
              attrs: {
                ...meta,
                noteId: null,
                text: 'Sunset over the lake',
                kind: 'voice',
                time: Date.UTC(2026, 9, 6, 10, 16),
                offsetMin: 480,
                place: null,
                lat: null,
                lng: null,
              },
            },
          ],
        },
      ],
    },
    photos: [photo('p1'), photo('p2')],
    viewer: null,
  };
}

/** The place page DTO. `echo` goes into the subtitle so a test can see the query the API got. */
export function placeDto(
  echo: string,
  overrides: { name?: string; photos?: PublicPhotoDto[]; withDevice?: boolean } = {},
): PublicPlaceDto {
  const photos = overrides.photos ?? [
    photo(
      'p1',
      overrides.withDevice
        ? { device: { make: 'Apple', model: 'iPhone 15', focalLengthMm: 24 } }
        : {},
    ),
    photo('p2', { photographer: { id: 'u2', name: 'kite' }, headingDeg: null }),
  ];
  return {
    place: {
      provider: 'osm',
      providerId: 'node/123',
      name: overrides.name ?? 'Broken Bridge',
      names: { en: 'Broken Bridge' },
      kind: 'tourism',
      lat: 30.258,
      lng: 120.15,
      subtitle: echo,
    },
    filter: { range: 'all', slot: null },
    counts: { photos: photos.length, photographers: 2, allPhotos: 40 },
    photos,
    nextCursor: 'cursor-2',
    headings: { buckets: [0, 0, 0, 0, 0, 1, 8, 2], unknown: 1, known: 11, dominant: 'W' },
    routes: [
      {
        blogId: 'b1',
        title: 'A day around West Lake',
        author: { id: 'u1', name: 'lin.walks' },
        distanceM: 14200,
        stopCount: 5,
        dayCount: 1,
        coverPhotoId: 'p1',
      },
    ],
    nearby: [
      {
        provider: 'osm',
        providerId: 'way/77',
        name: 'Bai Causeway',
        names: {},
        kind: null,
        lat: 30.259,
        lng: 120.14,
        distanceM: 120,
        photoCount: 1940,
      },
    ],
    favoriteCount: 12,
    viewer: null,
  };
}

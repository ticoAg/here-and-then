import {
  blogDoc,
  daySection,
  noteQuote,
  paragraph,
  photo as photoBlock,
  photoGrid,
  poiCard,
  routeMap,
  type BlogDoc,
} from '@hereandthen/blog-schema';
import type {
  SyncBlogRow,
  SyncPhotoRow,
  SyncPrivacyZoneRow,
  SyncPullResponse,
  SyncPushResponse,
} from '@hereandthen/core';

import { call } from './cloud-fixtures';

// Blog rows as the app sends them, and the push / pull calls with blogs in them.

export const summary = {
  startAt: Date.UTC(2026, 9, 26),
  endAt: Date.UTC(2026, 9, 28),
  offsetMin: 480,
  distanceM: 786_000,
  originName: 'Chengdu',
  destinationName: 'Yading',
};

/** A two-day document: osm stops (Zheduo, Litang), a custom place, a point, notes and photos. */
export function sampleDoc(): BlogDoc {
  return blogDoc([
    daySection(
      1,
      'Chengdu to Litang',
      [
        paragraph('Left at seven.', { genKey: 'd1:summary' }),
        poiCard(
          {
            provider: 'osm',
            providerId: 'node/100',
            name: 'Zheduo Pass',
            lat: 30.0712,
            lng: 101.8034,
            kind: 'natural',
            onSite: true,
          },
          { genKey: 'd1:poi:osm/node/100' },
        ),
        photoBlock('photo-a', 'The pass', { genKey: 'd1:photo:photo-a' }),
        photoGrid(['photo-b', 'photo-c'], { genKey: 'd1:grid:photo-b' }),
        poiCard(
          {
            provider: 'custom',
            providerId: 'poi-camp',
            name: 'My camp',
            lat: 30.0001,
            lng: 100.5002,
          },
          { genKey: 'd1:poi:custom/poi-camp' },
        ),
        routeMap(1, { genKey: 'd1:route' }),
      ],
      { genKey: 'd1' },
    ),
    daySection(
      2,
      'Litang',
      [
        poiCard(
          { provider: 'osm', providerId: 'node/200', name: 'Litang', lat: 29.9976, lng: 100.2698 },
          { genKey: 'd2:poi:osm/node/200' },
        ),
        poiCard(
          { provider: 'point', providerId: '', name: 'Roadside', lat: 29.5011, lng: 100.1011 },
          { genKey: 'd2:poi:point/29.501,100.101' },
        ),
        noteQuote(
          {
            noteId: 'n1',
            text: 'The lake is milky blue.',
            kind: 'voice',
            time: 1_760_000_000_000,
            offsetMin: 480,
            place: 'Milk Lake',
            lat: 29.1,
            lng: 100.3,
          },
          { genKey: 'd2:note:n1' },
        ),
      ],
      { genKey: 'd2' },
    ),
  ]);
}

export function blog(id: string, over: Partial<SyncBlogRow> = {}): SyncBlogRow {
  return {
    id,
    title: 'Three days in western Sichuan',
    coverPhotoId: 'photo-a',
    tripSummary: summary,
    doc: sampleDoc() as SyncBlogRow['doc'],
    generatedAt: Date.now() - 5000,
    storageState: 'cloudPrivate',
    publicLocation: null,
    publicHeading: null,
    publicTime: null,
    publicDevice: null,
    publicSize: null,
    publishedAt: null,
    updatedAt: Date.now() - 1000,
    deletedAt: null,
    ...over,
  };
}

/** The choices of the publish page. */
export const publishedWith = (over: Partial<SyncBlogRow> = {}): Partial<SyncBlogRow> => ({
  storageState: 'cloudPublic',
  publicLocation: 'exact',
  publicHeading: true,
  publicTime: 'date',
  publicDevice: false,
  publicSize: 'long2048',
  publishedAt: Date.now() - 2000,
  ...over,
});

export async function pushWithBlogs(
  token: string,
  rows: {
    photos?: SyncPhotoRow[];
    privacyZones?: SyncPrivacyZoneRow[];
    blogs?: SyncBlogRow[];
  },
): Promise<SyncPushResponse> {
  const res = await call(token, '/cloud/sync/push', {
    photos: rows.photos ?? [],
    privacyZones: rows.privacyZones ?? [],
    blogs: rows.blogs ?? [],
  });
  if (res.status !== 200) throw new Error(`unexpected status ${res.status}`);
  return (await res.json()) as SyncPushResponse;
}

export async function pullAll(token: string, cursor: string | null = null, limit?: number) {
  const res = await call(token, '/cloud/sync/pull', { cursor, limit });
  if (res.status !== 200) throw new Error(`unexpected status ${res.status}`);
  return (await res.json()) as SyncPullResponse;
}

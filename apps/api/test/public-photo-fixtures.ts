import { blogDoc, daySection, paragraph, photo, poiCard } from '@hereandthen/blog-schema';
import type { BlogDoc } from '@hereandthen/blog-schema';
import { exports } from 'cloudflare:workers';

import { blogs, comments, createDb, favorites, follows, places, type NewBlog } from '../src/db';
import type { Bindings } from '../src/index';
import { clearPhotosAndZones } from './public-fixtures';

type Env = Pick<Bindings, 'DB'>;

/** Offsets in degrees for a point `m` meters east / north of the Broken Bridge fixture photo. */
export const metersEast = (m: number, atLat = 35.6586) =>
  m / (111_320 * Math.cos((atLat * Math.PI) / 180));
export const metersNorth = (m: number) => m / 110_574;

/** GET a path of the Worker; `body` is the parsed JSON, `text` what went over the wire. */
export async function getJson<T = unknown>(path: string, headers: HeadersInit = {}) {
  const res = await exports.default.fetch(new Request(`http://example.com${path}`, { headers }));
  const text = await res.text();
  return { res, text, body: JSON.parse(text) as T };
}

export async function clearAll(env: Env) {
  const db = createDb(env.DB);
  await clearPhotosAndZones(env);
  await db.delete(comments);
  await db.delete(favorites);
  await db.delete(blogs);
  await db.delete(places);
  await db.delete(follows);
}

export async function addPlace(
  env: Env,
  place: {
    providerId: string;
    lat: number;
    lng: number;
    names?: Record<string, string>;
    provider?: 'osm' | 'custom';
    kind?: string | null;
  },
) {
  await createDb(env.DB)
    .insert(places)
    .values({
      provider: place.provider ?? 'osm',
      providerId: place.providerId,
      names: place.names ?? { en: 'Broken Bridge', 'zh-Hans': '断桥' },
      lat: place.lat,
      lng: place.lng,
      kind: place.kind ?? 'tourism',
      subtitle: null,
      updatedAt: 1,
    });
}

export async function addFollow(env: Env, followerId: string, followeeId: string) {
  await createDb(env.DB).insert(follows).values({ followerId, followeeId, createdAt: 1 });
}

const TRIP = {
  startAt: Date.UTC(2026, 9, 3, 0, 0),
  endAt: Date.UTC(2026, 9, 5, 0, 0),
  offsetMin: 480,
  distanceM: 12_500,
  originName: 'Hangzhou',
  destinationName: 'West Lake',
};

/** A document with one photo block per id, one paragraph and a POI card. */
export function docWithPhotos(photoIds: string[], text = 'A walk around the lake.'): BlogDoc {
  return blogDoc([
    daySection(1, 'Day 1', [
      paragraph(text),
      poiCard({
        provider: 'osm',
        providerId: 'node/1',
        name: 'Broken Bridge',
        lat: 30.25,
        lng: 120.15,
      }),
      ...photoIds.map((id) => photo(id)),
    ]),
  ]);
}

/** A public blog as the push endpoint would store it (`pub_*` filled in). */
export async function addBlog(
  env: Env,
  ownerId: string,
  id: string,
  patch: Partial<NewBlog> & { photoIds?: string[] } = {},
) {
  const { photoIds = [], ...rest } = patch;
  const publishedAt = rest.publishedAt ?? 1_000;
  await createDb(env.DB)
    .insert(blogs)
    .values({
      id,
      ownerId,
      title: `Blog ${id}`,
      coverPhotoId: null,
      tripSummary: TRIP,
      doc: docWithPhotos(photoIds),
      storageState: 'cloudPublic',
      publicLocation: 'exact',
      publicHeading: true,
      publicTime: 'date',
      publicDevice: false,
      publicSize: 'long2048',
      publishedAt,
      updatedAt: 1,
      deletedAt: null,
      serverSeq: 0,
      pubVisible: rest.storageState === undefined || rest.storageState === 'cloudPublic',
      pubPublishedAt: publishedAt,
      ...rest,
    });
}

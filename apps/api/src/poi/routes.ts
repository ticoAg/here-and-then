import { normalizeSearchText } from '@hereandthen/core';
import { Hono, type Context } from 'hono';

import {
  dedupeByName,
  photonNearby,
  photonSearch,
  toResults,
  UpstreamError,
  type CachedPlace,
  type PhotonConfig,
} from './photon';
import { savePhotonPlaces } from './places-cache';
import { RateLimited } from './rate-limit';

export type PoiBindings = {
  /** KV namespace for provider answers. Without it every request goes to Photon. */
  POI_CACHE?: KVNamespace;
  /** Photon base URL; point it at a self-hosted instance later. */
  PHOTON_URL?: string;
  /** Outbound calls per second per isolate. */
  PHOTON_RATE_PER_SEC?: string;
  /** D1: the shared `places` cache that fresh Photon answers are written to (the API Worker has it). */
  DB?: D1Database;
};

export const NEARBY_TTL_S = 7 * 24 * 60 * 60;
export const SEARCH_TTL_S = 24 * 60 * 60;

/** Nearby answers are cached per grid cell of this many degrees (about 550 m). */
const CELL_DEG = 0.005;
/** Longest distance from a cell's center to its corner, with slack, in meters. */
const CELL_MARGIN_M = 400;
const RADIUS_BUCKETS_M = [250, 500, 1000, 2000, 5000];
const DEFAULT_RADIUS_M = 500;
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 5000;
/** Search bias is rounded to this many degrees (about 11 km) so nearby users share answers. */
const BIAS_DEG = 0.1;
const MAX_QUERY_LENGTH = 64;
const MAX_NEARBY_RESULTS = 30;
const MAX_SEARCH_RESULTS = 20;

const LANGUAGES = ['en', 'zh-Hans', 'ja'] as const;
type Lang = (typeof LANGUAGES)[number];

const number = (value: string | undefined): number =>
  value === undefined || value.trim() === '' ? NaN : Number(value);

class BadRequest extends Error {}

function parseLatLng(latRaw: string | undefined, lngRaw: string | undefined) {
  const lat = number(latRaw);
  const lng = number(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new BadRequest('lat must be -90..90');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180)
    throw new BadRequest('lng must be -180..180');
  return { lat, lng };
}

function parseLang(raw: string | undefined): Lang {
  if (raw === undefined || raw === '') return 'en';
  const lang = LANGUAGES.find((l) => l === raw);
  if (!lang) throw new BadRequest(`lang must be one of ${LANGUAGES.join(', ')}`);
  return lang;
}

const round = (value: number, step: number) => Math.round(value / step) * step;
const key = (value: number) => value.toFixed(3);

async function cached<T>(
  kv: KVNamespace | undefined,
  cacheKey: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<{ value: T; hit: boolean }> {
  if (kv) {
    try {
      const hit = await kv.get<T>(cacheKey, 'json');
      if (hit !== null) return { value: hit, hit: true };
    } catch {
      // A cache failure only costs a Photon call.
    }
  }
  const value = await load();
  if (kv) {
    try {
      await kv.put(cacheKey, JSON.stringify(value), { expirationTtl: ttlSeconds });
    } catch {
      // Not caching is fine.
    }
  }
  return { value, hit: false };
}

function config(env: PoiBindings): PhotonConfig {
  const rate = Number(env.PHOTON_RATE_PER_SEC);
  return {
    baseUrl: (env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/+$/, ''),
    perSecond: Number.isFinite(rate) && rate > 0 ? rate : 1,
  };
}

/**
 * Writes the places of an answer Photon just gave into the shared `places` cache. Best effort: it
 * runs after the response when the runtime allows (`waitUntil`), and a failure is only logged.
 */
async function rememberPlaces(
  c: Context<{ Bindings: PoiBindings }>,
  found: readonly CachedPlace[],
): Promise<void> {
  const d1 = c.env.DB;
  if (!d1 || found.length === 0) return;
  const save = savePhotonPlaces(d1, found, Date.now()).catch((err) => {
    console.error('places cache write failed', err);
  });
  try {
    c.executionCtx.waitUntil(save);
  } catch {
    // No execution context (a test calling the app directly): wait for it here.
    await save;
  }
}

export const poi = new Hono<{ Bindings: PoiBindings }>();

poi.onError((err, c) => {
  if (err instanceof BadRequest) return c.json({ error: 'bad_request', message: err.message }, 400);
  if (err instanceof RateLimited) {
    c.header('Retry-After', '2');
    return c.json({ error: 'rate_limited' }, 429);
  }
  if (err instanceof UpstreamError) return c.json({ error: 'upstream', status: err.status }, 502);
  console.error('poi error', err);
  return c.json({ error: 'upstream' }, 502);
});

/** GET /poi/nearby?lat&lng&radius&lang: places around a point, nearest first. */
poi.get('/nearby', async (c) => {
  const at = parseLatLng(c.req.query('lat'), c.req.query('lng'));
  const radiusRaw = c.req.query('radius');
  const radius = radiusRaw === undefined ? DEFAULT_RADIUS_M : number(radiusRaw);
  if (!Number.isFinite(radius) || radius <= 0)
    throw new BadRequest('radius must be a positive number of meters');
  const radiusM = Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, radius));
  const lang = parseLang(c.req.query('lang'));

  // The answer is cached for the grid cell around the point and a radius bucket, then filtered
  // and measured from the real point, so everyone in the cell shares one Photon call.
  const bucketM = RADIUS_BUCKETS_M.find((b) => b >= radiusM) ?? MAX_RADIUS_M;
  const center = { lat: round(at.lat, CELL_DEG), lng: round(at.lng, CELL_DEG) };
  const { value, hit } = await cached<CachedPlace[]>(
    c.env.POI_CACHE,
    `nearby:v1:${key(center.lat)}:${key(center.lng)}:${bucketM}`,
    NEARBY_TTL_S,
    () => photonNearby(config(c.env), center.lat, center.lng, (bucketM + CELL_MARGIN_M) / 1000),
  );
  if (!hit) await rememberPlaces(c, value);
  const results = toResults(value, lang, at)
    .filter((r) => r.distanceM !== null && r.distanceM <= radiusM)
    .sort((a, b) => a.distanceM! - b.distanceM!)
    .slice(0, MAX_NEARBY_RESULTS);
  c.header('X-Cache', hit ? 'HIT' : 'MISS');
  return c.json({ results });
});

/** GET /poi/search?q&lat?&lng?&lang: places whose name matches, optionally biased toward a point. */
poi.get('/search', async (c) => {
  const q = normalizeSearchText(c.req.query('q') ?? '');
  if (q === '') throw new BadRequest('q is required');
  if (Array.from(q).length > MAX_QUERY_LENGTH) {
    throw new BadRequest(`q must be at most ${MAX_QUERY_LENGTH} characters`);
  }
  const latRaw = c.req.query('lat');
  const lngRaw = c.req.query('lng');
  if ((latRaw === undefined) !== (lngRaw === undefined)) {
    throw new BadRequest('lat and lng go together');
  }
  const near = latRaw === undefined ? null : parseLatLng(latRaw, lngRaw);
  const lang = parseLang(c.req.query('lang'));

  const bias = near ? { lat: round(near.lat, BIAS_DEG), lng: round(near.lng, BIAS_DEG) } : null;
  const { value, hit } = await cached<CachedPlace[]>(
    c.env.POI_CACHE,
    `search:v1:${q}:${bias ? `${key(bias.lat)},${key(bias.lng)}` : '-'}`,
    SEARCH_TTL_S,
    () => photonSearch(config(c.env), q, bias),
  );
  if (!hit) await rememberPlaces(c, value);
  const results = toResults(dedupeByName(value), lang, near).slice(0, MAX_SEARCH_RESULTS);
  c.header('X-Cache', hit ? 'HIT' : 'MISS');
  return c.json({ results });
});

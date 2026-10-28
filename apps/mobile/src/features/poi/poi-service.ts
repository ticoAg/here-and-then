import {
  classifyPoiCandidates,
  haversineMeters,
  normalizeSearchText,
  poiDisplayName,
  resolveLanguage,
  type LatLng,
  type PoiConfidence,
  type PoiMatchKind,
} from '@hereandthen/core';
import {
  createCustomPoi,
  markPoiUsed,
  nearbyPois,
  recentlyUsedPoisQuery,
  searchPois,
  upsertPois,
  type Poi,
} from '@hereandthen/db';

import { db } from '@/db';
import { i18n } from '@/i18n';
import { newId } from '@/platform/ids';
import { poiProvider, type PoiResult } from '@/platform/poi-provider';

// The POI feature's service layer: remote answers go through the Worker (`poiProvider`), are
// cached in `pois` (with the search columns), and everything the UI shows is read back from `pois`.
// Remote failures never reach the UI: they are reported as a `RemoteState`.

/** `ok`: the Worker answered. `off`: no server configured. `failed`: offline or server error. */
export type RemoteState = 'ok' | 'off' | 'failed';

export type PoiItem = {
  poi: Poi;
  /** Meters from the reference position, when there is one. */
  distanceM: number | null;
  /** Why a typed query matched; `remote` for an online result our own scoring did not match. */
  why: PoiMatchKind | 'remote' | null;
};

export const uiLanguage = () => resolveLanguage([i18n.language || 'en']);

/** The name to show for a place in the current UI language. */
export const poiName = (poi: Poi) => poiDisplayName(poi.names, i18n.language || 'en');

const REMOTE_TIMEOUT_MS = 6000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Writes provider results into `pois` (adds new places, refreshes known ones) and returns the rows. */
export async function cacheRemotePlaces(results: readonly PoiResult[]): Promise<Poi[]> {
  const osm = results.filter((r) => r.provider === 'osm');
  if (osm.length === 0) return [];
  return upsertPois(
    db,
    osm.map((r) => ({
      provider: 'osm' as const,
      providerId: r.providerId,
      lat: r.lat,
      lng: r.lng,
      names: r.names,
      type: r.type,
      subtitle: r.subtitle,
    })),
    { now: Date.now(), newId },
  );
}

/** Collapses a way and the node inside it, or other copies of one place: same name within 100 m. */
export function dedupeItems(items: readonly PoiItem[]): PoiItem[] {
  const kept: PoiItem[] = [];
  for (const item of items) {
    const name = normalizeSearchText(poiName(item.poi));
    const twin = kept.some(
      (k) => normalizeSearchText(poiName(k.poi)) === name && haversineMeters(k.poi, item.poi) < 100,
    );
    if (!twin) kept.push(item);
  }
  return kept;
}

/** Cached and custom places around a point, nearest first. */
export async function listNearbyLocal(at: LatLng, radiusM = 2000, limit = 30): Promise<PoiItem[]> {
  const rows = await nearbyPois(db, at, radiusM, limit * 2);
  return dedupeItems(rows.map((r) => ({ poi: r.poi, distanceM: r.distanceM, why: null }))).slice(
    0,
    limit,
  );
}

/** Places the user used before, most recent first; distances are measured from `from` if given. */
export async function listRecent(from: LatLng | null, limit = 20): Promise<PoiItem[]> {
  const rows = await recentlyUsedPoisQuery(db, limit);
  return rows.map((poi) => ({
    poi,
    distanceM: from ? haversineMeters(from, poi) : null,
    why: null,
  }));
}

const fetchedCells = new Map<string, number>();
const CELL_REFRESH_MS = 10 * 60 * 1000;

/**
 * Asks the Worker for places around a point and caches them. Remembers the grid cell for a few
 * minutes so reopening the picker does not repeat the call.
 */
export async function refreshNearby(at: LatLng, radiusM = 2000): Promise<RemoteState> {
  if (!poiProvider.isSupported()) return 'off';
  const cell = `${Math.round(at.lat / 0.005)}:${Math.round(at.lng / 0.005)}:${radiusM}`;
  const last = fetchedCells.get(cell);
  if (last !== undefined && Date.now() - last < CELL_REFRESH_MS) return 'ok';
  try {
    const results = await withTimeout(
      poiProvider.nearby(at.lat, at.lng, radiusM, uiLanguage()),
      REMOTE_TIMEOUT_MS,
    );
    await cacheRemotePlaces(results);
    fetchedCells.set(cell, Date.now());
    return 'ok';
  } catch {
    return 'failed';
  }
}

/** Local search over cached and custom places: pinyin initials, subsequence, kana, romaji, names. */
export async function searchLocal(
  query: string,
  near: LatLng | null,
  limit = 30,
): Promise<PoiItem[]> {
  const hits = await searchPois(db, query, { near, limit });
  return hits.map((h) => ({ poi: h.poi, distanceM: h.distanceM, why: h.match.kind }));
}

/**
 * Online name search, cached. Returns the rows in the provider's order (not yet scored), or the
 * state when there is nothing to return.
 */
export async function searchRemote(
  query: string,
  near: LatLng | null,
): Promise<{ state: RemoteState; places: Poi[] }> {
  if (!poiProvider.isSupported()) return { state: 'off', places: [] };
  try {
    const results = await withTimeout(
      poiProvider.search(query, near, uiLanguage()),
      REMOTE_TIMEOUT_MS,
    );
    return { state: 'ok', places: await cacheRemotePlaces(results) };
  } catch {
    return { state: 'failed', places: [] };
  }
}

/**
 * The picker's search result: our own ranking over the cache (which now holds the online answer)
 * first, then online results our scoring did not match (the provider's fuzzy hits), in its order.
 */
export function mergeSearch(
  local: readonly PoiItem[],
  remote: readonly Poi[],
  near: LatLng | null,
  limit = 30,
): PoiItem[] {
  const seen = new Set(local.map((i) => i.poi.id));
  const extra: PoiItem[] = remote
    .filter((p) => !seen.has(p.id))
    .map((poi) => ({ poi, distanceM: near ? haversineMeters(near, poi) : null, why: 'remote' }));
  return dedupeItems([...local, ...extra]).slice(0, limit);
}

/** Creates a custom place with the typed name at a position and returns the stored row. */
export function createCustomPlace(name: string, at: LatLng): Promise<Poi> {
  return createCustomPoi(db, {
    id: newId(),
    name,
    lang: uiLanguage(),
    lat: at.lat,
    lng: at.lng,
    now: Date.now(),
  });
}

/** Records that a record was linked to this place, so it ranks higher in recent lists. */
export function markUsed(poiId: string): Promise<void> {
  return markPoiUsed(db, poiId, Date.now());
}

// ---------------------------------------------------------------------------------------------
// Automatic association

export type PoiAutoMatch = {
  /** The nearest place, or null when `confidence` is `none`. */
  poi: Poi | null;
  /** Meters from the given position to `poi`, or null for `none`. */
  distanceM: number | null;
  /**
   * `auto`: link it without asking (nearest place within 60 m, a good fix, clearly nearer than the
   * next one). `suggest`: show `candidates` and let the user decide. `none`: nothing within
   * 300 m (or the fix's accuracy, if larger). Thresholds live in `@hereandthen/core` poi-match.
   */
  confidence: PoiConfidence;
  /** Everything in range, nearest first (the same place is listed once). For the suggestion list. */
  candidates: PoiItem[];
  /**
   * How the online lookup went. `failed` or `off` with a `none` or `suggest` verdict means the
   * answer may improve later: callers that save offline can set `poiMatchPending` and call
   * `matchPoi` again when online.
   */
  remote: RemoteState;
};

export type MatchPoiOptions = {
  /** Ask the Worker for places around the position (default true). False: cache only, no network. */
  remote?: boolean;
};

/**
 * Finds the place a position belongs to, for notes, check-ins and photos (docs/tech-stack.md 3.4):
 * first the cached places, then (unless `remote: false`) the Worker, whose answer is cached too.
 * Never throws and never writes a link; the caller stores `poiId` / `poiSource` itself
 * (`poiSource: 'auto'` for `auto`, `'manual'` when the user picked a suggestion) and calls
 * `markUsed(poi.id)`.
 *
 * @param accuracyM horizontal accuracy of the fix in meters; above 100 m the result is at most `suggest`
 */
export async function matchPoi(
  lat: number,
  lng: number,
  accuracyM?: number | null,
  options: MatchPoiOptions = {},
): Promise<PoiAutoMatch> {
  const at = { lat, lng };
  const reach = Math.min(1000, Math.max(300, accuracyM ?? 0));
  let remote: RemoteState = 'off';
  if (options.remote !== false) remote = await refreshNearby(at, Math.max(reach, 500));

  const items = (await listNearbyLocal(at, reach, 20)).map((i) => ({
    ...i,
    distanceM: i.distanceM ?? haversineMeters(at, i.poi),
  }));
  const verdict = classifyPoiCandidates(items as (PoiItem & { distanceM: number })[], accuracyM);
  return {
    poi: verdict.best?.poi ?? null,
    distanceM: verdict.best ? verdict.best.distanceM : null,
    confidence: verdict.confidence,
    candidates: verdict.ranked,
    remote,
  };
}

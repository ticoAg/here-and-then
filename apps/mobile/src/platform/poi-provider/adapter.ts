import type { Language } from '@hereandthen/core';

import { apiUrl, appConfig } from '../app-config';
import type { LatLng, PoiProvider, PoiResult } from './types';

// The PoiProvider on our own Worker (apps/api, `GET /poi/nearby` and `GET /poi/search`), which
// proxies Photon behind a KV cache and a rate limit. The app never calls Photon itself
// (docs/tech-stack.md 3.4). Both calls reject on network, timeout and server errors; the feature
// layer (`src/features/poi/poi-service.ts`) catches them and falls back to the local cache.

const TIMEOUT_MS = 8000;

async function getResults(path: string, params: Record<string, string | number>) {
  const query = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl(`${path}?${query}`), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`POI service answered ${res.status}`);
    const body = (await res.json()) as { results?: unknown };
    return Array.isArray(body.results) ? body.results.filter(isPoiResult) : [];
  } finally {
    clearTimeout(timer);
  }
}

function isPoiResult(value: unknown): value is PoiResult {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    (r.provider === 'osm' || r.provider === 'custom') &&
    typeof r.providerId === 'string' &&
    typeof r.lat === 'number' &&
    typeof r.lng === 'number' &&
    typeof r.names === 'object' &&
    r.names !== null
  );
}

export const poiProvider: PoiProvider = {
  isSupported: () => appConfig.features.remotePoi,

  async nearby(lat: number, lng: number, radiusM: number, lang: Language) {
    if (!appConfig.features.remotePoi) return [];
    return getResults('/poi/nearby', { lat, lng, radius: Math.round(radiusM), lang });
  },

  async search(query: string, near: LatLng | null, lang: Language) {
    if (!appConfig.features.remotePoi) return [];
    return getResults('/poi/search', {
      q: query,
      lang,
      ...(near ? { lat: near.lat, lng: near.lng } : {}),
    });
  },
};

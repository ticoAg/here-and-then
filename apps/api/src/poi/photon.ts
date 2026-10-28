import { hasHan, hasKana, haversineMeters, normalizeSearchText } from '@hereandthen/core';

import { photonBucket, takeSlot } from './rate-limit';

// Photon (komoot's public instance, OpenStreetMap data) behind the Worker. The app never calls it
// itself (docs/tech-stack.md 3.4). Photon only supports the name languages `default` (the local
// name), `en`, `de` and `fr`, so every lookup asks for `default` and `en` and merges the two:
// a place in Japan gets `{ ja: "東京タワー", en: "Tokyo Tower" }`.

export const USER_AGENT =
  'HereAndThen-API/0.1 (POI proxy; https://github.com/ticoAg/here-and-then)';

export type PoiNames = Record<string, string>;

/** A place as cached in KV: what both Photon calls said, before it is shaped for a language. */
export type CachedPlace = {
  provider: 'osm';
  providerId: string;
  lat: number;
  lng: number;
  names: PoiNames;
  type: string | null;
  /** Secondary line in the local language and in English. */
  subtitle: { local: string | null; en: string | null };
};

/** The wire shape sent to the app (`PoiResult` in apps/mobile/src/platform/poi-provider/types.ts). */
export type PoiResult = {
  provider: 'osm';
  providerId: string;
  lat: number;
  lng: number;
  names: PoiNames;
  type: string | null;
  subtitle: string | null;
  distanceM: number | null;
};

export type PhotonConfig = {
  baseUrl: string;
  perSecond: number;
};

type PhotonProperties = {
  osm_type?: string;
  osm_id?: number;
  osm_key?: string;
  osm_value?: string;
  name?: string;
  locality?: string;
  district?: string;
  city?: string;
  county?: string;
  state?: string;
  countrycode?: string;
};
type PhotonFeature = {
  properties?: PhotonProperties;
  geometry?: { coordinates?: [number, number] };
};

export class UpstreamError extends Error {
  constructor(readonly status: number) {
    super(`Photon answered ${status}`);
  }
}

/** A coordinate or distance as a short decimal (grid math leaves float noise). */
const coord = (n: number) => String(Number(n.toFixed(5)));

async function photonGet(config: PhotonConfig, path: string, params: URLSearchParams) {
  await takeSlot(photonBucket(config.perSecond));
  const res = await fetch(`${config.baseUrl}${path}?${params}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) throw new UpstreamError(res.status);
  const body = (await res.json()) as { features?: PhotonFeature[] };
  return Array.isArray(body.features) ? body.features : [];
}

// ---------------------------------------------------------------------------------------------
// Mapping

const OSM_TYPES: Record<string, string> = { N: 'node', W: 'way', R: 'relation' };

/** Amenities that are infrastructure, not places a person names in a note. */
const NOISY_AMENITIES = new Set([
  'bench',
  'bicycle_parking',
  'bicycle_rental',
  'motorcycle_parking',
  'parking',
  'parking_space',
  'parking_entrance',
  'taxi',
  'waste_basket',
  'waste_disposal',
  'vending_machine',
  'charging_station',
  'post_box',
  'recycling',
  'shelter',
  'telephone',
]);
/** Features that are roads or administrative lines. */
const SKIPPED_KEYS = new Set(['highway', 'boundary', 'route', 'waterway']);
const GENERIC_VALUES = new Set(['yes', 'true', '1', 'other', 'house']);

const CHINESE_REGIONS = new Set(['CN', 'TW', 'HK', 'MO', 'SG']);

function parseFeature(f: PhotonFeature) {
  const p = f.properties;
  const c = f.geometry?.coordinates;
  const type = p?.osm_type ? OSM_TYPES[p.osm_type] : undefined;
  if (!p || !type || typeof p.osm_id !== 'number' || !c) return null;
  const [lng, lat] = c;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  const name = cleanLabel(p.name);
  if (!name) return null;
  return { p, name, lat, lng, providerId: `${type}/${p.osm_id}` };
}

/** `osm_value` (`lake`, `viewpoint`), or the key when the value says nothing (`building=yes`). */
function placeType(p: PhotonProperties): string | null {
  const value = p.osm_value?.trim();
  if (value && !GENERIC_VALUES.has(value)) return value;
  return p.osm_key?.trim() || null;
}

/** The language tag of a name Photon returned for `lang=default`: the script and the country decide. */
function localLanguage(name: string, countryCode: string | undefined): string {
  const cc = countryCode?.toUpperCase();
  if (hasKana(name)) return 'ja';
  if (hasHan(name)) return cc === 'JP' ? 'ja' : CHINESE_REGIONS.has(cc ?? '') ? 'zh-Hans' : 'und';
  return 'und';
}

// Tibetan and Mongolian script: OSM often adds these after the Chinese name ("稻城县 འདབ་པ་རྫོང།"),
// and the app has no font or use for them.
const MINORITY_SCRIPTS = /[\u0f00-\u0fff\u1800-\u18af]/;

/** A label without the words written in Tibetan or Mongolian script. */
function cleanLabel(label: string | undefined): string {
  return (label ?? '')
    .split(/\s+/)
    .filter((word) => !MINORITY_SCRIPTS.test(word))
    .join(' ')
    .trim();
}

function subtitleOf(p: PhotonProperties): string | null {
  const parts = [p.locality ?? p.district ?? p.county, p.city ?? p.state].map(cleanLabel);
  const unique = [...new Set(parts.filter((s) => s !== ''))];
  return unique.length ? unique.join(' · ') : null;
}

type Parsed = NonNullable<ReturnType<typeof parseFeature>>;

export type MergeOptions = {
  /** Which answer ranks first. */
  primary: 'local' | 'en';
  /** Keep objects only the other answer returned (not for CJK queries: the other answer is noise). */
  keepSecondaryOnly: boolean;
  /** Drops features that are not places. */
  keep?: (p: PhotonProperties) => boolean;
};

/**
 * Merges the `default` and `en` answers for the same OSM objects into cached places, in the order
 * of the primary answer.
 */
export function mergeFeatures(
  local: readonly PhotonFeature[],
  english: readonly PhotonFeature[],
  options: MergeOptions,
): CachedPlace[] {
  const parse = (list: readonly PhotonFeature[]) =>
    list.map(parseFeature).filter((x): x is Parsed => x !== null);
  const localParsed = parse(local);
  const enParsed = parse(english);
  const enById = new Map(enParsed.map((x) => [x.providerId, x]));
  const out = new Map<string, CachedPlace>();
  const lists: [Parsed[], 'local' | 'en'][] =
    options.primary === 'local'
      ? [
          [localParsed, 'local'],
          [enParsed, 'en'],
        ]
      : [
          [enParsed, 'en'],
          [localParsed, 'local'],
        ];
  lists.forEach(([list, side], i) => {
    for (const parsed of list) {
      if (options.keep && !options.keep(parsed.p)) continue;
      let place = out.get(parsed.providerId);
      if (!place) {
        if (i === 1 && !options.keepSecondaryOnly) continue;
        place = {
          provider: 'osm',
          providerId: parsed.providerId,
          lat: parsed.lat,
          lng: parsed.lng,
          names: {},
          type: placeType(parsed.p),
          subtitle: { local: null, en: null },
        };
        out.set(parsed.providerId, place);
      }
      const cjk = hasHan(parsed.name) || hasKana(parsed.name);
      if (side === 'en') {
        // Without an English name Photon repeats the local one; that is not English.
        if (!cjk) place.names.en = parsed.name;
      } else {
        const key = localLanguage(parsed.name, parsed.p.countrycode);
        // A Latin local name that equals the English one adds nothing.
        const sameAsEnglish = key === 'und' && enById.get(parsed.providerId)?.name === parsed.name;
        if (!sameAsEnglish) place.names[key] = parsed.name;
      }
      place.subtitle[side] = subtitleOf(parsed.p);
    }
  });
  return [...out.values()].filter((p) => Object.keys(p.names).length > 0);
}

/** Drops roads, boundaries and street-furniture amenities. */
export function isPlaceLike(p: PhotonProperties): boolean {
  if (p.osm_key && SKIPPED_KEYS.has(p.osm_key)) return false;
  if (p.osm_key === 'amenity' && p.osm_value && NOISY_AMENITIES.has(p.osm_value)) return false;
  return true;
}

/** Shapes cached places for the app: language-specific subtitle and distance from `from`. */
export function toResults(
  places: readonly CachedPlace[],
  lang: string,
  from: { lat: number; lng: number } | null,
): PoiResult[] {
  return places.map((p) => ({
    provider: p.provider,
    providerId: p.providerId,
    lat: p.lat,
    lng: p.lng,
    names: p.names,
    type: p.type,
    subtitle:
      lang === 'en' ? (p.subtitle.en ?? p.subtitle.local) : (p.subtitle.local ?? p.subtitle.en),
    distanceM: from ? Math.round(haversineMeters(from, p)) : null,
  }));
}

/** The same name within 150 m is the same place (an OSM node and the way around it). */
export function dedupeByName(places: CachedPlace[]): CachedPlace[] {
  const seen: CachedPlace[] = [];
  for (const p of places) {
    const key = normalizeSearchText(Object.values(p.names).join(' '));
    const twin = seen.find(
      (s) =>
        normalizeSearchText(Object.values(s.names).join(' ')) === key &&
        haversineMeters(s, p) < 150,
    );
    if (!twin) seen.push(p);
  }
  return seen;
}

// ---------------------------------------------------------------------------------------------
// Calls

/** OSM keys that name places worth linking a note to. */
const NEARBY_KEYS = [
  'tourism',
  'historic',
  'natural',
  'water',
  'leisure',
  'man_made',
  'amenity',
  'place',
  'railway',
  'aeroway',
];

/** Places within `radiusKm` of a point, nearest first (Photon's own order). */
export async function photonNearby(
  config: PhotonConfig,
  lat: number,
  lng: number,
  radiusKm: number,
): Promise<CachedPlace[]> {
  const params = (lang: string) => {
    const q = new URLSearchParams({
      lat: coord(lat),
      lon: coord(lng),
      radius: coord(radiusKm),
      limit: '50',
      lang,
    });
    for (const key of NEARBY_KEYS) q.append('osm_tag', key);
    return q;
  };
  const [local, english] = await Promise.all([
    photonGet(config, '/reverse', params('default')),
    photonGet(config, '/reverse', params('en')).catch(() => []),
  ]);
  return dedupeByName(
    mergeFeatures(local, english, { primary: 'local', keepSecondaryOnly: true, keep: isPlaceLike }),
  );
}

/** Places whose name matches `query`, biased toward `near` when given. */
export async function photonSearch(
  config: PhotonConfig,
  query: string,
  near: { lat: number; lng: number } | null,
): Promise<CachedPlace[]> {
  const params = (lang: string) => {
    const q = new URLSearchParams({ q: query, limit: '12', lang });
    if (near) {
      q.set('lat', coord(near.lat));
      q.set('lon', coord(near.lng));
      q.set('location_bias_scale', '0.5');
    }
    return q;
  };
  const [local, english] = await Promise.all([
    photonGet(config, '/api/', params('default')),
    photonGet(config, '/api/', params('en')).catch(() => []),
  ]);
  const cjk = hasHan(query) || hasKana(query);
  return dedupeByName(
    mergeFeatures(local, english, {
      primary: cjk ? 'local' : 'en',
      keepSecondaryOnly: !cjk,
    }),
  );
}

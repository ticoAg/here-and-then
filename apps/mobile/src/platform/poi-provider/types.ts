// Contract of the PoiProvider capability (docs/tech-stack.md 3.4): nearby places and name search.
// The default implementation talks to our Worker (App -> Worker -> Photon); the app never calls a
// third-party service itself. Results are provider answers, not database rows: the caller stores
// the one the user picks in `pois` (see `@hereandthen/db` `pois`).

import type { Language } from '@hereandthen/core';

export type PoiProviderKind = 'osm' | 'custom';

/** A place as a provider describes it. WGS-84 degrees. */
export type PoiResult = {
  provider: PoiProviderKind;
  /** For osm: `node/123`, `way/456`, `relation/789`. */
  providerId: string;
  lat: number;
  lng: number;
  /** BCP 47 tag to name, for example `{"en":"Tokyo Tower","ja":"東京タワー"}`. */
  names: Record<string, string>;
  type: string | null;
  /** Secondary line: street, district or city. */
  subtitle: string | null;
  /** Meters from the query point when the provider knows it (`nearby`, and `search` with `near`). */
  distanceM: number | null;
};

export type LatLng = { lat: number; lng: number };

export interface PoiProvider {
  /** False when no server is configured (`appConfig.features.remotePoi`) or no adapter exists. */
  isSupported(): boolean;
  /**
   * Places around a point, nearest first. `lang` picks the display language of names.
   * Rejects on network or server errors; callers fall back to the local cache.
   */
  nearby(lat: number, lng: number, radiusM: number, lang: Language): Promise<PoiResult[]>;
  /**
   * Places whose name matches `query` (matching by name only; pinyin initials and subsequence
   * matching are local-only, see docs/tech-stack.md 3.4). `near` biases the ranking.
   * Rejects on network or server errors.
   */
  search(query: string, near: LatLng | null, lang: Language): Promise<PoiResult[]>;
}

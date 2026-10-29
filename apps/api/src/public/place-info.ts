import type { PlaceProvider } from '@hereandthen/core';
import { and, eq } from 'drizzle-orm';

import { places, type Db } from '../db';

// Who and where a place page is about: the `places` cache row, or, for a place the server has
// not cached yet, the `lat` / `lng` / `name` hints of the request (docs/tech-stack.md 7.4).

/** A place as the page needs it. `cached` is false when it was built from the request's hints. */
export type ResolvedPlace = {
  provider: PlaceProvider;
  providerId: string;
  names: Record<string, string>;
  lat: number;
  lng: number;
  kind: string | null;
  subtitle: string | null;
  cached: boolean;
  /** The hint's name; only set when the place is not cached. */
  hintName: string | null;
};

/**
 * The cached row wins over the hints: a client cannot move a known place. Without a row the hint
 * position and name are used for this response only (nothing is written, because a hint is
 * untrusted input); without a hint either, the place is unknown (null, the route answers 404).
 */
export async function resolvePlace(
  db: Db,
  ref: { provider: PlaceProvider; providerId: string },
  hint: { lat: number; lng: number; name?: string } | undefined,
): Promise<ResolvedPlace | null> {
  const row = await db
    .select()
    .from(places)
    .where(and(eq(places.provider, ref.provider), eq(places.providerId, ref.providerId)))
    .get();
  if (row) {
    return {
      ...ref,
      names: row.names,
      lat: row.lat,
      lng: row.lng,
      kind: row.kind,
      subtitle: row.subtitle,
      cached: true,
      hintName: null,
    };
  }
  if (!hint) return null;
  return {
    ...ref,
    names: {},
    lat: hint.lat,
    lng: hint.lng,
    kind: null,
    subtitle: null,
    cached: false,
    hintName: hint.name?.trim() || null,
  };
}

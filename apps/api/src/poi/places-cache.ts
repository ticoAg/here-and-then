import { parsePlaceRef } from '@hereandthen/core';
import { sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';

import { createDb, places } from '../db';
import type { CachedPlace } from './photon';

// The POI proxy is the source of the shared `places` cache (docs/tech-stack.md 7.4): what Photon
// says about an OSM object (names per language, position, kind) is written here, and only here
// is an existing row ever changed. A blog's `poiCard` is a hint and may add a row for an id the
// cache lacks (`blogs/store.ts`), never change one. The write happens when Photon was actually
// asked (a miss in the KV cache, so at most once per cell and week), in a few batched statements.

/** Rows per statement: 7 bound values each, and D1 allows 100 bound parameters. */
const ROWS_PER_STATEMENT = 12;

type Statement = BatchItem<'sqlite'>;
type PlaceRow = typeof places.$inferInsert;

/** The `places` row of a Photon place; null when it is not one the place page can show. */
function toRow(p: CachedPlace, now: number): PlaceRow | null {
  if (!parsePlaceRef('osm', p.providerId)) return null;
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
  if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return null;
  const names = Object.fromEntries(
    Object.entries(p.names).filter(([, name]) => name.trim() !== ''),
  );
  if (Object.keys(names).length === 0) return null;
  return {
    provider: 'osm',
    providerId: p.providerId,
    names,
    lat: p.lat,
    lng: p.lng,
    kind: p.type,
    // One column: the local-language line, else the English one.
    subtitle: p.subtitle.local ?? p.subtitle.en,
    updatedAt: now,
  };
}

/**
 * Upserts the places Photon returned into `places`: a row that exists (a blog's hint or an earlier
 * answer) takes the names, position, kind and subtitle of this answer.
 */
export async function savePhotonPlaces(
  d1: D1Database,
  found: readonly CachedPlace[],
  now: number,
): Promise<void> {
  const rows = new Map<string, PlaceRow>();
  for (const p of found) {
    const row = toRow(p, now);
    if (row) rows.set(row.providerId, row);
  }
  if (rows.size === 0) return;
  const db = createDb(d1);
  const all = [...rows.values()];
  const statements: Statement[] = [];
  for (let i = 0; i < all.length; i += ROWS_PER_STATEMENT) {
    statements.push(
      db
        .insert(places)
        .values(all.slice(i, i + ROWS_PER_STATEMENT))
        .onConflictDoUpdate({
          target: [places.provider, places.providerId],
          set: {
            names: sql`excluded.names`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            kind: sql`excluded.kind`,
            subtitle: sql`excluded.subtitle`,
            updatedAt: sql`excluded.updated_at`,
          },
        }),
    );
  }
  await db.batch(statements as [Statement, ...Statement[]]);
}

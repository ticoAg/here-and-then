import { parsePlaceRef } from '@hereandthen/core';
import { pois, upsertPois, type PlannedPlace } from '@hereandthen/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { i18n } from '@/i18n';
import type { PlannedPlaceDraft } from '@/navigation/planned-places-handoff';
import { newId } from '@/platform/ids';

// Turns the places 复制路线 (or a place page) hands to 开始旅程 into the trip's planned places
// (docs/tech-stack.md 7.4, "计划去的地方的交接"). An `osm` draft is stored in `pois` (provider
// `osm`, the draft's provider id) unless the phone already has it, and links `poiId`; a `custom`
// or `point` draft belongs to someone else's data and becomes a planned place with only a name.
// Only names and positions are used: nothing of the author's photos or text exists here.

/** The name to show for a cached place in the UI language; falls back to any name. */
function displayName(names: Record<string, string>, language: string): string | null {
  const base = language.split('-')[0];
  const entries = Object.entries(names).filter(([, v]) => v.trim() !== '');
  return (
    entries.find(([k]) => k === language)?.[1] ??
    entries.find(([k]) => k.split('-')[0] === base)?.[1] ??
    entries[0]?.[1] ??
    null
  );
}

export async function plannedPlacesFromDrafts(
  drafts: readonly PlannedPlaceDraft[],
): Promise<PlannedPlace[]> {
  const osm = drafts.flatMap((d) => {
    const ref = d.provider === 'osm' ? parsePlaceRef(d.provider, d.providerId) : null;
    return ref ? [{ draft: d, providerId: ref.providerId }] : [];
  });

  const byProviderId = new Map<string, { id: string; names: Record<string, string> }>();
  if (osm.length > 0) {
    const ids = [...new Set(osm.map((o) => o.providerId))];
    const known = await db
      .select()
      .from(pois)
      .where(and(eq(pois.provider, 'osm'), inArray(pois.providerId, ids), isNull(pois.deletedAt)));
    for (const row of known) byProviderId.set(row.providerId, row);
    const missing = osm.filter((o) => !byProviderId.has(o.providerId));
    if (missing.length > 0) {
      const saved = await upsertPois(
        db,
        missing.map(({ draft, providerId }) => ({
          provider: 'osm' as const,
          providerId,
          lat: draft.lat,
          lng: draft.lng,
          // The author's language is not known; `und` is read as "any language".
          names: { und: draft.name },
          type: draft.kind ?? null,
        })),
        { now: Date.now(), newId },
      );
      for (const row of saved) byProviderId.set(row.providerId, row);
    }
  }

  const seen = new Set<string>();
  const out: PlannedPlace[] = [];
  for (const draft of drafts) {
    const row = draft.provider === 'osm' ? byProviderId.get(draft.providerId) : undefined;
    const place: PlannedPlace = row
      ? { name: displayName(row.names, i18n.language) ?? draft.name, poiId: row.id }
      : { name: draft.name };
    const key = place.poiId ?? `name:${place.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(place);
  }
  return out;
}

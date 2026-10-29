import {
  p2pSourceUri,
  resolveP2pSelection,
  type P2pCandidate,
  type P2pManifestItem,
  type P2pScope,
  type P2pSelection,
  type P2pSelectionOptions,
  type PrivacyZone,
} from '@hereandthen/core';
import { listPrivacyZonesQuery, sources, toPrivacyZone } from '@hereandthen/db';
import { isNull } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';

import { db } from '@/db';
import { useScopedPhotos, type PhotoRow } from '@/features/gallery/usePhotos';
import type { P2pManifestRequest, P2pQuality, P2pSourceItem } from '@/platform/p2p';

// What a share can be made from: the indexed photos with their effective position and heading,
// the sender's privacy zones, and the folder grants that let the native module open a folder
// photo. Received photos are never among them (decision 1 of 7.5): they are not in `photo_records`.

export type ShareLibrary = {
  rows: readonly PhotoRow[];
  byId: ReadonlyMap<string, PhotoRow>;
  candidates: readonly P2pCandidate[];
  zones: readonly PrivacyZone[];
  /** `sources.id` to the folder's tree grant (null for the photo library). */
  grants: ReadonlyMap<string, string | null>;
};

const NO_FILTER = {};

export function useShareLibrary(): ShareLibrary {
  const rows = useScopedPhotos(NO_FILTER);
  const { data: zoneRows } = useLiveQuery(listPrivacyZonesQuery(db));
  const { data: sourceRows } = useLiveQuery(
    db
      .select({ id: sources.id, grantRef: sources.grantRef })
      .from(sources)
      .where(isNull(sources.deletedAt)),
  );

  const grants = useMemo(() => new Map(sourceRows.map((s) => [s.id, s.grantRef])), [sourceRows]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const zones = useMemo(() => zoneRows.map(toPrivacyZone), [zoneRows]);
  const candidates = useMemo(
    () =>
      rows.map((r): P2pCandidate => ({
        id: r.id,
        lat: r.lat,
        lng: r.lng,
        headingDeg: r.headingDeg,
        takenAt: r.takenAt,
        // Readable now, and addressable by the native module.
        available:
          r.sourceStatus === 'available' &&
          p2pSourceUri(r, grants.get(r.dataSourceId) ?? null) !== null,
      })),
    [rows, grants],
  );
  return { rows, byId, candidates, zones, grants };
}

/** The photos a scope and its options stand for (the counts of the create screen). */
export function useShareSelection(
  library: ShareLibrary,
  scope: P2pScope | null,
  options: P2pSelectionOptions,
): P2pSelection | null {
  const { candidates, zones } = library;
  return useMemo(
    () => (scope ? resolveP2pSelection(candidates, scope, options, zones) : null),
    [candidates, zones, scope, options],
  );
}

export type SharePlan = {
  scope: P2pScope;
  quality: P2pQuality;
  /** 附带位置与朝向信息. */
  metadata: boolean;
  includeUnknownHeading: boolean;
  /** What goes to `setManifest`. */
  request: P2pManifestRequest;
  /** The photo (`photo_records.id`) behind each item of `request`, in the same order. */
  photoIds: string[];
  /** Photos in the session, and how many of them lose their position to a privacy zone. */
  total: number;
  zoneStripped: number;
};

/**
 * The manifest request of a selection. Item ids are `p1`, `p2`, ...: unique within the session,
 * never reused, and nothing about the library leaks to the receiver. Photos the native module
 * cannot address are left out (`available` of the candidates already excludes them, so this only
 * guards against a library that changed since the selection was resolved).
 */
export function buildSharePlan(args: {
  library: ShareLibrary;
  scope: P2pScope;
  selection: P2pSelection;
  quality: P2pQuality;
  metadata: boolean;
  includeUnknownHeading: boolean;
}): SharePlan {
  const { library, selection } = args;
  const items: P2pSourceItem[] = [];
  const photoIds: string[] = [];
  for (const picked of selection.items) {
    const row = library.byId.get(picked.id);
    if (!row) continue;
    const uri = p2pSourceUri(row, library.grants.get(row.dataSourceId) ?? null);
    if (!uri) continue;
    const n = items.length + 1;
    items.push({
      id: `p${n}`,
      uri,
      name: `IMG_${String(n).padStart(4, '0')}.jpg`,
      mime: 'image/jpeg',
      width: row.width,
      height: row.height,
      takenAt: row.takenAt,
      offsetMin: row.takenOffsetMin,
      metadata: picked.metadata,
      lat: picked.location?.lat ?? null,
      lng: picked.location?.lng ?? null,
      heading: picked.headingDeg,
    });
    photoIds.push(row.id);
  }
  return {
    scope: args.scope,
    quality: args.quality,
    metadata: args.metadata,
    includeUnknownHeading: args.includeUnknownHeading,
    request: { quality: args.quality, items },
    photoIds,
    total: items.length,
    zoneStripped: selection.counts.zoneStripped,
  };
}

/** A manifest item as the receiver's database wants its position: both coordinates or neither. */
export function itemPosition(item: Pick<P2pManifestItem, 'lat' | 'lng'>) {
  return item.lat !== undefined && item.lng !== undefined
    ? { lat: item.lat, lng: item.lng }
    : { lat: null, lng: null };
}

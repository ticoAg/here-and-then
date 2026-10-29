import type { LatLng } from './geo';
import { normalizeHeading } from './heading';
import { boxContains, type GeoBox } from './map-view';
import { P2P_MAX_ITEMS } from './p2p-protocol';
import { isInAnyPrivacyZone, type PrivacyZone } from './privacy';

// Which photos a P2P session offers (docs/tech-stack.md 7.5, screen 10): the scope the sender
// picked (a map area, a time range or photos chosen by hand), the options below it, and what each
// photo carries into the manifest. Pure, so the counts on the create screen are tested here.
//
// Positions and headings are the effective ones (the user's correction when there is one,
// `effectiveLocation` / `effectiveHeading` of @hereandthen/db), never the EXIF values.

/** A photo as the selection sees it. */
export type P2pCandidate = {
  id: string;
  /** Effective position; null when the photo has none. */
  lat: number | null;
  lng: number | null;
  /** Effective heading in degrees; null when unknown. */
  headingDeg: number | null;
  takenAt: number | null;
  /** The original can be read now (`sourceStatus` is `available`). Others cannot be shared. */
  available: boolean;
};

export type P2pScope =
  /** Photos with a position inside the box (the map's current view or the drawn rectangle). */
  | { kind: 'area'; box: GeoBox }
  /** Photos taken from `from` to `to`, both UTC milliseconds and both included. */
  | { kind: 'time'; from: number; to: number }
  /** The photos the user picked, in any storage state, with or without position. */
  | { kind: 'manual'; ids: readonly string[] };

export type P2pSelectionOptions = {
  /** 包含方向未知的照片. Off: photos without a heading are left out, whatever the scope. */
  includeUnknownHeading: boolean;
  /** 附带位置与朝向. Off: no photo carries a position or heading, in the manifest or in the file. */
  includeMetadata: boolean;
};

export const DEFAULT_P2P_OPTIONS: P2pSelectionOptions = {
  includeUnknownHeading: true,
  includeMetadata: true,
};

/** What goes into the manifest and the file of one selected photo. */
export type P2pSelectedItem = {
  id: string;
  /** Position to send; null when metadata is off, the photo has none, or it lies in a privacy zone. */
  location: LatLng | null;
  /** Heading to send, in [0, 360); null under the same conditions. */
  headingDeg: number | null;
  /** `strip`: remove every GPS and heading tag from the file. `write`: put `location` and `headingDeg` in. */
  metadata: 'strip' | 'write';
};

export type P2pSelectionCounts = {
  /** Photos that match the scope (for a manual scope: the picked ids that exist). */
  inScope: number;
  /** Manual scope: picked ids that are no longer in the library. */
  notFound: number;
  /** In scope but the original cannot be read now: not shared. */
  unavailable: number;
  /** Readable, but the heading is unknown and 包含方向未知 is off: not shared. */
  unknownHeadingExcluded: number;
  /** Photos in the session. */
  selected: number;
  /** Selected photos that carry a position / a heading. */
  withLocation: number;
  withHeading: number;
  /** Selected, metadata on, but inside a privacy zone: sent without position and heading. */
  zoneStripped: number;
  /** Selected photos whose heading is unknown. */
  unknownHeadingSelected: number;
  /** Selected photos with no position in the index. */
  noLocation: number;
};

export type P2pSelection = {
  /** Oldest first (photos without a time last), so the receiver sees the story in order. */
  items: P2pSelectedItem[];
  counts: P2pSelectionCounts;
  /** More photos than a session may hold (`P2P_MAX_ITEMS`): the create screen must not start. */
  exceedsLimit: boolean;
};

const hasPosition = (c: P2pCandidate): c is P2pCandidate & { lat: number; lng: number } =>
  c.lat !== null && c.lng !== null && Number.isFinite(c.lat) && Number.isFinite(c.lng);

const hasHeading = (c: P2pCandidate): c is P2pCandidate & { headingDeg: number } =>
  c.headingDeg !== null && Number.isFinite(c.headingDeg);

function inScope(c: P2pCandidate, scope: Exclude<P2pScope, { kind: 'manual' }>): boolean {
  if (scope.kind === 'area') return hasPosition(c) && boxContains(scope.box, c.lat, c.lng);
  return c.takenAt !== null && c.takenAt >= scope.from && c.takenAt <= scope.to;
}

/**
 * The session's photo list and the numbers the create screen shows. `zones` are the sender's
 * privacy zones (decision 2): with metadata on, a photo whose position lies inside one is still
 * shared but loses its position and heading.
 */
export function resolveP2pSelection(
  candidates: readonly P2pCandidate[],
  scope: P2pScope,
  options: P2pSelectionOptions,
  zones: readonly PrivacyZone[],
): P2pSelection {
  let matched: P2pCandidate[];
  let notFound = 0;
  if (scope.kind === 'manual') {
    const wanted = new Set(scope.ids);
    matched = candidates.filter((c) => wanted.has(c.id));
    notFound = wanted.size - matched.length;
  } else {
    matched = candidates.filter((c) => inScope(c, scope));
  }

  const counts: P2pSelectionCounts = {
    inScope: matched.length,
    notFound,
    unavailable: 0,
    unknownHeadingExcluded: 0,
    selected: 0,
    withLocation: 0,
    withHeading: 0,
    zoneStripped: 0,
    unknownHeadingSelected: 0,
    noLocation: 0,
  };

  const chosen: { candidate: P2pCandidate; item: P2pSelectedItem }[] = [];
  for (const c of matched) {
    if (!c.available) {
      counts.unavailable++;
      continue;
    }
    if (!options.includeUnknownHeading && !hasHeading(c)) {
      counts.unknownHeadingExcluded++;
      continue;
    }
    let item: P2pSelectedItem;
    if (!options.includeMetadata) {
      item = { id: c.id, location: null, headingDeg: null, metadata: 'strip' };
    } else if (hasPosition(c) && isInAnyPrivacyZone(c, zones)) {
      counts.zoneStripped++;
      item = { id: c.id, location: null, headingDeg: null, metadata: 'strip' };
    } else {
      item = {
        id: c.id,
        location: hasPosition(c) ? { lat: c.lat, lng: c.lng } : null,
        headingDeg: hasHeading(c) ? normalizeHeading(c.headingDeg) : null,
        metadata: 'write',
      };
    }
    chosen.push({ candidate: c, item });
    counts.selected++;
    if (item.location) counts.withLocation++;
    if (item.headingDeg !== null) counts.withHeading++;
    if (!hasHeading(c)) counts.unknownHeadingSelected++;
    if (!hasPosition(c)) counts.noLocation++;
  }

  chosen.sort((a, b) => {
    const ta = a.candidate.takenAt;
    const tb = b.candidate.takenAt;
    if (ta !== tb) {
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta - tb;
    }
    return a.candidate.id < b.candidate.id ? -1 : a.candidate.id > b.candidate.id ? 1 : 0;
  });

  return {
    items: chosen.map((x) => x.item),
    counts,
    exceedsLimit: chosen.length > P2P_MAX_ITEMS,
  };
}

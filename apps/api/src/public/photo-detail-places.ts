import {
  haversineMeters,
  isOnSitePhoto,
  isPositionCorrected,
  ON_SITE_RADIUS_M,
  privacyZoneBox,
  type GeoBox,
  type PublicPlaceRefDto,
} from '@hereandthen/core';
import { and, eq, gte, or, sql, type SQL } from 'drizzle-orm';

import { places, type Db, type PlaceRow } from '../db';
import type { PublicPhoto } from './photo-detail-dto';

// The 实地 (on-site) place of a public photo (docs/tech-stack.md 7.4, decision 7): the nearest
// cached `osm` place within `ON_SITE_RADIUS_M` of a photo with an exact position that comes from
// the original GPS and has a known capture time. Only `osm` places have a page to link to.

/** Boxes in one statement: four bound values each, and D1 allows 100 per statement. */
const BOXES_PER_QUERY = 20;
/** Photos closer than this in a grid cell share one query box. */
const CELL_DEG = 0.01;

type Spot = { id: string; lat: number; lng: number };

/** Whether the photo can be an on-site photo of any place: exact, original GPS, known time. */
function onSiteCandidate(photo: PublicPhoto): boolean {
  const { dto, row } = photo;
  return !dto.approx && !isPositionCorrected(row) && row.takenAt != null;
}

function boxCondition(box: GeoBox): SQL {
  return and(
    gte(places.lat, box.south),
    sql`${places.lat} <= ${box.north}`,
    gte(places.lng, box.west),
    sql`${places.lng} <= ${box.east}`,
  )!;
}

/** One box per grid cell around the photos in it, grown by the on-site radius. */
function queryBoxes(spots: readonly Spot[]): GeoBox[] {
  const cells = new Map<string, { min: Spot; max: Spot }>();
  for (const s of spots) {
    const key = `${Math.floor(s.lat / CELL_DEG)},${Math.floor(s.lng / CELL_DEG)}`;
    const cell = cells.get(key);
    if (!cell) {
      cells.set(key, { min: s, max: s });
    } else {
      cell.min = { id: '', lat: Math.min(cell.min.lat, s.lat), lng: Math.min(cell.min.lng, s.lng) };
      cell.max = { id: '', lat: Math.max(cell.max.lat, s.lat), lng: Math.max(cell.max.lng, s.lng) };
    }
  }
  return [...cells.values()].map(({ min, max }) => {
    const a = privacyZoneBox({ lat: min.lat, lng: min.lng, radiusM: ON_SITE_RADIUS_M });
    const b = privacyZoneBox({ lat: max.lat, lng: max.lng, radiusM: ON_SITE_RADIUS_M });
    return {
      south: Math.min(a.south, b.south),
      north: Math.max(a.north, b.north),
      west: Math.min(a.west, b.west),
      east: Math.max(a.east, b.east),
    };
  });
}

/**
 * The on-site place of each photo that has one, by photo id. The photos are the public ones of a
 * response (their `dto` holds the public position, their `row` the stored fields that decide
 * whether the position is the original GPS). One query per 20 grid cells.
 */
export async function findOnSitePlaces(
  db: Db,
  photos: readonly PublicPhoto[],
): Promise<Map<string, PlaceRow>> {
  const candidates = photos.filter(onSiteCandidate);
  const found = new Map<string, PlaceRow>();
  if (candidates.length === 0) return found;

  const boxes = queryBoxes(
    candidates.map((p) => ({ id: p.dto.id, lat: p.dto.lat, lng: p.dto.lng })),
  );
  // A place without a name cannot be shown, so it is not "the place" of a photo.
  const nearby: PlaceRow[] = [];
  for (let i = 0; i < boxes.length; i += BOXES_PER_QUERY) {
    const chunk = boxes.slice(i, i + BOXES_PER_QUERY);
    const rows = await db
      .select()
      .from(places)
      .where(and(eq(places.provider, 'osm'), or(...chunk.map(boxCondition))))
      .all();
    nearby.push(...rows.filter((p) => pickPlaceName(p.names, undefined) !== ''));
  }

  for (const { dto, row } of candidates) {
    const at = { lat: dto.lat, lng: dto.lng };
    const candidate = {
      lat: dto.lat,
      lng: dto.lng,
      approx: dto.approx,
      positionCorrected: isPositionCorrected(row),
      takenAt: row.takenAt,
    };
    let best: { place: PlaceRow; distance: number } | null = null;
    for (const place of nearby) {
      if (!isOnSitePhoto(candidate, place)) continue;
      const distance = haversineMeters(at, place);
      if (!best || distance < best.distance) best = { place, distance };
    }
    if (best) found.set(dto.id, best.place);
  }
  return found;
}

// ---- names ---------------------------------------------------------------------------------------

/** The language tags of an `Accept-Language` header, most wanted first. */
export function acceptedLanguages(header: string | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      const weight = q === undefined ? 1 : Number(q);
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((x) => x.tag !== '' && x.tag !== '*' && x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((x) => x.tag);
}

/**
 * The best of a place's cached names for the languages the request prefers: an exact tag, then
 * the same language with another script or region (`zh` finds `zh-Hans`), then English, then any.
 * Empty when the place has no name.
 */
export function pickPlaceName(
  names: Readonly<Record<string, string>>,
  acceptLanguage: string | undefined,
): string {
  const entries = Object.entries(names).filter(([, v]) => typeof v === 'string' && v.trim() !== '');
  const lookup = new Map(entries.map(([k, v]) => [k.toLowerCase(), v]));
  for (const tag of acceptedLanguages(acceptLanguage)) {
    const lower = tag.toLowerCase();
    const exact = lookup.get(lower);
    if (exact) return exact;
    const language = lower.split('-')[0] ?? lower;
    const sameLanguage = entries.find(([k]) => k.toLowerCase().split('-')[0] === language);
    if (sameLanguage) return sameLanguage[1];
  }
  return lookup.get('en') ?? entries[0]?.[1] ?? '';
}

/** A cached place as the DTO of the photo detail; null when it has no usable name. */
export function toPlaceRef(
  place: PlaceRow,
  acceptLanguage: string | undefined,
): PublicPlaceRefDto | null {
  const name = pickPlaceName(place.names, acceptLanguage);
  if (name === '') return null;
  return {
    provider: place.provider,
    providerId: place.providerId,
    name,
    names: place.names,
    kind: place.kind,
    lat: place.lat,
    lng: place.lng,
  };
}

// Gallery filters applied in memory over one scoped list, so switching a chip is instant and the
// chips can show their counts from the same pass.

export type Tristate = 'any' | 'known' | 'unknown';

/** 位置 and 朝向: independent, each `any` (no filter), `known` (有) or `unknown` (无 / 方向未知). */
export type GalleryFilter = { location: Tristate; heading: Tristate };

export const NO_GALLERY_FILTER: GalleryFilter = { location: 'any', heading: 'any' };

export type GalleryFacets = {
  lat: number | null;
  lng: number | null;
  headingDeg: number | null;
};

/** A position is both coordinates; half of one counts as none. */
export const hasPosition = (p: GalleryFacets) => p.lat != null && p.lng != null;

function matches(p: GalleryFacets, f: GalleryFilter): boolean {
  if (f.location !== 'any' && hasPosition(p) !== (f.location === 'known')) return false;
  if (f.heading !== 'any' && (p.headingDeg != null) !== (f.heading === 'known')) return false;
  return true;
}

/** The photos that pass the filter, in their order. Returns `photos` itself when no filter is set. */
export function filterGalleryPhotos<P extends GalleryFacets>(
  photos: readonly P[],
  filter: GalleryFilter,
): readonly P[] {
  if (filter.location === 'any' && filter.heading === 'any') return photos;
  return photos.filter((p) => matches(p, filter));
}

export type GalleryCounts = {
  total: number;
  withLocation: number;
  withoutLocation: number;
  withHeading: number;
  withoutHeading: number;
};

/** Counts for the chips: of the whole scoped list, not of the filtered one. */
export function countGalleryFacets(photos: readonly GalleryFacets[]): GalleryCounts {
  const out: GalleryCounts = {
    total: photos.length,
    withLocation: 0,
    withoutLocation: 0,
    withHeading: 0,
    withoutHeading: 0,
  };
  for (const p of photos) {
    if (hasPosition(p)) out.withLocation += 1;
    else out.withoutLocation += 1;
    if (p.headingDeg != null) out.withHeading += 1;
    else out.withoutHeading += 1;
  }
  return out;
}

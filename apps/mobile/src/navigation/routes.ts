import type { Bbox } from '@hereandthen/db';
import type { Href } from 'expo-router';

/**
 * Routes of the app and their parameters, in one place so features link to each other without
 * knowing file names. Screens that do not exist yet are reserved here: the file under `app/`
 * exists as a placeholder and the owning feature replaces its body.
 *
 * | Route                    | File                      | Owner (issue)        | Params                              |
 * |--------------------------|---------------------------|----------------------|-------------------------------------|
 * | `/` (map tab)            | app/(tabs)/index.tsx      | map (#11)            | none                                |
 * | `/gallery`               | app/(tabs)/gallery.tsx    | gallery (#13, #14)   | `sourceId?`, `status?` (see below)  |
 * | `/me`                    | app/(tabs)/me/index.tsx   | sources (#17)        | none                                |
 * | `/photo/[id]`            | app/photo/[id].tsx        | detail (#15)         | `id`: photo_records.id              |
 * | `/fix`                   | app/fix.tsx               | fix (#16)            | `ids`: comma-separated photo ids    |
 * | `/heading`               | app/heading.tsx           | heading (#12)        | `bbox?`: `south,west,north,east`    |
 * | `/sources/select`        | app/sources/select.tsx    | sources (#9)         | `mode?`: `add`                      |
 * | `/sources/scan`          | app/sources/scan.tsx      | sources (#10)        | none                                |
 *
 * The gallery's filter params come from the "view deleted" link on a source card in 我的:
 * - `sourceId`: `sources.id`. Only photos of this source.
 * - `status`: one of `available`, `cloudOnly`, `missing`, `noAccess` (`SourceStatus`). Only photos whose
 *   original is in this state. `missing` is "source file deleted".
 * Both map onto `PhotoFilter` of `@hereandthen/db` (`dataSourceId`, `statuses`). Use `parseGalleryParams`.
 */

const STATUSES = ['available', 'cloudOnly', 'missing', 'noAccess'] as const;
export type GalleryStatus = (typeof STATUSES)[number];

export type GalleryParams = { sourceId?: string; status?: GalleryStatus };

type RawParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Reads the gallery's search params (from `useLocalSearchParams`), ignoring invalid values. */
export function parseGalleryParams(raw: RawParams): GalleryParams {
  const sourceId = first(raw.sourceId) || undefined;
  const status = first(raw.status);
  return {
    sourceId,
    status: STATUSES.find((s) => s === status),
  };
}

/** The `ids` param of `/fix` as a list. */
export function parseFixIds(raw: RawParams): string[] {
  return (first(raw.ids) ?? '').split(',').filter(Boolean);
}

export type { Bbox };

/** The `bbox` param of `/heading`; null if absent or malformed. */
export function parseHeadingBbox(raw: RawParams): Bbox | null {
  const parts = (first(raw.bbox) ?? '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [south, west, north, east] = parts as [number, number, number, number];
  return { south, west, north, east };
}

export const routes = {
  map: '/' as Href,
  gallery: (params: GalleryParams = {}): Href => ({
    pathname: '/gallery',
    params: {
      ...(params.sourceId && { sourceId: params.sourceId }),
      ...(params.status && { status: params.status }),
    },
  }),
  me: '/me' as Href,
  photo: (id: string): Href => ({ pathname: '/photo/[id]', params: { id } }),
  fix: (ids: string[]): Href => ({ pathname: '/fix', params: { ids: ids.join(',') } }),
  heading: (bbox?: Bbox): Href => ({
    pathname: '/heading',
    params: bbox ? { bbox: `${bbox.south},${bbox.west},${bbox.north},${bbox.east}` } : {},
  }),
  selectSources: (mode?: 'add'): Href => ({
    pathname: '/sources/select',
    params: mode ? { mode } : {},
  }),
  scanProgress: '/sources/scan' as Href,
} as const;

import { haversineMeters, type LatLng } from './geo';
import { runtimeOffsetMinAt, summarizePlace, type GroupPlace } from './timeline';
import { tripDayNumber } from './trip-day';

// 从相册识别 (spec 「主题与旅行模式」, issue #18): finds runs of several days of photos taken
// away from home and suggests them as trips. Pure; the trips page feeds it the located photos of
// the index.
//
// Home is not a setting in M2. It is the 0.1 degree grid cell (about 11 km) in which the library
// has photos on the most different days (ties: most photos); home is the mean position of the
// photos in that cell. "Away" is farther than `homeRadiusM` from it. A trip candidate is a run of
// away photos that is not interrupted by a photo at home and has no pause longer than
// `maxGapMs`; it must span `minDays` calendar days and hold `minPhotos` photos.

const DAY_MS = 86_400_000;

export type AlbumPhoto = {
  id: string;
  /** UTC milliseconds; photos without a capture time are ignored. */
  takenAt: number | null;
  takenOffsetMin: number | null;
  /** Effective position; photos without one are ignored. */
  lat: number | null;
  lng: number | null;
  placeName?: string | null;
};

export type SuggestOptions = {
  /** Distance from home beyond which a photo counts as away. Default 50 km. */
  homeRadiusM?: number;
  /** Calendar days the run must span. Default 2. */
  minDays?: number;
  /** Photos the run must hold. Default 5. */
  minPhotos?: number;
  /** Longest pause inside a run. Default 3 days. */
  maxGapMs?: number;
  /** Time ranges that are covered already (existing trips); overlapping runs are dropped. */
  excludeRanges?: readonly { startMs: number; endMs: number }[];
  /** Photos in the thumbnail sample of a suggestion. Default 5. */
  sampleSize?: number;
  /** Use this as home instead of deriving it from the library. */
  home?: LatLng | null;
  deviceOffsetMinAt?: (epochMs: number) => number;
};

export type TripSuggestion = {
  /**
   * Deterministic key of the run: the local date of its first photo and the 0.1 degree cell of
   * that photo (`2026-07-17@36.1,120.4`). It does not change when photos are added after the
   * run's end, so a dismissed suggestion stays dismissed.
   */
  key: string;
  startMs: number;
  endMs: number;
  /** Calendar days from the first to the last photo. */
  days: number;
  photoCount: number;
  /** Distinct places, counted as 0.005 degree cells (about 500 m). */
  placeCount: number;
  center: LatLng;
  place: GroupPlace;
  /** Ids of up to `sampleSize` photos spread over the run, for thumbnails. */
  samplePhotoIds: string[];
};

type Located = {
  id: string;
  t: number;
  lat: number;
  lng: number;
  offsetMin: number;
  placeName: string | null;
};

function locate(photos: readonly AlbumPhoto[], deviceOffset: (ms: number) => number): Located[] {
  const out: Located[] = [];
  for (const p of photos) {
    if (p.takenAt == null || p.lat == null || p.lng == null) continue;
    if (!Number.isFinite(p.takenAt) || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    out.push({
      id: p.id,
      t: p.takenAt,
      lat: p.lat,
      lng: p.lng,
      offsetMin: p.takenOffsetMin ?? deviceOffset(p.takenAt),
      placeName: p.placeName ?? null,
    });
  }
  return out.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
}

const localDay = (p: Pick<Located, 't' | 'offsetMin'>) =>
  Math.floor((p.t + p.offsetMin * 60_000) / DAY_MS);

const cellOf = (lat: number, lng: number, size: number) =>
  `${Math.floor(lat / size)},${Math.floor(lng / size)}`;

/** The most common place of the library, as described above; null for no located photos. */
export function findHome(
  photos: readonly AlbumPhoto[],
  options: Pick<SuggestOptions, 'deviceOffsetMinAt'> = {},
): LatLng | null {
  return homeOf(locate(photos, options.deviceOffsetMinAt ?? runtimeOffsetMinAt));
}

function homeOf(located: readonly Located[]): LatLng | null {
  const cells = new Map<string, { days: Set<number>; n: number; sumLat: number; sumLng: number }>();
  for (const p of located) {
    const key = cellOf(p.lat, p.lng, 0.1);
    let c = cells.get(key);
    if (!c) {
      c = { days: new Set(), n: 0, sumLat: 0, sumLng: 0 };
      cells.set(key, c);
    }
    c.days.add(localDay(p));
    c.n += 1;
    c.sumLat += p.lat;
    c.sumLng += p.lng;
  }
  let best: { days: number; n: number; sumLat: number; sumLng: number } | null = null;
  for (const c of cells.values()) {
    if (!best || c.days.size > best.days || (c.days.size === best.days && c.n > best.n)) {
      best = { days: c.days.size, n: c.n, sumLat: c.sumLat, sumLng: c.sumLng };
    }
  }
  return best ? { lat: best.sumLat / best.n, lng: best.sumLng / best.n } : null;
}

/** Trip suggestions, newest first. Empty when the library has no home or no run qualifies. */
export function suggestTrips(
  photos: readonly AlbumPhoto[],
  options: SuggestOptions = {},
): TripSuggestion[] {
  const homeRadiusM = options.homeRadiusM ?? 50_000;
  const minDays = options.minDays ?? 2;
  const minPhotos = options.minPhotos ?? 5;
  const maxGapMs = options.maxGapMs ?? 3 * DAY_MS;
  const sampleSize = options.sampleSize ?? 5;
  const exclude = options.excludeRanges ?? [];
  const located = locate(photos, options.deviceOffsetMinAt ?? runtimeOffsetMinAt);
  const home = options.home !== undefined ? options.home : homeOf(located);
  if (!home) return [];

  const runs: Located[][] = [];
  let run: Located[] = [];
  const flush = () => {
    if (run.length > 0) runs.push(run);
    run = [];
  };
  for (const p of located) {
    if (haversineMeters(home, p) <= homeRadiusM) {
      flush(); // a photo at home ends the trip
      continue;
    }
    const last = run[run.length - 1];
    if (last && p.t - last.t > maxGapMs) flush();
    run.push(p);
  }
  flush();

  const out: TripSuggestion[] = [];
  for (const r of runs) {
    const first = r[0]!;
    const last = r[r.length - 1]!;
    const days = tripDayNumber(first.t, last.t, first.offsetMin);
    if (days < minDays || r.length < minPhotos) continue;
    if (exclude.some((x) => first.t <= x.endMs && last.t >= x.startMs)) continue;

    const places = new Set(r.map((p) => cellOf(p.lat, p.lng, 0.005)));
    const center = {
      lat: r.reduce((s, p) => s + p.lat, 0) / r.length,
      lng: r.reduce((s, p) => s + p.lng, 0) / r.length,
    };
    const step = r.length / Math.min(sampleSize, r.length);
    const sample = new Set<string>();
    for (let i = 0; i < Math.min(sampleSize, r.length); i++) {
      sample.add(r[Math.floor(i * step)]!.id);
    }
    out.push({
      key: suggestionKey(first),
      startMs: first.t,
      endMs: last.t,
      days,
      photoCount: r.length,
      placeCount: places.size,
      center,
      place: summarizePlace(r),
      samplePhotoIds: [...sample],
    });
  }
  return out.sort((a, b) => b.startMs - a.startMs);
}

function suggestionKey(first: Located): string {
  const d = new Date(first.t + first.offsetMin * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const cell = `${(Math.floor(first.lat * 10) / 10).toFixed(1)},${(Math.floor(first.lng * 10) / 10).toFixed(1)}`;
  return `${date}@${cell}`;
}

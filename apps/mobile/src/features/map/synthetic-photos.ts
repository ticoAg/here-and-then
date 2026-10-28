import type { LocatedPhoto } from './located-photos';

const CITIES: [lat: number, lng: number][] = [
  [35.68, 139.76], // Tokyo
  [34.05, -118.25], // Los Angeles
  [48.86, 2.35], // Paris
  [-33.87, 151.21], // Sydney
  [30.67, 104.07], // Chengdu
];

/** Small deterministic PRNG (mulberry32) so every run shows the same points. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Synthetic photos for the S2 benchmark: dense around a few cities (sum of three uniforms
 * approximates a bell curve) plus sparse scatter. About 25% have no heading. They have no
 * original, so the map draws them as plain dots.
 */
export function syntheticPhotos(count: number, seed = 1): LocatedPhoto[] {
  const rand = prng(seed);
  const bell = () => (rand() + rand() + rand() - 1.5) / 1.5; // -1..1, peaked at 0
  const from = Date.UTC(2018, 0, 1);
  const span = Date.UTC(2026, 9, 1) - from;
  return Array.from({ length: count }, (_, i) => {
    const [clat, clng] = CITIES[Math.floor(rand() * CITIES.length)]!;
    const spread = rand() < 0.9 ? 0.15 : 2; // degrees; 10% of points are scattered widely
    return {
      id: `synthetic-${i}`,
      lat: Math.max(-85, Math.min(85, clat + bell() * spread)),
      lng: clng + bell() * spread,
      headingDeg: rand() < 0.25 ? null : Math.floor(rand() * 3600) / 10,
      takenAt: from + Math.floor(rand() * span),
      takenOffsetMin: null,
      placeName: null,
      source: null,
      sourceStatus: 'available',
    };
  });
}

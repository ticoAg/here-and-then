import { escapeHtml } from '@hereandthen/blog-schema';
import { HEADING_BUCKET_COUNT } from '@hereandthen/core';

// The compass drawing of a place page: eight wedges, one per sector clockwise from north, as long
// as the share of photos facing that way. Built only from numbers and escaped labels; the colors
// come from the page stylesheet (classes), so it follows the dark theme. No script.

const SIZE = 200;
const CENTER = SIZE / 2;
const MAX_RADIUS = 72;
const MIN_RADIUS = 16;
const SECTOR_DEG = 360 / HEADING_BUCKET_COUNT;

const round1 = (n: number) => Math.round(n * 10) / 10;
const point = (radius: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return `${round1(CENTER + radius * Math.sin(rad))} ${round1(CENTER - radius * Math.cos(rad))}`;
};

export type HeadingRoseOptions = {
  /** Text read out by screen readers. */
  label: string;
  /** Letters for north, east, south and west. */
  cardinals: readonly [string, string, string, string];
};

/** `buckets`: photo counts per sector (N, NE, E, ...). */
export function renderHeadingRose(buckets: readonly number[], options: HeadingRoseOptions): string {
  const counts = Array.from({ length: HEADING_BUCKET_COUNT }, (_, i) => {
    const n = buckets[i];
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
  });
  const max = Math.max(...counts);
  const wedges = counts
    .map((count, i) => {
      if (count === 0) return '';
      const share = count / max;
      const r = round1(MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(share));
      const centerDeg = i * SECTOR_DEG;
      const from = point(r, centerDeg - SECTOR_DEG / 2);
      const to = point(r, centerDeg + SECTOR_DEG / 2);
      const opacity = Math.round((0.3 + 0.6 * share) * 100) / 100;
      return `<path class="rose-wedge" fill-opacity="${opacity}" d="M${CENTER} ${CENTER} L${from} A${r} ${r} 0 0 1 ${to} Z"/>`;
    })
    .join('');
  const spokes = [0, 45, 90, 135]
    .map(
      (deg) =>
        `<path class="rose-spoke" d="M${point(MAX_RADIUS, deg)} L${point(MAX_RADIUS, deg + 180)}"/>`,
    )
    .join('');
  const [n, e, s, w] = options.cardinals.map(escapeHtml);
  const labels =
    `<text class="rose-label" x="${CENTER}" y="14" text-anchor="middle">${n}</text>` +
    `<text class="rose-label" x="${SIZE - 8}" y="${CENTER + 4}" text-anchor="middle">${e}</text>` +
    `<text class="rose-label" x="${CENTER}" y="${SIZE - 6}" text-anchor="middle">${s}</text>` +
    `<text class="rose-label" x="8" y="${CENTER + 4}" text-anchor="middle">${w}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}" role="img" aria-label="${escapeHtml(options.label)}">` +
    `<circle class="rose-ring" cx="${CENTER}" cy="${CENTER}" r="${MAX_RADIUS}"/>` +
    spokes +
    wedges +
    `<circle class="rose-dot" cx="${CENTER}" cy="${CENTER}" r="5"/>` +
    labels +
    '</svg>'
  );
}

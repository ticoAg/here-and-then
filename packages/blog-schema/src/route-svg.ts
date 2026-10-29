import { escapeHtml } from './escape';

// A static drawing of a route for the route map block: the stops as numbered dots joined by a
// line, on a plain background. No map tiles and no script, so it renders in an e-mail, in an
// <img> and in the editor alike. The output is a complete `<svg>` string built only from numbers
// and escaped text, safe to inline in HTML.

export type RoutePoint = { lat: number; lng: number };

export type RouteSvgOptions = {
  width?: number;
  height?: number;
  /** Space around the drawing in px. */
  padding?: number;
  /** Text read out by screen readers (becomes `aria-label`). */
  label?: string;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Draws the points in order (equirectangular, longitude scaled by cos(latitude), north up), fitted
 * into the box. One point is drawn centred. No points gives an empty drawing.
 */
export function renderRouteSvg(
  points: readonly RoutePoint[],
  options: RouteSvgOptions = {},
): string {
  const width = options.width ?? 640;
  const height = options.height ?? 360;
  const pad = options.padding ?? 32;
  const label = escapeHtml(options.label ?? 'Route');
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${label}">`;
  const background = `<rect width="${width}" height="${height}" fill="#f2f0ea"/>`;
  if (points.length === 0) return `${head}${background}</svg>`;

  const meanLat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
  const kx = Math.cos((meanLat * Math.PI) / 180);
  const xs = points.map((p) => p.lng * kx);
  const ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const scale =
    spanX === 0 && spanY === 0
      ? 0
      : Math.min(
          spanX === 0 ? Infinity : (width - 2 * pad) / spanX,
          spanY === 0 ? Infinity : (height - 2 * pad) / spanY,
        );
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const at = points.map((_, i) => ({
    x: round1(offsetX + ((xs[i] as number) - minX) * scale),
    y: round1(offsetY + ((ys[i] as number) - minY) * scale),
  }));

  const line =
    at.length > 1
      ? `<polyline points="${at.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#e8743b" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`
      : '';
  const dots = at
    .map(
      (p, i) =>
        `<circle cx="${p.x}" cy="${p.y}" r="10" fill="#1f2937"/><text x="${p.x}" y="${round1(p.y + 4)}" font-size="11" font-family="sans-serif" text-anchor="middle" fill="#ffffff">${i + 1}</text>`,
    )
    .join('');
  return `${head}${background}${line}${dots}</svg>`;
}

import type { BlogDoc } from './doc';
import { extractStops } from './stops';

/**
 * The stop number (1-based, as in the route) of each `poiCard` of the document, in reading
 * order. A card that repeats the place right before it within the day shares that place's
 * number, exactly like `extractStops` counts it once. A reader shows these numbers next to the
 * route drawing so the two match.
 */
export function poiCardNumbers(doc: BlogDoc): number[] {
  const stops = extractStops(doc);
  const numbers: number[] = [];
  let current = -1;
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type !== 'poiCard') continue;
      const a = block.attrs;
      const last = stops[current];
      const repeats =
        last !== undefined &&
        last.day === day.attrs.day &&
        last.provider === a.provider &&
        (a.provider === 'point'
          ? last.lat === a.lat && last.lng === a.lng
          : last.providerId === a.providerId);
      if (!repeats) current += 1;
      numbers.push(current + 1);
    }
  }
  return numbers;
}

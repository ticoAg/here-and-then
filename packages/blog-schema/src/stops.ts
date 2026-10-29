import type { BlogDoc, StopProvider } from './doc';

// The route of a published blog is the ordered list of its stops (decision 5 of docs/tech-stack.md
// 7.4): the poiCards of the document, in reading order. There is never a GPS track in it.

export type BlogStop = {
  /** Order in the route, from 0. */
  ord: number;
  /** Day of the trip (the day section the card is in). */
  day: number;
  provider: StopProvider;
  providerId: string;
  name: string;
  lat: number;
  lng: number;
  kind: string | null;
  onSite: boolean;
};

/** Stops that have a place page (`provider = 'osm'`); custom places and points have none. */
export const hasPlacePage = (stop: Pick<BlogStop, 'provider'>): boolean => stop.provider === 'osm';

const samePlace = (a: BlogStop, b: BlogStop) =>
  a.day === b.day &&
  a.provider === b.provider &&
  (a.provider === 'point' ? a.lat === b.lat && a.lng === b.lng : a.providerId === b.providerId);

/**
 * The stops of a document in order. The same place twice in a row within a day (a card inserted
 * twice) counts once; a place visited again later, or on another day, is a stop again. Run it on
 * the public document to get the public route.
 */
export function extractStops(doc: BlogDoc): BlogStop[] {
  const stops: BlogStop[] = [];
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type !== 'poiCard') continue;
      const a = block.attrs;
      const stop: BlogStop = {
        ord: stops.length,
        day: day.attrs.day,
        provider: a.provider,
        providerId: a.providerId,
        name: a.name,
        lat: a.lat,
        lng: a.lng,
        kind: a.kind,
        onSite: a.onSite,
      };
      const last = stops[stops.length - 1];
      if (last && samePlace(last, stop)) {
        last.onSite = last.onSite || stop.onSite;
        continue;
      }
      stops.push(stop);
    }
  }
  return stops;
}

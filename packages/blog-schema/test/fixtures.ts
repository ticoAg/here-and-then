import {
  blogDoc,
  daySection,
  genKeys,
  heading,
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  poiCard,
  routeMap,
  type BlogDoc,
} from '../src';

/** A generated draft of a two-day trip, as the app's generator would build it. */
export function generatedDraft(): BlogDoc {
  return blogDoc([
    daySection(
      1,
      'Chengdu to Xinduqiao',
      [
        paragraph('Left town at seven.', { genKey: genKeys.summary(1) }),
        poiCard(
          {
            provider: 'osm',
            providerId: 'node/100',
            name: 'Zheduo Pass',
            lat: 30.07,
            lng: 101.8,
            kind: 'natural',
            onSite: true,
          },
          { genKey: genKeys.poi(1, 'osm', 'node/100') },
        ),
        photo('p1', '', { genKey: genKeys.photo(1, 'p1') }),
        photoGrid(['p2', 'p3', 'p4'], { genKey: genKeys.photoGrid(1, 'p2') }),
        routeMap(1, { genKey: genKeys.route(1) }),
      ],
      { genKey: genKeys.day(1) },
    ),
    daySection(
      2,
      'Litang',
      [
        paragraph('Thin air in Litang.', { genKey: genKeys.summary(2) }),
        poiCard(
          { provider: 'osm', providerId: 'node/200', name: 'Litang', lat: 30.0, lng: 100.27 },
          { genKey: genKeys.poi(2, 'osm', 'node/200') },
        ),
        noteQuote(
          {
            noteId: 'n1',
            text: 'The lake is milky blue.',
            kind: 'voice',
            time: 1_760_000_000_000,
            offsetMin: 480,
            place: 'Milk Lake',
            lat: 29.1,
            lng: 100.3,
          },
          { genKey: genKeys.note(2, 'n1') },
        ),
      ],
      { genKey: genKeys.day(2) },
    ),
  ]);
}

export { heading };

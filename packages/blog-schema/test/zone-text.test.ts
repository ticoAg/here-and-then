import { describe, expect, it } from 'vitest';
import type { PrivacyZone } from '@hereandthen/core';
import {
  blogDoc,
  buildBlogDraft,
  daySection,
  extractStops,
  findZoneMentions,
  genKeys,
  noteQuote,
  paragraph,
  photo,
  poiCard,
  toPublicDoc,
  zonePlaceNames,
  type BlogDoc,
  type DraftEvent,
  type DraftInput,
  type DraftNote,
} from '../src';

// Names of places inside a privacy zone must not survive in generated text (the day title, the
// day's summary paragraph, note place labels), neither in a fresh draft nor in a draft that was
// generated before the zone existed and is served now.

const HOME = { lat: 30.0, lng: 100.0 };
const zone: PrivacyZone = { ...HOME, radiusM: 300 };
const options = { location: 'exact', time: 'minute' } as const;

const labels: DraftInput['labels'] = {
  dayTitle: ({ day, from, to }) =>
    from === null
      ? `第 ${day} 天`
      : to === null
        ? `第 ${day} 天 · ${from}`
        : `第 ${day} 天 · ${from} → ${to}`,
  daySummary: ({ places }) => (places.length > 0 ? `从${places.join('、')}。` : '拍下几张照片。'),
  unnamedPlace: () => '某处附近',
};

const event = (i: number, name: string, lat: number, lng: number): DraftEvent => ({
  id: `e${i}`,
  poiId: `p${i}`,
  place: {
    provider: 'custom',
    providerId: `c${i}`,
    names: { en: name },
    kind: null,
    lat,
    lng,
  },
  startAt: i * 1000,
  endAt: i * 1000 + 500,
  center: { lat, lng },
  orderIndex: i,
  day: 1,
});

const note = (id: string, eventId: string | null, over: Partial<DraftNote> = {}): DraftNote => ({
  id,
  kind: 'text',
  text: 'hello',
  createdAt: 5,
  lat: null,
  lng: null,
  eventId,
  checkIn: false,
  onSite: false,
  ...over,
});

const draftInput = (
  events: DraftEvent[],
  notes: DraftNote[],
  zones?: PrivacyZone[],
): DraftInput => ({
  trip: { name: 'Trip', startAt: 0, endAt: 1000, offsetMin: 0, distanceM: null },
  events,
  photos: [],
  notes,
  language: 'en',
  labels,
  zones,
});

const texts = (doc: BlogDoc): string =>
  JSON.stringify(
    doc.content.map((d) => [
      d.attrs.title,
      d.content.map((b) =>
        b.type === 'paragraph'
          ? (b.content ?? []).map((n) => (n.type === 'text' ? n.text : ''))
          : b.type === 'noteQuote'
            ? b.attrs.place
            : null,
      ),
    ]),
  );

describe('buildBlogDraft with privacy zones', () => {
  const events = [
    event(0, '我家', HOME.lat, HOME.lng),
    event(1, '博物馆', 30.5, 100.0),
    event(2, '茶馆', 30.6, 100.0),
  ];
  const notes = [
    note('n1', 'e0', { text: 'home note' }),
    note('n2', 'e1', { text: 'museum note' }),
    note('n3', 'e1', { text: 'made at home', lat: HOME.lat, lng: HOME.lng }),
  ];

  it('keeps the name of a zone place out of the title, summary and note labels', () => {
    const draft = buildBlogDraft(draftInput(events, notes, [zone]));
    expect(texts(draft.doc)).not.toContain('我家');
    const day = draft.doc.content[0]!;
    expect(day.attrs.title).toBe('第 1 天 · 博物馆 → 茶馆');
    const quotes = day.content.filter((b) => b.type === 'noteQuote');
    expect(quotes.map((q) => q.attrs.place)).toEqual([null, '博物馆', null]);
  });

  it('still has the card of the zone place (toPublicDoc drops it) and the other cards', () => {
    const draft = buildBlogDraft(draftInput(events, notes, [zone]));
    expect(extractStops(draft.doc).map((s) => s.name)).toEqual(['我家', '博物馆', '茶馆']);
    const pub = toPublicDoc(draft.doc, { visiblePhotoIds: [], zones: [zone], options });
    expect(extractStops(pub).map((s) => s.name)).toEqual(['博物馆', '茶馆']);
  });

  it('words origin and destination from public stops only', () => {
    const draft = buildBlogDraft(draftInput(events, notes, [zone]));
    expect(draft.tripSummary.originName).toBe('博物馆');
    expect(draft.tripSummary.destinationName).toBe('茶馆');
    const without = buildBlogDraft(draftInput(events, notes));
    expect(without.tripSummary.originName).toBe('我家');
  });

  it('falls back to the day label when every place of the day is in a zone', () => {
    const draft = buildBlogDraft(draftInput([events[0]!], [], [zone]));
    const day = draft.doc.content[0]!;
    expect(day.attrs.title).toBe('第 1 天');
    expect(texts(draft.doc)).not.toContain('我家');
  });

  it('is unchanged without zones', () => {
    const draft = buildBlogDraft(draftInput(events, notes));
    expect(draft.doc.content[0]!.attrs.title).toBe('第 1 天 · 我家 → 茶馆');
  });
});

describe('toPublicDoc: names of zone places in generated text', () => {
  // A draft made before the zone existed.
  const oldDraft = buildBlogDraft(
    draftInput(
      [event(0, '我家', HOME.lat, HOME.lng), event(1, '博物馆', 30.5, 100.0)],
      [note('n1', 'e0'), note('n2', 'e1')],
    ),
  );
  const pub = toPublicDoc(oldDraft.doc, { visiblePhotoIds: [], zones: [zone], options });

  it('rebuilds the generated day title from the public stops', () => {
    expect(pub.content[0]!.attrs.title).toBe('第 1 天 · 博物馆');
  });

  it('drops the generated summary paragraph that names the place, and the label of its note', () => {
    expect(oldDraft.doc.content[0]!.content[0]!.type).toBe('paragraph');
    expect(pub.content[0]!.content.some((b) => b.type === 'paragraph')).toBe(false);
    expect(texts(pub)).not.toContain('我家');
    const quotes = pub.content[0]!.content.filter((b) => b.type === 'noteQuote');
    expect(quotes.map((q) => q.attrs.place)).toEqual([null, '博物馆']);
  });

  it('works with an English title and no public stop left', () => {
    const doc = blogDoc([
      daySection(
        1,
        'Day 1: Home → Home Office',
        [
          paragraph('From Home to Home Office.', { genKey: genKeys.summary(1) }),
          poiCard(
            { provider: 'custom', providerId: 'c', name: 'Home', lat: HOME.lat, lng: HOME.lng },
            { genKey: 'd1:poi:custom/c' },
          ),
        ],
        { genKey: genKeys.day(1) },
      ),
    ]);
    const out = toPublicDoc(doc, { visiblePhotoIds: [], zones: [zone], options });
    expect(out.content[0]!.attrs.title).toBe('Day 1');
    expect(out.content[0]!.content).toEqual([]);
  });

  it('keeps titles and paragraphs the user wrote or edited', () => {
    const doc = blogDoc([
      daySection(
        1,
        'My Home day',
        [
          paragraph('We left Home early.', { genKey: genKeys.summary(1), edited: true }),
          paragraph('Back at Home.'),
          poiCard(
            { provider: 'custom', providerId: 'c', name: 'Home', lat: HOME.lat, lng: HOME.lng },
            { genKey: 'd1:poi:custom/c' },
          ),
        ],
        { genKey: genKeys.day(1), edited: true },
      ),
    ]);
    const out = toPublicDoc(doc, { visiblePhotoIds: [], zones: [zone], options });
    expect(out.content[0]!.attrs.title).toBe('My Home day');
    expect(out.content[0]!.content).toHaveLength(2);
  });

  it('always removes a note label that is a zone place name or was made in a zone', () => {
    const doc = blogDoc([
      daySection(1, 'x', [
        poiCard({
          provider: 'custom',
          providerId: 'c',
          name: 'Home',
          lat: HOME.lat,
          lng: HOME.lng,
        }),
        noteQuote({ text: 'a', place: ' home ' }, { genKey: null }),
        noteQuote({ text: 'b', place: 'Elsewhere', lat: HOME.lat, lng: HOME.lng }),
        noteQuote({ text: 'c', place: 'Elsewhere' }),
      ]),
    ]);
    const out = toPublicDoc(doc, { visiblePhotoIds: [], zones: [zone], options });
    expect(
      out.content[0]!.content.filter((b) => b.type === 'noteQuote').map((q) => q.attrs.place),
    ).toEqual([null, null, 'Elsewhere']);
  });

  it('does nothing when no card is inside a zone', () => {
    const out = toPublicDoc(oldDraft.doc, { visiblePhotoIds: [], zones: [], options });
    expect(out.content[0]!.attrs.title).toBe('第 1 天 · 我家 → 博物馆');
    expect(out.content[0]!.content.some((b) => b.type === 'paragraph')).toBe(true);
  });
});

describe('findZoneMentions', () => {
  const doc = blogDoc([
    daySection(
      1,
      '第 1 天 · 我家',
      [
        poiCard({
          provider: 'custom',
          providerId: 'c',
          name: '我家',
          lat: HOME.lat,
          lng: HOME.lng,
        }),
        paragraph('从我家出发。', { genKey: genKeys.summary(1) }),
        paragraph('Left 我家 at seven.'),
        photo('p1', 'In front of 我家'),
        noteQuote({ text: 'quiet at my 我家' }),
      ],
      { genKey: genKeys.day(1) },
    ),
    daySection(2, 'Day 2 at my 我家', []),
  ]);

  it('lists the user text that names a zone place, not the generated text', () => {
    expect(zonePlaceNames(doc, [zone])).toEqual(['我家']);
    const found = findZoneMentions(doc, [zone], 'Trip to 我家');
    expect(found.map((m) => `${m.where}:${m.day ?? '-'}`).sort()).toEqual([
      'caption:1',
      'dayTitle:2',
      'paragraph:1',
      'quote:1',
      'title:-',
    ]);
    expect(found.every((m) => m.names.join() === '我家')).toBe(true);
  });

  it('finds nothing without zones or when no card is in a zone', () => {
    expect(findZoneMentions(doc, [])).toEqual([]);
    expect(findZoneMentions(doc, [{ lat: 0, lng: 0, radiusM: 100 }])).toEqual([]);
  });
});

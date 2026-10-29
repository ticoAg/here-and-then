import { describe, expect, it } from 'vitest';
import {
  DEFAULT_P2P_OPTIONS,
  P2P_MAX_ITEMS,
  resolveP2pSelection,
  type P2pCandidate,
  type P2pScope,
} from '../src';

const photo = (id: string, patch: Partial<P2pCandidate> = {}): P2pCandidate => ({
  id,
  lat: 35.68,
  lng: 139.76,
  headingDeg: 90,
  takenAt: 1_000,
  available: true,
  ...patch,
});

const tokyo = { south: 35, west: 139, north: 36, east: 140 };
const area = (box = tokyo): P2pScope => ({ kind: 'area', box });
const ids = (r: ReturnType<typeof resolveP2pSelection>) => r.items.map((i) => i.id);

describe('scope: map area', () => {
  const library = [
    photo('in'),
    photo('out', { lat: 40, lng: 139.76 }),
    photo('nopos', { lat: null, lng: null }),
    photo('edge', { lat: 35, lng: 139 }),
  ];

  it('takes photos with a position inside the box, edges included', () => {
    const r = resolveP2pSelection(library, area(), DEFAULT_P2P_OPTIONS, []);
    expect(ids(r).sort()).toEqual(['edge', 'in']);
    expect(r.counts.inScope).toBe(2);
  });

  it('handles a box across the antimeridian', () => {
    const fiji = [
      photo('east', { lat: -17, lng: 179.9 }),
      photo('west', { lat: -17, lng: -179.9 }),
      photo('far', { lat: -17, lng: 0 }),
    ];
    const r = resolveP2pSelection(
      fiji,
      area({ south: -18, west: 179, north: -16, east: -179 }),
      DEFAULT_P2P_OPTIONS,
      [],
    );
    expect(ids(r).sort()).toEqual(['east', 'west']);
  });

  it('uses the effective (corrected) position the caller passes', () => {
    const corrected = photo('c', { lat: 35.5, lng: 139.5 }); // the app passes the correction as lat/lng
    expect(ids(resolveP2pSelection([corrected], area(), DEFAULT_P2P_OPTIONS, []))).toEqual(['c']);
  });
});

describe('scope: time range', () => {
  const library = [
    photo('a', { takenAt: 100 }),
    photo('b', { takenAt: 200 }),
    photo('c', { takenAt: 300 }),
    photo('none', { takenAt: null }),
    photo('nopos', { takenAt: 250, lat: null, lng: null }),
  ];

  it('takes photos taken in the range, both ends included, with or without position', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'time', from: 200, to: 300 },
      DEFAULT_P2P_OPTIONS,
      [],
    );
    expect(ids(r)).toEqual(['b', 'nopos', 'c']); // oldest first
  });

  it('is empty for a reversed range', () => {
    expect(
      resolveP2pSelection(library, { kind: 'time', from: 300, to: 200 }, DEFAULT_P2P_OPTIONS, [])
        .items,
    ).toEqual([]);
  });
});

describe('scope: manual', () => {
  it('takes the picked photos wherever they are, and counts ids that vanished', () => {
    const library = [
      photo('a', { lat: null, lng: null, takenAt: null }),
      photo('b', { lat: 0, lng: 0 }),
      photo('c'),
    ];
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['a', 'b', 'gone'] },
      DEFAULT_P2P_OPTIONS,
      [],
    );
    expect(ids(r).sort()).toEqual(['a', 'b']);
    expect(r.counts).toMatchObject({ inScope: 2, notFound: 1, selected: 2 });
  });
});

describe('options', () => {
  const library = [
    photo('h', { headingDeg: 10 }),
    photo('u', { headingDeg: null }),
    photo('u2', { headingDeg: Number.NaN }),
  ];

  it('leaves out photos without a heading when asked, and says how many', () => {
    const r = resolveP2pSelection(
      library,
      area(),
      { includeUnknownHeading: false, includeMetadata: true },
      [],
    );
    expect(ids(r)).toEqual(['h']);
    expect(r.counts).toMatchObject({
      inScope: 3,
      unknownHeadingExcluded: 2,
      selected: 1,
      unknownHeadingSelected: 0,
    });
  });

  it('keeps them by default and counts them', () => {
    const r = resolveP2pSelection(library, area(), DEFAULT_P2P_OPTIONS, []);
    expect(r.counts).toMatchObject({ selected: 3, unknownHeadingSelected: 2, withHeading: 1 });
  });

  it('applies the heading option to a manual pick too', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['h', 'u'] },
      { includeUnknownHeading: false, includeMetadata: true },
      [],
    );
    expect(ids(r)).toEqual(['h']);
  });

  it('skips photos whose original cannot be read', () => {
    const r = resolveP2pSelection(
      [photo('a'), photo('b', { available: false })],
      area(),
      DEFAULT_P2P_OPTIONS,
      [],
    );
    expect(ids(r)).toEqual(['a']);
    expect(r.counts).toMatchObject({ inScope: 2, unavailable: 1, selected: 1 });
  });
});

describe('metadata', () => {
  const home = { lat: 35.68, lng: 139.76, radiusM: 200 };
  const library = [
    photo('plain', { lat: 35.9, lng: 139.5, headingDeg: 45.5 }),
    photo('home', { lat: 35.6801, lng: 139.7601, headingDeg: 180 }),
    photo('nopos', { lat: null, lng: null, headingDeg: 12, takenAt: 5 }),
  ];

  it('writes position and heading into the file and the manifest when on', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['plain'] },
      DEFAULT_P2P_OPTIONS,
      [home],
    );
    expect(r.items).toEqual([
      { id: 'plain', location: { lat: 35.9, lng: 139.5 }, headingDeg: 45.5, metadata: 'write' },
    ]);
    expect(r.counts).toMatchObject({ withLocation: 1, withHeading: 1, zoneStripped: 0 });
  });

  it('strips a photo inside a privacy zone but still shares it', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['home', 'plain'] },
      DEFAULT_P2P_OPTIONS,
      [home],
    );
    const byId = Object.fromEntries(r.items.map((i) => [i.id, i]));
    expect(byId.home).toEqual({ id: 'home', location: null, headingDeg: null, metadata: 'strip' });
    expect(byId.plain!.location).not.toBeNull();
    expect(r.counts).toMatchObject({
      selected: 2,
      zoneStripped: 1,
      withLocation: 1,
      withHeading: 1,
    });
  });

  it('sends a photo without a position with its heading only', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['nopos'] },
      DEFAULT_P2P_OPTIONS,
      [home],
    );
    expect(r.items).toEqual([{ id: 'nopos', location: null, headingDeg: 12, metadata: 'write' }]);
    expect(r.counts).toMatchObject({ noLocation: 1, withLocation: 0, withHeading: 1 });
  });

  it('strips everything when off, and does not count zone strips', () => {
    const r = resolveP2pSelection(
      library,
      { kind: 'manual', ids: ['home', 'plain', 'nopos'] },
      { includeUnknownHeading: true, includeMetadata: false },
      [home],
    );
    expect(
      r.items.every((i) => i.metadata === 'strip' && i.location === null && i.headingDeg === null),
    ).toBe(true);
    expect(r.counts).toMatchObject({
      selected: 3,
      withLocation: 0,
      withHeading: 0,
      zoneStripped: 0,
    });
  });

  it('normalizes a heading to [0, 360)', () => {
    const r = resolveP2pSelection(
      [photo('a', { headingDeg: -90 }), photo('b', { headingDeg: 450 })],
      area(),
      DEFAULT_P2P_OPTIONS,
      [],
    );
    expect(r.items.map((i) => i.headingDeg).sort((a, b) => a! - b!)).toEqual([90, 270]);
  });
});

describe('order and limit', () => {
  it('lists the oldest first, undated last, ties by id', () => {
    const library = [
      photo('z', { takenAt: 5 }),
      photo('n2', { takenAt: null }),
      photo('a', { takenAt: 5 }),
      photo('old', { takenAt: 1 }),
      photo('n1', { takenAt: null }),
    ];
    expect(ids(resolveP2pSelection(library, area(), DEFAULT_P2P_OPTIONS, []))).toEqual([
      'old',
      'a',
      'z',
      'n1',
      'n2',
    ]);
  });

  it('flags a selection over the session limit', () => {
    const many = Array.from({ length: P2P_MAX_ITEMS + 1 }, (_, i) => photo(`p${i}`));
    expect(resolveP2pSelection(many, area(), DEFAULT_P2P_OPTIONS, []).exceedsLimit).toBe(true);
    expect(resolveP2pSelection(many.slice(1), area(), DEFAULT_P2P_OPTIONS, []).exceedsLimit).toBe(
      false,
    );
  });
});

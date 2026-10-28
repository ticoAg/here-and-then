import { describe, expect, it } from 'vitest';
import { boxAround, boxContains, formatYearMonth, photoMatchesQuery, summarizeInBox } from '../src';

const at = (iso: string) => Date.parse(iso);

describe('boxContains', () => {
  const box = { south: 10, west: 20, north: 30, east: 40 };
  it('includes the edges and excludes the outside', () => {
    expect(boxContains(box, 10, 20)).toBe(true);
    expect(boxContains(box, 30, 40)).toBe(true);
    expect(boxContains(box, 9.99, 30)).toBe(false);
    expect(boxContains(box, 20, 40.01)).toBe(false);
  });
  it('handles a box across the antimeridian', () => {
    const pacific = { south: -20, west: 170, north: -10, east: -170 };
    expect(boxContains(pacific, -15, 178)).toBe(true);
    expect(boxContains(pacific, -15, -172)).toBe(true);
    expect(boxContains(pacific, -15, 0)).toBe(false);
  });
});

describe('boxAround', () => {
  it('is null for no points and tight otherwise', () => {
    expect(boxAround([])).toBeNull();
    expect(
      boxAround([
        { lat: 1, lng: 5 },
        { lat: -2, lng: 9 },
      ]),
    ).toEqual({ south: -2, north: 1, west: 5, east: 9 });
  });
});

describe('summarizeInBox', () => {
  const photos = [
    { id: 'a', lat: 1, lng: 1, takenAt: at('2023-04-01T00:00:00Z') },
    { id: 'b', lat: 1, lng: 1, takenAt: at('2026-10-01T00:00:00Z') },
    { id: 'c', lat: 1, lng: 1, takenAt: null },
    { id: 'd', lat: 1, lng: 1, takenAt: at('2025-01-01T00:00:00Z') },
    { id: 'out', lat: 50, lng: 50, takenAt: at('2030-01-01T00:00:00Z') },
  ];
  const box = { south: 0, west: 0, north: 2, east: 2 };

  it('counts, spans and lists the newest, ignoring photos outside', () => {
    const s = summarizeInBox(photos, box, 2);
    expect(s.count).toBe(4);
    expect(s.earliest).toBe(at('2023-04-01T00:00:00Z'));
    expect(s.latest).toBe(at('2026-10-01T00:00:00Z'));
    expect(s.strip.map((p) => p.id)).toEqual(['b', 'd']);
  });

  it('puts photos without a time last and handles an empty view', () => {
    expect(summarizeInBox(photos, box, 10).strip.map((p) => p.id)).toEqual(['b', 'd', 'a', 'c']);
    const none = summarizeInBox(photos, { south: 60, west: 60, north: 61, east: 61 }, 5);
    expect(none).toEqual({ count: 0, earliest: null, latest: null, strip: [] });
  });

  it('keeps the newest when photos arrive in any order', () => {
    const shuffled = [photos[0]!, photos[3]!, photos[1]!, photos[2]!];
    expect(summarizeInBox(shuffled, box, 2).strip.map((p) => p.id)).toEqual(['b', 'd']);
  });
});

describe('photoMatchesQuery', () => {
  const p = {
    placeName: '西湖 · 断桥',
    takenAt: at('2023-04-15T10:00:00Z'),
    takenOffsetMin: 480,
  };
  const none = { placeName: null, takenAt: null, takenOffsetMin: null };

  it('matches everything for an empty query', () => {
    expect(photoMatchesQuery(none, '  ')).toBe(true);
  });
  it('matches parts of the place name, case-insensitively', () => {
    expect(photoMatchesQuery(p, '断桥')).toBe(true);
    expect(photoMatchesQuery({ ...p, placeName: 'West Lake' }, 'west')).toBe(true);
    expect(photoMatchesQuery(p, '雷峰塔')).toBe(false);
  });
  it('matches dates written in several styles', () => {
    const queries = [
      '2023',
      '2023.04',
      '2023-04',
      '2023/4',
      '2023年4月',
      '2023.04.15',
      '2023-4-15',
    ];
    for (const q of queries) expect(photoMatchesQuery(p, q), q).toBe(true);
    expect(photoMatchesQuery(p, '2023.05')).toBe(false);
    expect(photoMatchesQuery(p, '2024')).toBe(false);
  });
  it('uses the photo time zone: 23:00 UTC is already the next day at +08:00', () => {
    const late = { placeName: null, takenAt: at('2023-04-15T23:00:00Z'), takenOffsetMin: 480 };
    expect(photoMatchesQuery(late, '2023.04.16')).toBe(true);
    expect(photoMatchesQuery(late, '2023.04.15')).toBe(false);
  });
  it('does not match a photo without a time by date', () => {
    expect(photoMatchesQuery(none, '2023')).toBe(false);
  });
});

describe('formatYearMonth', () => {
  it('pads the month and applies the offset', () => {
    expect(formatYearMonth(at('2023-04-15T10:00:00Z'))).toBe('2023.04');
    expect(formatYearMonth(at('2023-12-31T20:00:00Z'), 480)).toBe('2024.01');
  });
});

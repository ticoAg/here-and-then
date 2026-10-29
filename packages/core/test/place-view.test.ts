import { describe, expect, it } from 'vitest';

import {
  acceptedLanguages,
  appendNewPhotos,
  formatPlaceDistance,
  headingCaption,
  headingFanLengths,
  latestStamp,
  pickPlaceName,
  placeHeadings,
  placePhotoDate,
} from '../src';

describe('pickPlaceName', () => {
  const names = { en: 'West Lake', 'zh-Hans': '西湖', ja: '西湖', de: 'Westsee' };
  it('prefers the UI language, then English, then the first tag, then the fallback', () => {
    expect(pickPlaceName(names, 'zh-Hans')).toBe('西湖');
    expect(pickPlaceName({ zh: '西湖', en: 'West Lake' }, 'zh-Hans')).toBe('西湖');
    expect(pickPlaceName({ en: 'West Lake', de: 'Westsee' }, 'ja')).toBe('West Lake');
    expect(pickPlaceName({ fr: 'Lac', de: 'Westsee' }, 'en')).toBe('Westsee');
    expect(pickPlaceName({}, 'en', 'Somewhere')).toBe('Somewhere');
    expect(pickPlaceName(null, 'en')).toBe('');
  });
  it('skips blank names', () => {
    expect(pickPlaceName({ ja: '  ', en: 'West Lake' }, 'ja')).toBe('West Lake');
  });
  it('follows the accepted languages in order, then en, zh-Hans, ja, then the first tag', () => {
    const names = { de: 'Westsee', ja: '西湖JA', 'zh-Hans': '西湖', fr: 'Lac' };
    expect(pickPlaceName(names, ['fr-FR', 'de'])).toBe('Lac');
    expect(pickPlaceName(names, ['it', 'de-AT', 'fr'])).toBe('Westsee');
    // No match: English, else zh-Hans, else ja, else the first tag in sorted order.
    expect(pickPlaceName({ ...names, en: 'West Lake' }, ['it'])).toBe('West Lake');
    expect(pickPlaceName(names, ['it'])).toBe('西湖');
    expect(pickPlaceName({ de: 'Westsee', ja: '西湖JA' }, ['it'])).toBe('西湖JA');
    expect(pickPlaceName({ fr: 'Lac', de: 'Westsee', und: 'X' }, [])).toBe('Westsee');
    expect(pickPlaceName({ und: 'X' }, ['en'])).toBe('X');
  });
  it('gives the same answer whatever the order of the keys', () => {
    const a = { zh: '甲', 'zh-Hant': '乙', fr: 'Lac', de: 'Westsee' };
    const b = { de: 'Westsee', 'zh-Hant': '乙', fr: 'Lac', zh: '甲' };
    for (const preferred of [['zh-Hans'], ['zh-TW'], ['it'], []]) {
      expect(pickPlaceName(a, preferred)).toBe(pickPlaceName(b, preferred));
    }
    // Same language, other script: the first tag in sorted order.
    expect(pickPlaceName(a, ['zh-Hans'])).toBe('甲');
    expect(pickPlaceName({ 'zh-Hant': '乙', 'zh-CN': '丙' }, ['zh'])).toBe('丙');
  });
  it('compares tags without case', () => {
    expect(pickPlaceName({ 'ZH-hans': '西湖', en: 'West Lake' }, 'zh-Hans')).toBe('西湖');
  });
});

describe('acceptedLanguages', () => {
  it('orders by quality, then position, and drops * and q=0', () => {
    expect(acceptedLanguages('fr;q=0.5, ja, en;q=0.8, *;q=0.1, de;q=0')).toEqual([
      'ja',
      'en',
      'fr',
    ]);
    expect(acceptedLanguages(undefined)).toEqual([]);
    expect(acceptedLanguages('')).toEqual([]);
  });
});

describe('headingFanLengths', () => {
  it('scales the busiest sector to 1 and keeps empty sectors at 0', () => {
    expect(headingFanLengths([0, 0, 2, 0, 0, 0, 4, 0])).toEqual([0, 0, 0.5, 0, 0, 0, 1, 0]);
  });
  it('is all zeros without headings and tolerates short or negative input', () => {
    expect(headingFanLengths([0, 0, 0, 0, 0, 0, 0, 0])).toEqual(Array(8).fill(0));
    expect(headingFanLengths([])).toEqual(Array(8).fill(0));
    expect(headingFanLengths([-3, 2])).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
  });
});

describe('headingCaption', () => {
  it('says most photos point one way only above half of those with a heading', () => {
    expect(headingCaption(placeHeadings([270, 265, 280, 90]))).toEqual({
      kind: 'most',
      sector: 'W',
    });
    expect(headingCaption(placeHeadings([270, 90]))).toEqual({ kind: 'spread', sector: 'E' });
    expect(headingCaption(placeHeadings([270, 90, 180, 0]))).toEqual({
      kind: 'spread',
      sector: 'N',
    });
  });
  it('has nothing to say without a heading', () => {
    expect(headingCaption(placeHeadings([null, undefined]))).toEqual({ kind: 'none' });
  });
});

describe('placePhotoDate', () => {
  const tokyo = {
    takenAt: Date.UTC(2026, 9, 27, 20, 30),
    takenOffsetMin: 540,
    takenDate: '2026-10-28',
  };
  it('drops the year in the current year and keeps it otherwise', () => {
    expect(placePhotoDate(tokyo, 2026)).toBe('10-28');
    expect(placePhotoDate(tokyo, 2027)).toBe('2026-10-28');
    expect(
      placePhotoDate({ takenAt: null, takenOffsetMin: null, takenDate: '2025-11-08' }, 2026),
    ).toBe('2025-11-08');
  });
  it('is null for a photo without a date', () => {
    expect(
      placePhotoDate({ takenAt: null, takenOffsetMin: null, takenDate: null }, 2026),
    ).toBeNull();
  });
});

describe('latestStamp', () => {
  const now = Date.UTC(2026, 9, 29, 12, 0);
  it('is how long ago for a recent photo with a minute time', () => {
    expect(
      latestStamp(
        { takenAt: now - 2 * 3_600_000, takenOffsetMin: 0, takenDate: '2026-10-29' },
        now,
      ),
    ).toEqual({ kind: 'ago', ago: { unit: 'hour', count: 2 } });
  });
  it('is the date for a date-only photo and for an old one', () => {
    expect(
      latestStamp({ takenAt: null, takenOffsetMin: null, takenDate: '2026-10-28' }, now),
    ).toEqual({ kind: 'date', date: '2026-10-28' });
    expect(
      latestStamp(
        { takenAt: now - 30 * 86_400_000, takenOffsetMin: 0, takenDate: '2026-09-29' },
        now,
      ),
    ).toEqual({ kind: 'date', date: '2026-09-29' });
  });
  it('is null without a photo or a date', () => {
    expect(latestStamp(undefined, now)).toBeNull();
    expect(latestStamp({ takenAt: null, takenOffsetMin: null, takenDate: null }, now)).toBeNull();
  });
});

describe('appendNewPhotos', () => {
  it('appends the photos it does not have, in order', () => {
    expect(appendNewPhotos([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }])).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
    ]);
  });
});

describe('formatPlaceDistance', () => {
  it('uses meters below a kilometer and one decimal of kilometers above', () => {
    expect(formatPlaceDistance(120.4)).toEqual({ unit: 'm', value: '120' });
    expect(formatPlaceDistance(999.6)).toEqual({ unit: 'km', value: '1' });
    expect(formatPlaceDistance(1240)).toEqual({ unit: 'km', value: '1.2' });
  });
});

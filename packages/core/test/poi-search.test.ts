import { describe, expect, it } from 'vitest';
import {
  buildSearchColumns,
  formatDistance,
  classifyPoiCandidates,
  ftsPrefixQuery,
  kanaRomajiRuns,
  likePatterns,
  looseRomaji,
  normalizeSearchText,
  pinyinOf,
  poiDisplayName,
  rankPoiMatches,
  scorePoiMatch,
  toHiragana,
  type PoiSearchDoc,
} from '../src';

const doc = (names: Record<string, string>): PoiSearchDoc => ({
  names,
  ...buildSearchColumns(names),
});

describe('normalizeSearchText', () => {
  it('folds width, case, diacritics and spaces', () => {
    expect(normalizeSearchText('  ＴＯＫＹＯ  Tower ')).toBe('tokyo tower');
    expect(normalizeSearchText('Shibakōen')).toBe('shibakoen');
    expect(normalizeSearchText('ﾄｳｷｮｳ')).toBe('トウキョウ');
  });

  it('keeps dakuten and Han intact', () => {
    expect(normalizeSearchText('がぎぐ 牛奶海')).toBe('がぎぐ 牛奶海');
  });
});

describe('kana and romaji', () => {
  it('folds katakana to hiragana', () => {
    expect(toHiragana('トウキョウタワー')).toBe('とうきょうたわー');
    expect(toHiragana('abc東京')).toBe('abc東京');
  });

  it('transliterates with Hepburn spelling', () => {
    expect(kanaRomajiRuns('とうきょう')).toEqual(['toukyou']);
    expect(kanaRomajiRuns('東京タワー')).toEqual(['tawaa']);
    expect(kanaRomajiRuns('しんじゅく')).toEqual(['shinjuku']);
    expect(kanaRomajiRuns('まっちゃ')).toEqual(['matcha']);
    expect(kanaRomajiRuns('ざっし')).toEqual(['zasshi']);
    expect(kanaRomajiRuns('ファミリー')).toEqual(['famirii']);
    expect(kanaRomajiRuns('きょうと おおさか')).toEqual(['kyouto', 'oosaka']);
    expect(kanaRomajiRuns('Tokyo 東京')).toEqual([]);
  });

  it('writes the loose spelling people type', () => {
    expect(looseRomaji('toukyou')).toBe('tokyo');
    expect(looseRomaji('oosaka')).toBe('osaka');
    expect(looseRomaji('tawaa')).toBe('tawa');
  });
});

describe('pinyinOf', () => {
  it('gives full pinyin and initials of Han characters only', () => {
    expect(pinyinOf('牛奶海')).toEqual({ full: 'niunaihai', initials: 'nnh' });
    expect(pinyinOf('洛绒牛场')).toEqual({ full: 'luorongniuchang', initials: 'lrnc' });
    expect(pinyinOf('Lake')).toEqual({ full: '', initials: '' });
  });

  it('uses v for ü and the contextual reading of polyphones', () => {
    expect(pinyinOf('绿').full).toBe('lv');
    expect(pinyinOf('重庆').full).toBe('chongqing');
  });
});

describe('buildSearchColumns', () => {
  it('fills every column for a multilingual place', () => {
    const c = buildSearchColumns({ 'zh-Hans': '牛奶海', en: 'Milk Lake', ja: 'ミルクレイク' });
    expect(c).toEqual({
      searchText: '牛奶海 milk lake ミルクレイク',
      searchPinyin: 'niunaihai',
      searchInitials: 'nnh',
      searchKana: 'みるくれいく',
      searchRomaji: 'mirukureiku',
    });
  });

  it('is empty for no names and ignores duplicates', () => {
    expect(buildSearchColumns({}).searchText).toBe('');
    expect(buildSearchColumns({ en: 'A', und: 'a' }).searchText).toBe('a');
  });

  it('does not give Japanese names pinyin', () => {
    const c = buildSearchColumns({ ja: '東京タワー' });
    expect(c.searchPinyin).toBe('');
    expect(c.searchKana).toBe('東京たわー');
    expect(c.searchRomaji).toBe('tawaa tawa');
  });
});

describe('query to SQL', () => {
  it('builds an FTS5 prefix expression and quotes it', () => {
    expect(ftsPrefixQuery('nnh')).toBe('"nnh"*');
    expect(ftsPrefixQuery('  Niu  NAI ')).toBe('"niu"* AND "nai"*');
    expect(ftsPrefixQuery('"x" OR y')).toBe('"x"* AND "or"* AND "y"*');
    expect(ftsPrefixQuery('トウキョウ')).toBe('("トウキョウ"* OR "とうきょう"*)');
    expect(ftsPrefixQuery('  ')).toBeNull();
    expect(ftsPrefixQuery('!!!')).toBeNull();
  });

  it('builds LIKE patterns with escaping', () => {
    expect(likePatterns('洛场')).toEqual({
      subsequence: '%洛%场%',
      initialsSubsequence: null,
      compactContains: '%洛场%',
      kanaContains: '%洛场%',
    });
    expect(likePatterns('l r')?.initialsSubsequence).toBe('%l%r%');
    expect(likePatterns('50%_')?.subsequence).toBe('%5%0%\\%%\\_%');
    expect(likePatterns('')).toBeNull();
  });
});

describe('scorePoiMatch', () => {
  const niunaihai = doc({ 'zh-Hans': '牛奶海', en: 'Milk Lake' });
  const luorong = doc({ 'zh-Hans': '洛绒牛场' });
  const tokyoTower = doc({ ja: '東京タワー', en: 'Tokyo Tower', 'zh-Hans': '东京塔' });
  const toukyou = doc({ ja: 'トウキョウエキ', en: 'Tokyo Station' });

  it('matches pinyin initials: nnh finds 牛奶海', () => {
    expect(scorePoiMatch('nnh', niunaihai)?.kind).toBe('initials');
    expect(scorePoiMatch('NNH', niunaihai)?.kind).toBe('initials');
    expect(scorePoiMatch('nnh', luorong)).toBeNull();
  });

  it('matches full pinyin, also with spaces and as a substring', () => {
    expect(scorePoiMatch('niunai', niunaihai)?.kind).toBe('pinyin');
    expect(scorePoiMatch('niu nai', niunaihai)?.kind).toBe('pinyin');
    expect(scorePoiMatch('nai', niunaihai)?.kind).toBe('phoneticContains');
  });

  it('matches an ordered subsequence: 洛场 finds 洛绒牛场', () => {
    expect(scorePoiMatch('洛场', luorong)?.kind).toBe('subsequence');
    expect(scorePoiMatch('场洛', luorong)).toBeNull();
    expect(scorePoiMatch('洛场', niunaihai)).toBeNull();
  });

  it('matches initials as a subsequence too (lrc is in lrnc)', () => {
    expect(scorePoiMatch('lrc', luorong)?.kind).toBe('subsequence');
  });

  it('ranks names: exact, prefix, contains', () => {
    expect(scorePoiMatch('牛奶海', niunaihai)?.kind).toBe('exact');
    expect(scorePoiMatch('牛奶', niunaihai)?.kind).toBe('prefix');
    expect(scorePoiMatch('海', niunaihai)?.kind).toBe('contains');
    expect(scorePoiMatch('lake', niunaihai)?.kind).toBe('contains');
    expect(scorePoiMatch('milk', niunaihai)?.kind).toBe('prefix');
  });

  it('matches kana, katakana input and romaji of a Japanese name', () => {
    expect(scorePoiMatch('とうきょう', toukyou)?.kind).toBe('kana');
    expect(scorePoiMatch('トウキョウ', toukyou)?.kind).toBe('prefix');
    expect(scorePoiMatch('toukyou', toukyou)?.kind).toBe('romaji');
    expect(scorePoiMatch('tokyo', toukyou)?.tier).toBeGreaterThanOrEqual(3);
    expect(scorePoiMatch('タワー', tokyoTower)?.kind).toBe('contains');
    expect(scorePoiMatch('tawa', tokyoTower)?.kind).toBe('romaji');
  });

  it('matches a mixed-language place by any of its names', () => {
    expect(scorePoiMatch('东京', tokyoTower)?.kind).toBe('prefix');
    expect(scorePoiMatch('dj', tokyoTower)?.kind).toBe('initials');
    expect(scorePoiMatch('tokyo t', tokyoTower)?.kind).toBe('prefix');
    expect(scorePoiMatch('東京', tokyoTower)?.kind).toBe('prefix');
  });

  it('finds nothing for empty or unrelated queries', () => {
    expect(scorePoiMatch('', niunaihai)).toBeNull();
    expect(scorePoiMatch('   ', niunaihai)).toBeNull();
    expect(scorePoiMatch('xyz', niunaihai)).toBeNull();
  });
});

describe('rankPoiMatches', () => {
  const items = [
    { id: 'far-exact', d: 9000, ...doc({ 'zh-Hans': '海' }) },
    { id: 'near-contains', d: 100, ...doc({ 'zh-Hans': '牛奶海' }) },
    { id: 'nearer-contains', d: 50, ...doc({ 'zh-Hans': '五色海' }) },
    { id: 'unknown-contains', d: null, ...doc({ 'zh-Hans': '珍珠海' }) },
    { id: 'prefix', d: 10, ...doc({ 'zh-Hans': '海螺沟冰川' }) },
    { id: 'none', d: 1, ...doc({ 'zh-Hans': '仙乃日' }) },
  ];

  it('orders by match quality first, then distance, unknown distance last', () => {
    const ranked = rankPoiMatches('海', items, (i) => ({ doc: i, distanceM: i.d }));
    expect(ranked.map((r) => r.item.id)).toEqual([
      'far-exact',
      'prefix',
      'nearer-contains',
      'near-contains',
      'unknown-contains',
    ]);
  });

  it('puts a nearer subsequence match after a farther prefix match', () => {
    const list = [
      { id: 'subseq', d: 5, ...doc({ 'zh-Hans': '洛绒牛场' }) },
      { id: 'prefix', d: 5000, ...doc({ 'zh-Hans': '洛场村' }) },
    ];
    const ranked = rankPoiMatches('洛场', list, (i) => ({ doc: i, distanceM: i.d }));
    expect(ranked.map((r) => r.item.id)).toEqual(['prefix', 'subseq']);
  });
});

describe('poiDisplayName', () => {
  it('prefers the UI language, then English', () => {
    const names = { en: 'Milk Lake', 'zh-Hans': '牛奶海' };
    expect(poiDisplayName(names, 'zh-Hans')).toBe('牛奶海');
    expect(poiDisplayName(names, 'ja')).toBe('Milk Lake');
    expect(poiDisplayName({ und: 'X' }, 'en')).toBe('X');
    expect(poiDisplayName({}, 'en')).toBe('');
  });
});

describe('classifyPoiCandidates', () => {
  const c = (...d: number[]) => d.map((distanceM, i) => ({ id: i, distanceM }));

  it('is auto for a lone close place', () => {
    expect(classifyPoiCandidates(c(35)).confidence).toBe('auto');
    expect(classifyPoiCandidates(c(35)).best?.id).toBe(0);
  });

  it('is auto when clearly nearer than the second', () => {
    expect(classifyPoiCandidates(c(20, 80)).confidence).toBe('auto');
    expect(classifyPoiCandidates(c(80, 20)).best?.distanceM).toBe(20);
  });

  it('only suggests when the second is not clearly farther', () => {
    expect(classifyPoiCandidates(c(20, 45)).confidence).toBe('suggest'); // gap 25 m
    expect(classifyPoiCandidates(c(40, 75)).confidence).toBe('suggest'); // more than half
  });

  it('only suggests beyond 60 m, and with a poor fix', () => {
    expect(classifyPoiCandidates(c(61)).confidence).toBe('suggest');
    expect(classifyPoiCandidates(c(20), 150).confidence).toBe('suggest');
    expect(classifyPoiCandidates(c(20), 100).confidence).toBe('auto');
  });

  it('is none when nothing is within reach', () => {
    expect(classifyPoiCandidates([]).confidence).toBe('none');
    const far = classifyPoiCandidates(c(301));
    expect(far.confidence).toBe('none');
    expect(far.best).toBeNull();
    expect(classifyPoiCandidates(c(301), 400).confidence).toBe('suggest');
  });
});

describe('formatDistance', () => {
  it('uses meters under a kilometer and kilometers above', () => {
    expect(formatDistance(0)).toBe('1 m');
    expect(formatDistance(34.6)).toBe('35 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(1000)).toBe('1.0 km');
    expect(formatDistance(3449)).toBe('3.4 km');
    expect(formatDistance(120_400)).toBe('120 km');
    expect(formatDistance(NaN)).toBe('');
  });
});

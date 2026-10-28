import { pinyin } from 'pinyin-pro';

// Text normalization and fuzzy matching for places (docs/tech-stack.md 3.2). Pure functions: the
// POI feature calls `buildSearchColumns` whenever it writes a `pois` row, and `scorePoiMatch` /
// `rankPoiMatches` over the candidates that SQLite (FTS5 prefix plus LIKE) returned. Notes and
// trips reuse `normalizeSearchText` for their own search columns.
//
// Why no wanakana: its last release is 2023-11, which fails docs/tech-stack.md section 8 rule 4
// (a release within 6 months). Kana folding and romaji for kana are a table here instead; kanji
// have no reading in wanakana either, so nothing is lost.

// ---------------------------------------------------------------------------------------------
// Normalization

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const KANA = /[\u3040-\u309f\u30a0-\u30ff]/;
const KANA_RUN = /[\u3040-\u309f\u30a0-\u30ff]+/g;

/**
 * The form in which names and queries are compared: Unicode NFKC (full-width letters, half-width
 * katakana and ligatures fold), lower case, Latin diacritics removed (`Shibakōen` becomes
 * `shibakoen`), runs of white space collapsed to one space.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Katakana to hiragana (input must be normalized; the prolonged sound mark stays). */
export function toHiragana(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    // ァ-ヶ map onto ぁ-ゖ; ヽヾ onto ゝゞ. ー (U+30FC) is not in these ranges.
    out +=
      (code >= 0x30a1 && code <= 0x30f6) || code === 0x30fd || code === 0x30fe
        ? String.fromCodePoint(code - 0x60)
        : ch;
  }
  return out;
}

export const hasHan = (text: string) => HAN.test(text);
export const hasKana = (text: string) => KANA.test(text);

// ---------------------------------------------------------------------------------------------
// Kana to romaji (modified Hepburn without macrons: long vowels are written out, `toukyou`)

// prettier-ignore
const MONO: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'wo', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゎ: 'wa', ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
};

/** Small-kana combinations (`きゃ`, `ふぁ`): the second character is a small kana. */
// prettier-ignore
const COMBO: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho', しぇ: 'she', じゃ: 'ja', じゅ: 'ju', じょ: 'jo', じぇ: 'je',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', ちぇ: 'che', ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo', ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du', てゅ: 'tyu', でゅ: 'dyu',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', ふゅ: 'fyu',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo', いぇ: 'ye',
  つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
};

const SMALL = 'ぁぃぅぇぉゃゅょゎ';

/**
 * Romaji of the kana in `text` (katakana or hiragana). Characters that are not kana (kanji,
 * Latin) end a run and are dropped; the result is one string per kana run, in order. The
 * prolonged sound mark repeats the previous vowel (`タワー` is `tawaa`); `っ` doubles the next
 * consonant (`ざっし` is `zasshi`, and `まっちゃ` is `matcha` as in Hepburn); `ん` is `n`.
 */
export function kanaRomajiRuns(text: string): string[] {
  const runs: string[] = [];
  for (const [run] of toHiragana(text.normalize('NFKC')).matchAll(KANA_RUN)) {
    runs.push(runToRomaji(run));
  }
  return runs.filter((r) => r !== '');
}

function runToRomaji(run: string): string {
  const chars = Array.from(run);
  let out = '';
  let doubled = false;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const next = chars[i + 1];
    let syllable: string | undefined;
    if (ch === 'っ') {
      doubled = true;
      continue;
    }
    if (ch === 'ー') {
      const vowel = /[aeiou]$/.exec(out);
      if (vowel) out += vowel[0];
      continue;
    }
    if (next !== undefined && SMALL.includes(next) && COMBO[ch + next]) {
      syllable = COMBO[ch + next];
      i++;
    } else {
      syllable = MONO[ch];
    }
    if (syllable === undefined) continue;
    if (doubled) {
      out += syllable.startsWith('ch') ? 't' : syllable[0]!;
      doubled = false;
    }
    out += syllable;
  }
  return out;
}

/** `toukyou` to `tokyo`: how people usually type it. Collapses doubled vowels and `ou`. */
export function looseRomaji(romaji: string): string {
  return romaji.replace(/ou/g, 'o').replace(/([aeiou])\1/g, '$1');
}

// ---------------------------------------------------------------------------------------------
// Pinyin

/** Full pinyin (`niunaihai`) and initials (`nnh`) of the Han characters of a name; `ü` is `v`. */
export function pinyinOf(name: string): { full: string; initials: string } {
  if (!hasHan(name)) return { full: '', initials: '' };
  const options = { toneType: 'none', type: 'array', nonZh: 'removed', v: true } as const;
  const syllables = pinyin(name, options);
  return {
    full: syllables.join(''),
    initials: pinyin(name, { ...options, pattern: 'first' }).join(''),
  };
}

// ---------------------------------------------------------------------------------------------
// Search columns of a `pois` row

export type PoiSearchColumns = {
  /** NFKC + lower case + diacritics folded, all names joined by a space. */
  searchText: string;
  /** Full pinyin of the names that have Han characters and no kana; one token per name. */
  searchPinyin: string;
  /** Pinyin initials, one token per name. */
  searchInitials: string;
  /** Names that contain kana, in hiragana (kanji unchanged), one entry per name. */
  searchKana: string;
  /** Romaji of the kana runs (strict and, when different, loose spelling), space separated. */
  searchRomaji: string;
};

const unique = (items: string[]) => [...new Set(items)].filter((s) => s !== '');

/** Computes the five search columns from a place's names. Call it whenever a row is written. */
export function buildSearchColumns(names: Record<string, string>): PoiSearchColumns {
  const normalized = unique(Object.values(names).map(normalizeSearchText));
  const pinyinFull: string[] = [];
  const pinyinInitials: string[] = [];
  const kana: string[] = [];
  const romaji: string[] = [];
  for (const name of normalized) {
    if (hasKana(name)) {
      kana.push(toHiragana(name));
      for (const run of kanaRomajiRuns(name)) {
        romaji.push(run, looseRomaji(run));
      }
    } else if (hasHan(name)) {
      const { full, initials } = pinyinOf(name);
      pinyinFull.push(full);
      pinyinInitials.push(initials);
    }
  }
  return {
    searchText: normalized.join(' '),
    searchPinyin: unique(pinyinFull).join(' '),
    searchInitials: unique(pinyinInitials).join(' '),
    searchKana: unique(kana).join(' '),
    searchRomaji: unique(romaji).join(' '),
  };
}

// ---------------------------------------------------------------------------------------------
// Query to SQL

// White space, ASCII punctuation and CJK punctuation (full-width forms are ASCII after NFKC).
const FTS_SPLIT = /[\s\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e\u3000-\u303f]+/;

/**
 * A SQLite FTS5 MATCH expression that finds rows where every word of the query is a prefix of a
 * token in some search column, or null for an empty query. Katakana words also match the
 * hiragana column. FTS5 does prefix matching only, so substring and subsequence candidates come
 * from `likePatterns`.
 */
export function ftsPrefixQuery(raw: string): string | null {
  const words = normalizeSearchText(raw)
    .split(FTS_SPLIT)
    .filter((w) => w !== '');
  if (words.length === 0) return null;
  const quote = (w: string) => `"${w.replace(/"/g, '""')}"*`;
  return words
    .map((w) => {
      const hira = toHiragana(w);
      return hira === w ? quote(w) : `(${quote(w)} OR ${quote(hira)})`;
    })
    .join(' AND ');
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `LIKE` patterns (use `ESCAPE '\'`) that over-select candidates for scoring in JS. */
export type PoiLikePatterns = {
  /** Characters of the query in order, each followed by `%`: `洛场` is `%洛%场%`. For `search_text`. */
  subsequence: string;
  /** For `search_initials`, only for a Latin query of 2+ letters (`lrc`). */
  initialsSubsequence: string | null;
  /** The query contained in a pinyin or romaji token, spaces removed. */
  compactContains: string;
  /** The query as hiragana contained in a kana token. */
  kanaContains: string;
};

export function likePatterns(raw: string): PoiLikePatterns | null {
  const q = normalizeSearchText(raw);
  const compact = q.replace(/ /g, '');
  if (compact === '') return null;
  const between = (s: string) => `%${Array.from(s).map(escapeLike).join('%')}%`;
  return {
    subsequence: between(compact),
    initialsSubsequence: /^[a-z]{2,}$/.test(compact) ? between(compact) : null,
    compactContains: `%${escapeLike(compact)}%`,
    kanaContains: `%${escapeLike(toHiragana(compact))}%`,
  };
}

// ---------------------------------------------------------------------------------------------
// Scoring

/** What a query matched. Higher `tier` is a better match. */
export type PoiMatchKind =
  | 'exact'
  | 'prefix'
  | 'contains'
  | 'initials'
  | 'pinyin'
  | 'kana'
  | 'romaji'
  | 'phoneticContains'
  | 'subsequence';

export type PoiMatch = { kind: PoiMatchKind; tier: number };

const TIER: Record<PoiMatchKind, number> = {
  exact: 6, // the query is a whole name
  prefix: 5, // a name starts with the query
  contains: 4, // a name contains the query
  initials: 3, // pinyin initials start with the query (nnh)
  pinyin: 3, // a pinyin, kana or romaji token starts with the query (niunai, とうきょう, tokyo)
  kana: 3,
  romaji: 3,
  phoneticContains: 2, // ... or contains it ("nai" in niunaihai), 2+ characters
  subsequence: 1, // the query's characters appear in order (洛场 in 洛绒牛场, lrc in lrnc)
};

/** The fields of a place that matching reads. A `pois` row has them all. */
export type PoiSearchDoc = { names: Record<string, string> } & PoiSearchColumns;

const tokens = (column: string) => (column === '' ? [] : column.split(' '));

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  const n = Array.from(needle);
  for (const ch of haystack) {
    if (i < n.length && ch === n[i]) i++;
  }
  return i === n.length;
}

/**
 * How well `query` matches a place, or null when it does not. The best of: whole name, name
 * prefix, name substring, phonetic prefix (pinyin initials, full pinyin, kana, romaji), phonetic
 * substring, and ordered subsequence of a name or of the initials. Spaces in the query are
 * ignored for phonetic matches; katakana input matches hiragana columns.
 */
export function scorePoiMatch(query: string, doc: PoiSearchDoc): PoiMatch | null {
  const q = normalizeSearchText(query);
  if (q === '') return null;
  const compact = q.replace(/ /g, '');
  const hira = toHiragana(compact);
  const names = unique(Object.values(doc.names).map(normalizeSearchText));
  if (names.length === 0) names.push(...tokens(doc.searchText));

  let best: PoiMatchKind | null = null;
  const consider = (kind: PoiMatchKind) => {
    if (best === null || TIER[kind] > TIER[best]) best = kind;
  };

  for (const name of names) {
    if (name === q) consider('exact');
    else if (name.startsWith(q)) consider('prefix');
    else if (name.includes(q)) consider('contains');
    else if (compact.length >= 2 && isSubsequence(compact, name.replace(/ /g, ''))) {
      consider('subsequence');
    }
  }
  if (best !== null && TIER[best] >= TIER.contains) return { kind: best, tier: TIER[best] };

  const phonetic: [PoiMatchKind, string[], string][] = [
    ['initials', tokens(doc.searchInitials), compact],
    ['pinyin', tokens(doc.searchPinyin), compact],
    ['kana', tokens(doc.searchKana), hira],
    ['romaji', tokens(doc.searchRomaji), compact],
  ];
  for (const [kind, list, needle] of phonetic) {
    if (list.some((tok) => tok.startsWith(needle))) consider(kind);
    else if (
      kind !== 'initials' &&
      needle.length >= 2 &&
      list.some((tok) => tok.includes(needle))
    ) {
      consider('phoneticContains');
    } else if (
      kind === 'initials' &&
      /^[a-z]{2,}$/.test(compact) &&
      tokens(doc.searchInitials).some((tok) => isSubsequence(compact, tok))
    ) {
      consider('subsequence');
    }
  }
  return best === null ? null : { kind: best, tier: TIER[best] };
}

export type RankedPoi<T> = { item: T; match: PoiMatch; distanceM: number | null };

/**
 * Keeps the items that match `query` and orders them by match quality (tier), then by distance
 * (nearest first, unknown distances last), then by the order they came in.
 */
export function rankPoiMatches<T>(
  query: string,
  items: readonly T[],
  read: (item: T) => { doc: PoiSearchDoc; distanceM: number | null },
): RankedPoi<T>[] {
  const ranked: (RankedPoi<T> & { index: number })[] = [];
  items.forEach((item, index) => {
    const { doc, distanceM } = read(item);
    const match = scorePoiMatch(query, doc);
    if (match) ranked.push({ item, match, distanceM, index });
  });
  ranked.sort(
    (a, b) =>
      b.match.tier - a.match.tier ||
      (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) ||
      a.index - b.index,
  );
  return ranked.map(({ item, match, distanceM }) => ({ item, match, distanceM }));
}

/** The display name of a place: the UI language, else English, else Chinese or Japanese, else any. */
export function poiDisplayName(names: Record<string, string>, language: string): string {
  const order = [language, 'en', 'zh-Hans', 'ja', 'und'];
  for (const key of order) {
    const v = names[key];
    if (v) return v;
  }
  return Object.values(names).find((v) => v) ?? '';
}

/** A distance for a list row: `35 m`, `3.4 km`, `120 km`. */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.max(1, Math.round(meters))} m`;
  const km = meters / 1000;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km`;
}

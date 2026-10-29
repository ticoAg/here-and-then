import {
  BLOG_ID_PATTERN,
  BLOCK_TYPES,
  BLOG_LIMITS,
  NOTE_QUOTE_KINDS,
  STOP_PROVIDERS,
  type BlogBlock,
  type BlogDoc,
  type BlockMeta,
  type DaySectionNode,
  type InlineNode,
  type TextMark,
} from './doc';

// `validateDoc` is the only way untrusted JSON (a pushed blog, a pasted document, a stored row of
// an older version) becomes a `BlogDoc`. It is strict: unknown node types, marks and attributes
// are errors, not ignored, so nothing the renderer does not know about is ever stored. Missing
// optional attributes get their defaults, so the result is normalized (`attrs` always present,
// `genKey` null and `edited` false by default, `content` of a day section always an array).

export type ValidationResult = { ok: true; doc: BlogDoc } | { ok: false; error: string };

class Invalid extends Error {}

const fail = (path: string, message: string): never => {
  throw new Invalid(`${path}: ${message}`);
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type Counters = { blocks: number; text: number; photoIds: Set<string> };

function object(v: unknown, path: string): Json {
  return isObject(v) ? v : fail(path, 'expected an object');
}

/** Rejects keys that are not allowed. */
function onlyKeys(o: Json, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(o)) {
    if (!allowed.includes(key)) fail(`${path}.${key}`, 'unknown attribute');
  }
}

function string(v: unknown, path: string, max: number, min = 0): string {
  if (typeof v !== 'string') return fail(path, 'expected a string');
  if (v.length > max) return fail(path, `longer than ${max}`);
  if (v.length < min) return fail(path, 'too short');
  return v;
}

function finite(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(path, 'expected a number');
  if (v < min || v > max) return fail(path, 'out of range');
  return v;
}

function integer(v: unknown, path: string, min: number, max: number): number {
  const n = finite(v, path, min, max);
  return Number.isInteger(n) ? n : fail(path, 'expected an integer');
}

function boolean(v: unknown, path: string): boolean {
  return typeof v === 'boolean' ? v : fail(path, 'expected a boolean');
}

function id(v: unknown, path: string): string {
  return typeof v === 'string' && BLOG_ID_PATTERN.test(v) ? v : fail(path, 'invalid id');
}

const orNull = <T>(v: unknown, read: (x: unknown) => T): T | null => (v == null ? null : read(v));
const orDefault = <T>(v: unknown, fallback: T, read: (x: unknown) => T): T =>
  v === undefined ? fallback : read(v);

function oneOf<T extends string>(v: unknown, list: readonly T[], path: string): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
    ? (v as T)
    : fail(path, `expected one of ${list.join(', ')}`);
}

const HTTP_URL = /^https?:\/\/[^\s<>"'`\\]+$/i;

// ---- inline content ------------------------------------------------------------------------------

function readMarks(v: unknown, path: string): TextMark[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return fail(path, 'expected an array');
  if (v.length > 3) return fail(path, 'too many marks');
  const seen = new Set<string>();
  const marks: TextMark[] = v.map((m, i) => {
    const at = `${path}[${i}]`;
    const mark = object(m, at);
    const type = oneOf(mark.type, ['bold', 'italic', 'link'] as const, `${at}.type`);
    if (seen.has(type)) fail(at, 'duplicate mark');
    seen.add(type);
    if (type === 'link') {
      onlyKeys(mark, ['type', 'attrs'], at);
      const attrs = object(mark.attrs, `${at}.attrs`);
      onlyKeys(attrs, ['href'], `${at}.attrs`);
      const href = string(attrs.href, `${at}.attrs.href`, BLOG_LIMITS.maxHref, 1);
      if (!HTTP_URL.test(href)) fail(`${at}.attrs.href`, 'only http and https links are allowed');
      return { type, attrs: { href } };
    }
    onlyKeys(mark, ['type'], at);
    return { type };
  });
  return marks.length > 0 ? marks : undefined;
}

function readInline(v: unknown, path: string, counters: Counters): InlineNode[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return fail(path, 'expected an array');
  if (v.length > BLOG_LIMITS.maxInlinePerBlock) return fail(path, 'too many inline nodes');
  let length = 0;
  const nodes = v.map((n, i): InlineNode => {
    const at = `${path}[${i}]`;
    const node = object(n, at);
    const type = oneOf(node.type, ['text', 'hardBreak'] as const, `${at}.type`);
    if (type === 'hardBreak') {
      onlyKeys(node, ['type'], at);
      length += 1;
      return { type };
    }
    onlyKeys(node, ['type', 'text', 'marks'], at);
    const text = string(node.text, `${at}.text`, BLOG_LIMITS.maxTextLength, 1);
    length += text.length;
    const marks = readMarks(node.marks, `${at}.marks`);
    return marks ? { type, text, marks } : { type, text };
  });
  if (length > BLOG_LIMITS.maxTextLength) fail(path, 'text too long');
  counters.text += length;
  return nodes.length > 0 ? nodes : undefined;
}

// ---- blocks --------------------------------------------------------------------------------------

function readMeta(attrs: Json, path: string): BlockMeta {
  return {
    genKey: orDefault(attrs.genKey, null, (x) =>
      x === null ? null : string(x, `${path}.genKey`, BLOG_LIMITS.maxGenKey, 1),
    ),
    edited: orDefault(attrs.edited, false, (x) => boolean(x, `${path}.edited`)),
  };
}

const META_KEYS = ['genKey', 'edited'] as const;

function readAttrs(v: unknown, path: string, extra: readonly string[]): Json {
  const attrs = v === undefined ? {} : object(v, path);
  onlyKeys(attrs, [...META_KEYS, ...extra], path);
  return attrs;
}

function readBlock(v: unknown, path: string, counters: Counters): BlogBlock {
  const node = object(v, path);
  const type = oneOf(node.type, BLOCK_TYPES, `${path}.type`);
  const at = `${path}.attrs`;
  const text = (s: string) => {
    counters.text += s.length;
    return s;
  };
  switch (type) {
    case 'paragraph': {
      onlyKeys(node, ['type', 'attrs', 'content'], path);
      const meta = readMeta(readAttrs(node.attrs, at, []), at);
      const content = readInline(node.content, `${path}.content`, counters);
      return content ? { type, attrs: meta, content } : { type, attrs: meta };
    }
    case 'heading': {
      onlyKeys(node, ['type', 'attrs', 'content'], path);
      const attrs = readAttrs(node.attrs, at, ['level']);
      const level = orDefault(attrs.level, 3, (x) => integer(x, `${at}.level`, 3, 4)) as 3 | 4;
      const content = readInline(node.content, `${path}.content`, counters);
      const out = { type, attrs: { ...readMeta(attrs, at), level } } as const;
      return content ? { ...out, content } : out;
    }
    case 'photo': {
      onlyKeys(node, ['type', 'attrs'], path);
      const attrs = readAttrs(node.attrs, at, ['photoId', 'caption']);
      const photoId = id(attrs.photoId, `${at}.photoId`);
      counters.photoIds.add(photoId);
      return {
        type,
        attrs: {
          ...readMeta(attrs, at),
          photoId,
          caption: text(
            orDefault(attrs.caption, '', (x) => string(x, `${at}.caption`, BLOG_LIMITS.maxCaption)),
          ),
        },
      };
    }
    case 'photoGrid': {
      onlyKeys(node, ['type', 'attrs'], path);
      const attrs = readAttrs(node.attrs, at, ['photoIds']);
      if (!Array.isArray(attrs.photoIds)) return fail(`${at}.photoIds`, 'expected an array');
      if (attrs.photoIds.length < 1 || attrs.photoIds.length > BLOG_LIMITS.maxGridPhotos) {
        return fail(`${at}.photoIds`, `expected 1 to ${BLOG_LIMITS.maxGridPhotos} photos`);
      }
      const photoIds = attrs.photoIds.map((p, i) => id(p, `${at}.photoIds[${i}]`));
      for (const photoId of photoIds) counters.photoIds.add(photoId);
      return { type, attrs: { ...readMeta(attrs, at), photoIds } };
    }
    case 'poiCard': {
      onlyKeys(node, ['type', 'attrs'], path);
      const attrs = readAttrs(node.attrs, at, [
        'provider',
        'providerId',
        'name',
        'lat',
        'lng',
        'kind',
        'onSite',
      ]);
      const provider = oneOf(attrs.provider, STOP_PROVIDERS, `${at}.provider`);
      const providerId = string(
        attrs.providerId ?? '',
        `${at}.providerId`,
        BLOG_LIMITS.maxProviderId,
      );
      if (provider !== 'point' && providerId === '') fail(`${at}.providerId`, 'required');
      return {
        type,
        attrs: {
          ...readMeta(attrs, at),
          provider,
          providerId,
          name: text(string(attrs.name, `${at}.name`, BLOG_LIMITS.maxName)),
          lat: finite(attrs.lat, `${at}.lat`, -90, 90),
          lng: finite(attrs.lng, `${at}.lng`, -180, 180),
          kind: orNull(attrs.kind, (x) => string(x, `${at}.kind`, BLOG_LIMITS.maxKind)),
          onSite: orDefault(attrs.onSite, false, (x) => boolean(x, `${at}.onSite`)),
        },
      };
    }
    case 'routeMap': {
      onlyKeys(node, ['type', 'attrs'], path);
      const attrs = readAttrs(node.attrs, at, ['day']);
      return {
        type,
        attrs: {
          ...readMeta(attrs, at),
          day: orNull(attrs.day, (x) => integer(x, `${at}.day`, 1, BLOG_LIMITS.maxDays)),
        },
      };
    }
    case 'noteQuote': {
      onlyKeys(node, ['type', 'attrs'], path);
      const attrs = readAttrs(node.attrs, at, [
        'noteId',
        'text',
        'kind',
        'time',
        'offsetMin',
        'place',
        'lat',
        'lng',
      ]);
      const lat = orNull(attrs.lat, (x) => finite(x, `${at}.lat`, -90, 90));
      const lng = orNull(attrs.lng, (x) => finite(x, `${at}.lng`, -180, 180));
      if ((lat === null) !== (lng === null)) fail(`${at}.lat`, 'lat and lng go together');
      return {
        type,
        attrs: {
          ...readMeta(attrs, at),
          noteId: orNull(attrs.noteId, (x) => id(x, `${at}.noteId`)),
          text: text(string(attrs.text, `${at}.text`, BLOG_LIMITS.maxQuoteText)),
          kind: oneOf(attrs.kind, NOTE_QUOTE_KINDS, `${at}.kind`),
          time: orNull(attrs.time, (x) => integer(x, `${at}.time`, -8.64e15, 8.64e15)),
          offsetMin: orNull(attrs.offsetMin, (x) => integer(x, `${at}.offsetMin`, -1440, 1440)),
          place: orNull(attrs.place, (x) => text(string(x, `${at}.place`, BLOG_LIMITS.maxName))),
          lat,
          lng,
        },
      };
    }
  }
}

// ---- the document --------------------------------------------------------------------------------

function readDay(v: unknown, path: string, counters: Counters): DaySectionNode {
  const node = object(v, path);
  if (node.type !== 'daySection') fail(`${path}.type`, 'expected daySection');
  onlyKeys(node, ['type', 'attrs', 'content'], path);
  const at = `${path}.attrs`;
  const attrs = readAttrs(node.attrs, at, ['day', 'title', 'collapsed']);
  const raw = node.content ?? [];
  if (!Array.isArray(raw)) return fail(`${path}.content`, 'expected an array');
  if (raw.length > BLOG_LIMITS.maxBlocksPerDay) return fail(`${path}.content`, 'too many blocks');
  counters.blocks += raw.length;
  if (counters.blocks > BLOG_LIMITS.maxBlocksTotal)
    return fail(`${path}.content`, 'too many blocks');
  const title = string(attrs.title ?? '', `${at}.title`, BLOG_LIMITS.maxDayTitle);
  counters.text += title.length;
  return {
    type: 'daySection',
    attrs: {
      ...readMeta(attrs, at),
      day: integer(attrs.day, `${at}.day`, 1, BLOG_LIMITS.maxDays),
      title,
      collapsed: orDefault(attrs.collapsed, false, (x) => boolean(x, `${at}.collapsed`)),
    },
    content: raw.map((b, i) => readBlock(b, `${path}.content[${i}]`, counters)),
  };
}

/** UTF-8 length of a string, without needing `TextEncoder`. */
function utf8Length(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Checks and normalizes a blog document: `{ ok: true, doc }` with defaults filled in, or
 * `{ ok: false, error }` naming the first problem with its path (`content[1].content[3].attrs.photoId:
 * invalid id`). The limits are `BLOG_LIMITS`. Never throws.
 */
export function validateDoc(json: unknown): ValidationResult {
  try {
    const serialized = JSON.stringify(json);
    if (serialized === undefined) fail('doc', 'not JSON');
    if (utf8Length(serialized) > BLOG_LIMITS.maxBytes) fail('doc', 'too large');
    const root = object(json, 'doc');
    if (root.type !== 'doc') fail('doc.type', 'expected doc');
    onlyKeys(root, ['type', 'content'], 'doc');
    if (!Array.isArray(root.content)) fail('doc.content', 'expected an array');
    const days = root.content as unknown[];
    if (days.length < 1) fail('doc.content', 'a document needs at least one day');
    if (days.length > BLOG_LIMITS.maxDays) fail('doc.content', 'too many days');
    const counters: Counters = { blocks: 0, text: 0, photoIds: new Set() };
    const content = days.map((d, i) => readDay(d, `content[${i}]`, counters));
    if (counters.text > BLOG_LIMITS.maxTotalText) fail('doc', 'too much text');
    if (counters.photoIds.size > BLOG_LIMITS.maxCitedPhotos) fail('doc', 'too many photos');
    return { ok: true, doc: { type: 'doc', content } };
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, error: error.message };
    return { ok: false, error: 'doc: not a valid document' };
  }
}

/** Which limit of `BLOG_LIMITS` a `validateDoc` error is about, for a message the user can act on. */
export type DocLimit = 'size' | 'blocks' | 'text' | 'photos' | 'days' | 'other';

export function docLimitOf(error: string): DocLimit {
  if (/too large/.test(error)) return 'size';
  if (/too many blocks/.test(error)) return 'blocks';
  if (/too much text|text too long|longer than|too many inline/.test(error)) return 'text';
  if (/too many photos/.test(error)) return 'photos';
  if (/too many days/.test(error)) return 'days';
  return 'other';
}

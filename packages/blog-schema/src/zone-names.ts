import { isInAnyPrivacyZone, type PrivacyZone } from '@hereandthen/core';
import type { BlogBlock, BlogDoc, DaySectionNode, InlineNode } from './doc';

// Names of places inside a privacy zone. A `poiCard` inside a zone is left off the public blog
// (public.ts), but the generator also wrote its name into the day title, the day's summary
// paragraph and the place label of notes, and the user may have typed it into their own text.
// These helpers find those names: `toPublicDoc` scrubs the generated text, the publish page warns
// about the user's own text (which is never rewritten).

/** A generated block that the user has not touched: the generator owns its text. */
export const isUntouchedGenerated = (meta: { genKey: string | null; edited: boolean }): boolean =>
  meta.genKey !== null && !meta.edited;

const cleanName = (name: string): string => name.trim();

const cardInZone = (
  block: { attrs: { lat: number; lng: number } },
  zones: readonly PrivacyZone[],
): boolean => isInAnyPrivacyZone({ lat: block.attrs.lat, lng: block.attrs.lng }, zones);

/**
 * The distinct names of the document's `poiCard`s that lie inside one of the zones (exact
 * position, the same test as `toPublicDoc`), in reading order. Empty names are left out.
 */
export function zonePlaceNames(doc: BlogDoc, zones: readonly PrivacyZone[]): string[] {
  if (zones.length === 0) return [];
  const names = new Set<string>();
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type !== 'poiCard') continue;
      const name = cleanName(block.attrs.name);
      if (name !== '' && cardInZone(block, zones)) names.add(name);
    }
  }
  return [...names];
}

/** The names (of `names`) that `text` contains, ignoring case. */
export function namesIn(text: string, names: readonly string[]): string[] {
  if (names.length === 0 || text === '') return [];
  const lower = text.toLowerCase();
  return names.filter((n) => lower.includes(n.toLowerCase()));
}

const inlineText = (content: readonly InlineNode[] | undefined): string =>
  (content ?? []).map((n) => (n.type === 'text' ? n.text : ' ')).join('');

/** The text of a paragraph or heading; empty for other blocks. */
export function blockText(block: BlogBlock): string {
  return block.type === 'paragraph' || block.type === 'heading' ? inlineText(block.content) : '';
}

// ---- scrubbing generated text ------------------------------------------------------------------

const TITLE_SEPARATOR_END = /[\s·:：\-–—,，、|/]+$/;
const ARROW = ' → ';

/**
 * A generated day title that names a place inside a zone, without that name. The generator wrote
 * `<day label><separator><from>[ → <to>]`; this keeps the label and separator (the text before
 * the first place name that is on the day) and lists the day's public stops instead. With no
 * public stop left only the label remains (empty when the title began with a name).
 */
export function scrubGeneratedTitle(
  title: string,
  dropped: readonly string[],
  dayCardNames: readonly string[],
  publicStops: readonly string[],
): string {
  if (namesIn(title, dropped).length === 0) return title;
  const lower = title.toLowerCase();
  let cut = title.length;
  for (const name of [...dropped, ...dayCardNames]) {
    const at = lower.indexOf(name.toLowerCase());
    if (at >= 0 && at < cut) cut = at;
  }
  const prefix = title.slice(0, cut);
  const label = prefix.replace(TITLE_SEPARATOR_END, '');
  if (namesIn(label, dropped).length > 0) return '';
  if (publicStops.length === 0) return label;
  const separator = label === '' ? '' : prefix.slice(label.length) || ' · ';
  const from = publicStops[0] as string;
  const to = publicStops.length > 1 ? (publicStops[publicStops.length - 1] as string) : null;
  return `${label}${separator}${from}${to !== null ? `${ARROW}${to}` : ''}`;
}

/** The public stops of a day for a rebuilt title: card names in order, repeats in a row once. */
export function publicStopNames(day: DaySectionNode, zones: readonly PrivacyZone[]): string[] {
  const out: string[] = [];
  for (const block of day.content) {
    if (block.type !== 'poiCard' || cardInZone(block, zones)) continue;
    const name = cleanName(block.attrs.name);
    if (name !== '' && out[out.length - 1] !== name) out.push(name);
  }
  return out;
}

// ---- warning about the user's own text ---------------------------------------------------------

export type ZoneMentionWhere = 'title' | 'dayTitle' | 'paragraph' | 'heading' | 'caption' | 'quote';

/** Where the user's own text names a place inside a privacy zone. */
export type ZoneMention = {
  where: ZoneMentionWhere;
  /** The day, null for the blog title. */
  day: number | null;
  /** The zone places named there (as the cards spell them). */
  names: string[];
};

/**
 * The user's own text that still names a place inside a privacy zone: a title or day title they
 * wrote, paragraphs and headings that are theirs or edited, photo captions, and the text of
 * quoted notes. Generated text nobody touched is not listed (`toPublicDoc` scrubs it). We never
 * rewrite what the user wrote, so the publish page only warns. One entry per day and kind.
 */
export function findZoneMentions(
  doc: BlogDoc,
  zones: readonly PrivacyZone[],
  blogTitle = '',
): ZoneMention[] {
  const names = zonePlaceNames(doc, zones);
  if (names.length === 0) return [];
  const found = new Map<string, ZoneMention>();
  const add = (where: ZoneMentionWhere, day: number | null, text: string) => {
    const hit = namesIn(text, names);
    if (hit.length === 0) return;
    const key = `${day ?? ''}:${where}`;
    const entry = found.get(key) ?? { where, day, names: [] };
    for (const n of hit) if (!entry.names.includes(n)) entry.names.push(n);
    found.set(key, entry);
  };
  add('title', null, blogTitle);
  for (const day of doc.content) {
    const d = day.attrs.day;
    if (!isUntouchedGenerated(day.attrs)) add('dayTitle', d, day.attrs.title);
    for (const block of day.content) {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
          if (!isUntouchedGenerated(block.attrs)) add(block.type, d, blockText(block));
          break;
        case 'photo':
          add('caption', d, block.attrs.caption);
          break;
        case 'noteQuote':
          add('quote', d, block.attrs.text);
          break;
        default:
          break;
      }
    }
  }
  return [...found.values()];
}

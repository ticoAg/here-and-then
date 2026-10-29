import { SYNC_BLOG_DOC_MAX_BYTES, SYNC_BLOG_MAX_DAYS } from '@hereandthen/core';

// The blog document model (docs/tech-stack.md 7.4): TipTap / ProseMirror JSON.
//
//   doc
//   └─ daySection+          attrs: day, title, collapsed (+ block meta)
//      └─ block*            paragraph | heading | photo | photoGrid | poiCard | routeMap | noteQuote
//
// Every block (and the day section) carries two bookkeeping attributes of the generator:
// - `genKey`: a stable key made when the draft was generated from the trip (`d2:poi:osm/node/123`,
//   see gen-keys.ts); null for a block the user made. Regeneration matches blocks by it.
// - `edited`: true once the user changed the block. Regeneration never touches an edited block.
// This file has the types only; validate.ts checks untrusted JSON against them.

export type BlockMeta = {
  genKey: string | null;
  edited: boolean;
};

export type TextMark =
  | { type: 'bold' }
  | { type: 'italic' }
  /** `href` is an `http:` or `https:` URL. */
  | { type: 'link'; attrs: { href: string } };

export type TextNode = { type: 'text'; text: string; marks?: TextMark[] };
export type HardBreakNode = { type: 'hardBreak' };
export type InlineNode = TextNode | HardBreakNode;

export type ParagraphNode = { type: 'paragraph'; attrs: BlockMeta; content?: InlineNode[] };

/** Level 3 and 4: level 2 is the day title, level 1 the blog title (a field of the row). */
export type HeadingNode = {
  type: 'heading';
  attrs: BlockMeta & { level: 3 | 4 };
  content?: InlineNode[];
};

/** One photo (`photo_records.id`, which is also the public photo id) with an optional caption. */
export type PhotoNode = {
  type: 'photo';
  attrs: BlockMeta & { photoId: string; caption: string };
};

/** 1 to `BLOG_LIMITS.maxGridPhotos` photos shown together. */
export type PhotoGridNode = {
  type: 'photoGrid';
  attrs: BlockMeta & { photoIds: string[] };
};

/**
 * `osm`: a place with a place page; `custom`: the author's own place (no place page, location
 * approximated when published); `point`: an event centre that has no POI (location follows the
 * blog's location precision when published; `providerId` is empty).
 */
export const STOP_PROVIDERS = ['osm', 'custom', 'point'] as const;
export type StopProvider = (typeof STOP_PROVIDERS)[number];

/** A place of the trip. The ordered poiCards of the document are the route (see stops.ts). */
export type PoiCardNode = {
  type: 'poiCard';
  attrs: BlockMeta & {
    provider: StopProvider;
    providerId: string;
    name: string;
    lat: number;
    lng: number;
    /** OSM type such as `tourism`, or any short label; null when unknown. */
    kind: string | null;
    /** The author was there (实地). */
    onSite: boolean;
  };
};

/** The route of one day (`day`) or of the whole trip (null), drawn from the document's own poiCards. */
export type RouteMapNode = {
  type: 'routeMap';
  attrs: BlockMeta & { day: number | null };
};

export const NOTE_QUOTE_KINDS = ['voice', 'text'] as const;
export type NoteQuoteKind = (typeof NOTE_QUOTE_KINDS)[number];

/**
 * A quote of a quick note (voice notes: the transcript). The note id, the position and the exact
 * time are private metadata: they are only there for the author's editor and `toPublicDoc`
 * removes them.
 */
export type NoteQuoteNode = {
  type: 'noteQuote';
  attrs: BlockMeta & {
    noteId: string | null;
    text: string;
    kind: NoteQuoteKind;
    /** UTC ms the note was made. */
    time: number | null;
    /** UTC offset in minutes east where it was made, to show the local time. */
    offsetMin: number | null;
    /** Name of the place, as the author sees it. */
    place: string | null;
    /** Where the note was made; used to check the privacy zones, never published. */
    lat: number | null;
    lng: number | null;
  };
};

export type BlogBlock =
  | ParagraphNode
  | HeadingNode
  | PhotoNode
  | PhotoGridNode
  | PoiCardNode
  | RouteMapNode
  | NoteQuoteNode;

export type DaySectionNode = {
  type: 'daySection';
  attrs: BlockMeta & {
    /** 1-based day of the trip. */
    day: number;
    title: string;
    /** Editor state: the day is folded. */
    collapsed: boolean;
  };
  content: BlogBlock[];
};

export type BlogDoc = { type: 'doc'; content: DaySectionNode[] };

export const BLOCK_TYPES = [
  'paragraph',
  'heading',
  'photo',
  'photoGrid',
  'poiCard',
  'routeMap',
  'noteQuote',
] as const;

/** Size limits `validateDoc` enforces. The Worker and the editor use the same numbers. */
export const BLOG_LIMITS = {
  /** `JSON.stringify` of the whole document, in UTF-8 bytes. */
  maxBytes: SYNC_BLOG_DOC_MAX_BYTES,
  maxDays: SYNC_BLOG_MAX_DAYS,
  maxBlocksPerDay: 400,
  maxBlocksTotal: 3000,
  /** Inline nodes of one paragraph or heading. */
  maxInlinePerBlock: 500,
  /** Characters of the text of one paragraph or heading. */
  maxTextLength: 20_000,
  /** Characters of all text together (paragraphs, headings, captions, quotes). */
  maxTotalText: 200_000,
  maxGridPhotos: 9,
  /** Distinct photos the document cites (photo and photoGrid blocks); the server serves at most this many. */
  maxCitedPhotos: 300,
  maxCaption: 200,
  maxDayTitle: 120,
  maxName: 200,
  maxKind: 64,
  maxProviderId: 128,
  maxQuoteText: 5000,
  maxHref: 2048,
  maxGenKey: 200,
  maxId: 64,
} as const;

/** Ids of photos, notes and similar: what the database and the URLs allow. */
export const BLOG_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

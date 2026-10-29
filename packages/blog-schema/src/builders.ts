import type {
  BlogBlock,
  BlogDoc,
  BlockMeta,
  DaySectionNode,
  HeadingNode,
  InlineNode,
  NoteQuoteNode,
  ParagraphNode,
  PhotoGridNode,
  PhotoNode,
  PoiCardNode,
  RouteMapNode,
} from './doc';

// Small constructors for documents: the generator of the app builds a draft with them and the
// tests build fixtures. They produce normalized nodes (what `validateDoc` returns).

export type MetaInput = Partial<BlockMeta>;
const meta = (m: MetaInput = {}): BlockMeta => ({
  genKey: m.genKey ?? null,
  edited: m.edited ?? false,
});

const inline = (text: string): InlineNode[] | undefined =>
  text === '' ? undefined : [{ type: 'text', text }];

export function paragraph(text: string, m?: MetaInput): ParagraphNode {
  const content = inline(text);
  return content
    ? { type: 'paragraph', attrs: meta(m), content }
    : { type: 'paragraph', attrs: meta(m) };
}

export function heading(text: string, level: 3 | 4 = 3, m?: MetaInput): HeadingNode {
  const content = inline(text);
  const attrs = { ...meta(m), level };
  return content ? { type: 'heading', attrs, content } : { type: 'heading', attrs };
}

export function photo(photoId: string, caption = '', m?: MetaInput): PhotoNode {
  return { type: 'photo', attrs: { ...meta(m), photoId, caption } };
}

export function photoGrid(photoIds: string[], m?: MetaInput): PhotoGridNode {
  return { type: 'photoGrid', attrs: { ...meta(m), photoIds } };
}

export function poiCard(
  poi: Partial<PoiCardNode['attrs']> & Pick<PoiCardNode['attrs'], 'name' | 'lat' | 'lng'>,
  m?: MetaInput,
): PoiCardNode {
  return {
    type: 'poiCard',
    attrs: {
      provider: 'osm',
      providerId: '',
      kind: null,
      onSite: false,
      ...poi,
      ...meta(m ?? { genKey: poi.genKey ?? null, edited: poi.edited ?? false }),
    },
  };
}

export function routeMap(day: number | null = null, m?: MetaInput): RouteMapNode {
  return { type: 'routeMap', attrs: { ...meta(m), day } };
}

export function noteQuote(
  quote: Partial<NoteQuoteNode['attrs']> & Pick<NoteQuoteNode['attrs'], 'text'>,
  m?: MetaInput,
): NoteQuoteNode {
  return {
    type: 'noteQuote',
    attrs: {
      noteId: null,
      kind: 'text',
      time: null,
      offsetMin: null,
      place: null,
      lat: null,
      lng: null,
      ...quote,
      ...meta(m ?? { genKey: quote.genKey ?? null, edited: quote.edited ?? false }),
    },
  };
}

export function daySection(
  day: number,
  title: string,
  content: BlogBlock[] = [],
  m?: MetaInput & { collapsed?: boolean },
): DaySectionNode {
  return {
    type: 'daySection',
    attrs: { ...meta(m), day, title, collapsed: m?.collapsed ?? false },
    content,
  };
}

export function blogDoc(days: DaySectionNode[]): BlogDoc {
  return { type: 'doc', content: days };
}

import { Extension, Mark, mergeAttributes, Node, type AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { BLOG_LIMITS } from './doc';

// The TipTap definition of the blog document, shared by the app's editor (an Expo DOM component)
// and anything else that needs the ProseMirror schema. Node specs only: the React node views
// belong to the editor. The shape is the one in doc.ts and validate.ts; test/tiptap.test.ts
// checks that documents agree between the three.
//
//   import { blogExtensions } from '@hereandthen/blog-schema/tiptap';
//   const editor = useEditor({ extensions: [...blogExtensions(), UndoRedo, Placeholder, ...] });
//
// `blogExtensions()` is the schema and nothing else: no history, no drop cursor, no trailing node
// (a trailing paragraph would not fit: the document's children are day sections).

/** The part of a DOM element the attribute readers use (this package has no DOM types). */
type El = { getAttribute(name: string): string | null };

const attrOf = (name: string, attribute: string) => ({
  parseHTML: (el: El) => el.getAttribute(attribute),
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[name] == null || attrs[name] === '' ? {} : { [attribute]: String(attrs[name]) },
});

const jsonAttr = <T>(name: string, attribute: string, fallback: T) => ({
  default: fallback,
  parseHTML: (el: El): T => {
    try {
      return JSON.parse(el.getAttribute(attribute) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  },
  renderHTML: (attrs: Record<string, unknown>) => ({ [attribute]: JSON.stringify(attrs[name]) }),
});

/** `genKey` and `edited`, on every block. A split or a copy starts a block of the user's own. */
const metaAttributes = () => ({
  genKey: { default: null, keepOnSplit: false, ...attrOf('genKey', 'data-gen-key') },
  edited: {
    default: false,
    keepOnSplit: false,
    parseHTML: (el: El) => el.getAttribute('data-edited') === 'true',
    renderHTML: (attrs: Record<string, unknown>) => (attrs.edited ? { 'data-edited': 'true' } : {}),
  },
});

/** The top node: one or more days. */
export const BlogDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'daySection+',
});

export const DaySection = Node.create({
  name: 'daySection',
  content: 'block*',
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      ...metaAttributes(),
      day: {
        default: 1,
        parseHTML: (el) => Number(el.getAttribute('data-day')) || 1,
        renderHTML: (a) => ({ 'data-day': String(a.day) }),
      },
      title: { default: '', ...attrOf('title', 'data-title') },
      collapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-collapsed') === 'true',
        renderHTML: (a) => (a.collapsed ? { 'data-collapsed': 'true' } : {}),
      },
    };
  },
  parseHTML: () => [{ tag: 'section[data-type="daySection"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'section',
    mergeAttributes(HTMLAttributes, { 'data-type': 'daySection' }),
    0,
  ],
});

/** Level 3 and 4 only; level 2 is the day title. */
export const BlogHeading = Node.create({
  name: 'heading',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      ...metaAttributes(),
      level: { default: 3, rendered: false },
    };
  },
  parseHTML: () => [
    { tag: 'h3', attrs: { level: 3 } },
    { tag: 'h4', attrs: { level: 4 } },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    `h${node.attrs.level === 4 ? 4 : 3}`,
    mergeAttributes(HTMLAttributes),
    0,
  ],
});

/** The links of the text: `http` and `https` only, and only `href`. */
export const BlogLink = Mark.create({
  name: 'link',
  inclusive: false,
  addAttributes() {
    return { href: { default: null } };
  },
  parseHTML: () => [
    {
      tag: 'a[href]',
      getAttrs: (el) => {
        const href = (el as El).getAttribute('href') ?? '';
        return /^https?:\/\//i.test(href) && href.length <= BLOG_LIMITS.maxHref ? { href } : false;
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    'a',
    mergeAttributes(HTMLAttributes, { rel: 'nofollow noopener noreferrer ugc', target: '_blank' }),
    0,
  ],
});

/** `genKey` and `edited` on paragraphs (the heading has its own). */
export const ParagraphMeta = Extension.create({
  name: 'paragraphMeta',
  addGlobalAttributes() {
    return [{ types: ['paragraph'], attributes: metaAttributes() }];
  },
});

const blockNode = (name: string, tag: string) => ({
  name,
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  parseHTML: () => [{ tag: `${tag}[data-type="${name}"]` }],
  renderHTML: ({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) =>
    [tag, mergeAttributes(HTMLAttributes, { 'data-type': name })] as [
      string,
      Record<string, unknown>,
    ],
});

export const Photo = Node.create({
  ...blockNode('photo', 'figure'),
  addAttributes() {
    return {
      ...metaAttributes(),
      photoId: { default: null, ...attrOf('photoId', 'data-photo-id') },
      caption: { default: '', ...attrOf('caption', 'data-caption') },
    };
  },
});

export const PhotoGrid = Node.create({
  ...blockNode('photoGrid', 'div'),
  addAttributes() {
    return {
      ...metaAttributes(),
      photoIds: jsonAttr<string[]>('photoIds', 'data-photo-ids', []),
    };
  },
});

export const PoiCard = Node.create({
  ...blockNode('poiCard', 'div'),
  addAttributes() {
    return {
      ...metaAttributes(),
      provider: { default: 'osm', ...attrOf('provider', 'data-provider') },
      providerId: { default: '', ...attrOf('providerId', 'data-provider-id') },
      name: { default: '', ...attrOf('name', 'data-name') },
      lat: jsonAttr<number | null>('lat', 'data-lat', null),
      lng: jsonAttr<number | null>('lng', 'data-lng', null),
      kind: { default: null, ...attrOf('kind', 'data-kind') },
      onSite: jsonAttr<boolean>('onSite', 'data-on-site', false),
    };
  },
});

export const RouteMap = Node.create({
  ...blockNode('routeMap', 'figure'),
  addAttributes() {
    return { ...metaAttributes(), day: jsonAttr<number | null>('day', 'data-day', null) };
  },
});

export const NoteQuote = Node.create({
  ...blockNode('noteQuote', 'blockquote'),
  addAttributes() {
    return {
      ...metaAttributes(),
      noteId: { default: null, ...attrOf('noteId', 'data-note-id') },
      text: { default: '', ...attrOf('text', 'data-text') },
      kind: { default: 'text', ...attrOf('kind', 'data-kind') },
      time: jsonAttr<number | null>('time', 'data-time', null),
      offsetMin: jsonAttr<number | null>('offsetMin', 'data-offset-min', null),
      place: { default: null, ...attrOf('place', 'data-place') },
      lat: jsonAttr<number | null>('lat', 'data-lat', null),
      lng: jsonAttr<number | null>('lng', 'data-lng', null),
    };
  },
});

/** Everything the schema needs: text with bold, italic and links; paragraphs; the blog's own nodes. */
export function blogExtensions(): AnyExtension[] {
  return [
    BlogDocument,
    StarterKit.configure({
      document: false,
      heading: false,
      link: false,
      underline: false,
      strike: false,
      code: false,
      codeBlock: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      horizontalRule: false,
      dropcursor: false,
      gapcursor: false,
      undoRedo: false,
      trailingNode: false,
    }),
    BlogHeading,
    BlogLink,
    ParagraphMeta,
    DaySection,
    Photo,
    PhotoGrid,
    PoiCard,
    RouteMap,
    NoteQuote,
  ];
}

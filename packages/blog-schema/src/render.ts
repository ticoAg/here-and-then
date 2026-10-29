import type {
  BlogBlock,
  BlogDoc,
  DaySectionNode,
  InlineNode,
  NoteQuoteNode,
  PoiCardNode,
  StopProvider,
} from './doc';
import { escapeHtml, safeUrl } from './escape';

// The HTML renderer of the blog document, used by the Web Worker (apps/web). It has no
// dependencies and no DOM, runs anywhere, and escapes everything: text, attribute values, and
// URLs (only `http(s):` and same-site paths are ever emitted). It never throws on a document it
// does not understand; unknown nodes and marks are skipped. Render the public document
// (`toPublicDoc`), not the author's.
//
// The output is `<article class="hat-blog">` with `hat-` prefixed classes; the page styles them.

export type RouteImage = { src: string; alt?: string } | { svg: string };

export type RenderLabels = {
  day: (day: number) => string;
  onSite: string;
  voiceNote: string;
  textNote: string;
  route: string;
};

export type RenderContext = {
  /** URL of a photo, or null when it is not available (the block is then left out). */
  photoUrl: (photoId: string, variant: 'thumb' | 'display') => string | null;
  /** Link to the place page of an `osm` stop; null or undefined = no link. */
  placeHref?: (place: { provider: StopProvider; providerId: string }) => string | null;
  /**
   * The picture of a route map block: an image URL, or an inline `<svg>` string you built with
   * `renderRouteSvg` (trusted markup: never pass user text into it). Null leaves the block out.
   */
  routeMap?: (scope: { day: number | null }) => RouteImage | null;
  /** Local time of a note: `(time UTC ms, offset minutes east or null) => '14:16'`. Omitted = no time. */
  formatTime?: (time: number, offsetMin: number | null) => string;
  labels?: Partial<RenderLabels>;
};

const DEFAULT_LABELS: RenderLabels = {
  day: (day) => `Day ${day}`,
  onSite: 'On site',
  voiceNote: 'Voice note',
  textNote: 'Note',
  route: 'Route',
};

type Ctx = RenderContext & { labels: RenderLabels };

// ---- inline --------------------------------------------------------------------------------------

function renderInline(nodes: readonly InlineNode[] | undefined): string {
  let html = '';
  for (const node of nodes ?? []) {
    if (node.type === 'hardBreak') {
      html += '<br>';
      continue;
    }
    if (node.type !== 'text' || typeof node.text !== 'string') continue;
    let out = escapeHtml(node.text);
    for (const mark of node.marks ?? []) {
      if (mark.type === 'bold') out = `<strong>${out}</strong>`;
      else if (mark.type === 'italic') out = `<em>${out}</em>`;
      else if (mark.type === 'link') {
        const href = safeUrl(mark.attrs?.href);
        if (href && /^https?:\/\//i.test(href)) {
          out = `<a href="${escapeHtml(href)}" rel="nofollow noopener noreferrer ugc" target="_blank">${out}</a>`;
        }
      }
    }
    html += out;
  }
  return html;
}

// ---- blocks --------------------------------------------------------------------------------------

function img(ctx: Ctx, photoId: string, alt: string): string {
  const url = safeUrl(ctx.photoUrl(photoId, 'display'));
  if (!url) return '';
  return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
}

function renderPoi(card: PoiCardNode, ctx: Ctx): string {
  const a = card.attrs;
  const href =
    a.provider === 'osm'
      ? safeUrl(ctx.placeHref?.({ provider: a.provider, providerId: a.providerId }))
      : null;
  const name = escapeHtml(a.name);
  const title = href ? `<a href="${escapeHtml(href)}">${name}</a>` : name;
  const meta = [a.kind ? escapeHtml(a.kind) : '', a.onSite ? escapeHtml(ctx.labels.onSite) : '']
    .filter(Boolean)
    .join(' · ');
  return (
    `<div class="hat-poi${a.onSite ? ' hat-on-site' : ''}">` +
    `<span class="hat-poi-name">${title}</span>` +
    (meta ? `<span class="hat-poi-meta">${meta}</span>` : '') +
    '</div>'
  );
}

function renderQuote(quote: NoteQuoteNode, ctx: Ctx): string {
  const a = quote.attrs;
  const time =
    a.time !== null && ctx.formatTime ? escapeHtml(ctx.formatTime(a.time, a.offsetMin)) : '';
  const caption = [
    escapeHtml(a.kind === 'voice' ? ctx.labels.voiceNote : ctx.labels.textNote),
    a.place ? escapeHtml(a.place) : '',
    time,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    `<blockquote class="hat-quote hat-quote-${a.kind === 'voice' ? 'voice' : 'text'}">` +
    `<p>${escapeHtml(a.text).replace(/\n/g, '<br>')}</p>` +
    `<footer>${caption}</footer></blockquote>`
  );
}

function renderBlock(block: BlogBlock, ctx: Ctx): string {
  switch (block.type) {
    case 'paragraph': {
      const inner = renderInline(block.content);
      return inner === '' ? '' : `<p>${inner}</p>`;
    }
    case 'heading': {
      const level = block.attrs.level === 4 ? 4 : 3;
      return `<h${level}>${renderInline(block.content)}</h${level}>`;
    }
    case 'photo': {
      const image = img(ctx, block.attrs.photoId, block.attrs.caption);
      if (!image) return '';
      const caption = block.attrs.caption
        ? `<figcaption>${escapeHtml(block.attrs.caption)}</figcaption>`
        : '';
      return `<figure class="hat-photo">${image}${caption}</figure>`;
    }
    case 'photoGrid': {
      const images = block.attrs.photoIds.map((id) => img(ctx, id, '')).filter(Boolean);
      if (images.length === 0) return '';
      return `<div class="hat-grid hat-grid-${images.length}">${images.join('')}</div>`;
    }
    case 'poiCard':
      return renderPoi(block, ctx);
    case 'routeMap': {
      const image = ctx.routeMap?.({ day: block.attrs.day });
      if (!image) return '';
      const alt = escapeHtml(('alt' in image && image.alt) || ctx.labels.route);
      if ('svg' in image)
        return `<figure class="hat-route" role="group" aria-label="${alt}">${image.svg}</figure>`;
      const src = safeUrl(image.src);
      return src
        ? `<figure class="hat-route"><img src="${escapeHtml(src)}" alt="${alt}" loading="lazy" decoding="async"></figure>`
        : '';
    }
    case 'noteQuote':
      return renderQuote(block, ctx);
    default:
      return '';
  }
}

function renderDay(day: DaySectionNode, ctx: Ctx): string {
  // A number even for a document that was not validated: it goes into an attribute.
  const n = Number.isFinite(Number(day.attrs.day)) ? Math.trunc(Number(day.attrs.day)) : 0;
  const title = day.attrs.title ? ` ${escapeHtml(day.attrs.title)}` : '';
  const body = (day.content ?? []).map((b) => renderBlock(b, ctx)).join('');
  return (
    `<section class="hat-day" id="day-${n}" data-day="${n}">` +
    `<h2><span class="hat-day-no">${escapeHtml(ctx.labels.day(n))}</span>${title}</h2>` +
    `${body}</section>`
  );
}

/** Renders a blog document to an HTML fragment (an `<article>`). */
export function renderHtml(doc: BlogDoc, context: RenderContext): string {
  const ctx: Ctx = { ...context, labels: { ...DEFAULT_LABELS, ...context.labels } };
  const days = (doc.content ?? []).filter((d) => d.type === 'daySection');
  return `<article class="hat-blog">${days.map((d) => renderDay(d, ctx)).join('')}</article>`;
}

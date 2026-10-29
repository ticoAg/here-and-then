import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  daySection,
  escapeHtml,
  noteQuote,
  paragraph,
  photo,
  photoGrid,
  poiCard,
  renderHtml,
  renderRouteSvg,
  routeMap,
  safeUrl,
  type BlogBlock,
  type BlogDoc,
  type RenderContext,
} from '../src';
import { generatedDraft } from './fixtures';

const ctx = (patch: Partial<RenderContext> = {}): RenderContext => ({
  photoUrl: (id, variant) => `/public/photos/${id}/image?variant=${variant}`,
  placeHref: ({ providerId }) => `/p/osm/${encodeURIComponent(providerId)}`,
  routeMap: ({ day }) => ({ svg: renderRouteSvg([{ lat: 1, lng: 1 }], { label: `route ${day}` }) }),
  formatTime: (time, offset) => `${time}@${offset}`,
  ...patch,
});
const one = (...blocks: BlogBlock[]) => blogDoc([daySection(1, 'Day <one>', blocks)]);

describe('renderHtml', () => {
  it('renders a whole draft with days, text, photos, places, routes and quotes', () => {
    const html = renderHtml(generatedDraft(), ctx());
    expect(html.startsWith('<article class="hat-blog">')).toBe(true);
    expect(html).toContain('<section class="hat-day" id="day-1" data-day="1">');
    expect(html).toContain('<h2><span class="hat-day-no">Day 1</span> Chengdu to Xinduqiao</h2>');
    expect(html).toContain('<p>Left town at seven.</p>');
    expect(html).toContain('<a href="/p/osm/node%2F100">Zheduo Pass</a>');
    expect(html).toContain('hat-on-site');
    expect(html).toContain(
      '<figure class="hat-photo"><img src="/public/photos/p1/image?variant=display"',
    );
    expect(html).toContain('<div class="hat-grid hat-grid-3">');
    expect(html).toContain('<figure class="hat-route"');
    expect(html).toContain('<blockquote class="hat-quote hat-quote-voice">');
    expect(html).toContain('Voice note · Milk Lake · 1760000000000@480');
  });

  it('renders marks and links with safe attributes', () => {
    const doc: BlogDoc = one({
      type: 'paragraph',
      attrs: { genKey: null, edited: false },
      content: [
        { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
        { type: 'hardBreak' },
        {
          type: 'text',
          text: 'link',
          marks: [{ type: 'link', attrs: { href: 'https://example.com/?a=1&b="2"' } }],
        },
      ],
    });
    const html = renderHtml(doc, ctx());
    expect(html).toContain('<strong>bold</strong><br>');
    expect(html).toContain(
      '<a href="https://example.com/?a=1&amp;b=&quot;2&quot;" rel="nofollow noopener noreferrer ugc" target="_blank">link</a>',
    );
  });

  it('leaves out photos without a URL and routes without a picture', () => {
    const html = renderHtml(
      one(photo('gone'), photoGrid(['gone', 'here']), routeMap(null)),
      ctx({ photoUrl: (id) => (id === 'here' ? '/img/here' : null), routeMap: () => null }),
    );
    expect(html).not.toContain('gone');
    expect(html).toContain('hat-grid-1');
    expect(html).not.toContain('hat-route');
    expect(renderHtml(one(photo('gone')), ctx({ photoUrl: () => null }))).not.toContain('<figure');
  });

  it('has no link for custom places and points, and for a missing placeHref', () => {
    const custom = poiCard({ provider: 'custom', providerId: 'c1', name: 'Camp', lat: 1, lng: 1 });
    const html = renderHtml(one(custom), ctx());
    expect(html).toContain('<span class="hat-poi-name">Camp</span>');
    const osm = poiCard({ provider: 'osm', providerId: 'node/1', name: 'Temple', lat: 1, lng: 1 });
    expect(renderHtml(one(osm), ctx({ placeHref: undefined }))).not.toContain('<a ');
  });

  it('uses the labels it is given', () => {
    const html = renderHtml(
      one(noteQuote({ text: 'hi', kind: 'text' })),
      ctx({ labels: { day: (n) => `第 ${n} 天`, textNote: '随手记' } }),
    );
    expect(html).toContain('第 1 天');
    expect(html).toContain('随手记');
  });
});

describe('renderHtml: escaping', () => {
  const payload = `<script>alert(1)</script>"'&\`<img src=x onerror=alert(1)>`;

  it('escapes every text the author controls', () => {
    const doc = blogDoc([
      daySection(1, payload, [
        paragraph(payload),
        photo('p1', payload),
        poiCard({
          provider: 'osm',
          providerId: 'node/1',
          name: payload,
          lat: 1,
          lng: 1,
          kind: payload,
        }),
        noteQuote({ text: payload, kind: 'text', place: payload }),
      ]),
    ]);
    const html = renderHtml(doc, ctx());
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toMatch(/onerror=alert\(1\)>/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // No raw quote ends an attribute early: the alt text is escaped.
    expect(html).toContain('alt="&lt;script&gt;');
  });

  it('never emits a javascript: or data: URL, from the document or from the context', () => {
    const doc: BlogDoc = one({
      type: 'paragraph',
      attrs: { genKey: null, edited: false },
      content: [
        {
          type: 'text',
          text: 'x',
          marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
        },
        {
          type: 'text',
          text: 'y',
          marks: [{ type: 'link', attrs: { href: 'data:text/html,<b>' } }],
        },
      ],
    });
    const html = renderHtml(doc, ctx());
    expect(html).not.toMatch(/javascript:|data:/i);
    expect(html).not.toContain('<a ');
    const bad = renderHtml(
      one(
        photo('p1'),
        poiCard({ provider: 'osm', providerId: 'node/1', name: 'N', lat: 1, lng: 1 }),
        routeMap(1),
      ),
      ctx({
        photoUrl: () => 'javascript:alert(1)',
        placeHref: () => 'javascript:alert(2)',
        routeMap: () => ({ src: 'data:image/svg+xml,<svg onload=alert(3)>' }),
      }),
    );
    expect(bad).not.toMatch(/javascript:|data:|<svg/i);
  });

  it('survives a document that was never validated', () => {
    const evil = {
      type: 'doc',
      content: [
        {
          type: 'daySection',
          attrs: { day: '1" onmouseover="alert(1)', title: payload },
          content: [
            {
              type: 'heading',
              attrs: { level: '3><script>' },
              content: [{ type: 'text', text: 'h' }],
            },
            { type: 'noteQuote', attrs: { text: 't', kind: '"><script>' } },
            { type: 'unknown', content: [{ type: 'script' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 5 }, { type: 'image' }] },
          ],
        },
        { type: 'paragraph' },
      ],
    } as unknown as BlogDoc;
    const html = renderHtml(evil, ctx());
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onmouseover="');
    expect(html).toContain('<h3>h</h3>');
  });
});

describe('escape helpers', () => {
  it('escapeHtml', () => {
    expect(escapeHtml(`<a href="x" title='y'>&\``)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&#96;',
    );
  });
  it('safeUrl', () => {
    expect(safeUrl('https://a.test/x')).toBe('https://a.test/x');
    expect(safeUrl('/public/photos/p1')).toBe('/public/photos/p1');
    for (const bad of [
      'javascript:alert(1)',
      ' javascript:x',
      'data:text/html,x',
      '//evil.test',
      '/\\evil',
      'ftp://x',
      'a b',
      '',
      null,
      undefined,
      'https://a.test/\nx',
    ]) {
      expect(safeUrl(bad)).toBeNull();
    }
  });
});

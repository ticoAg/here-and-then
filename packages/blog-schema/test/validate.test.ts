import { describe, expect, it } from 'vitest';
import {
  BLOG_LIMITS,
  blogDoc,
  daySection,
  docLimitOf,
  paragraph,
  photo,
  photoGrid,
  validateDoc,
  type BlogDoc,
} from '../src';
import { generatedDraft } from './fixtures';

const ok = (json: unknown) => {
  const r = validateDoc(json);
  if (!r.ok) throw new Error(r.error);
  return r.doc;
};
const error = (json: unknown) => {
  const r = validateDoc(json);
  if (r.ok) throw new Error('expected an error');
  return r.error;
};
/** A plain copy that tests may edit. */
const clone = (doc: BlogDoc) => JSON.parse(JSON.stringify(doc));

describe('validateDoc: accepts', () => {
  it('a generated draft, unchanged', () => {
    const draft = generatedDraft();
    expect(ok(draft)).toEqual(draft);
  });

  it('fills defaults: attrs, genKey, edited, empty days', () => {
    const doc = ok({
      type: 'doc',
      content: [
        { type: 'daySection', attrs: { day: 1 } },
        {
          type: 'daySection',
          attrs: { day: 2, title: 'Two' },
          content: [
            { type: 'paragraph' },
            { type: 'heading', content: [{ type: 'text', text: 'Hi' }] },
            { type: 'photo', attrs: { photoId: 'p1' } },
            { type: 'routeMap' },
          ],
        },
      ],
    });
    expect(doc.content[0]).toEqual(daySection(1, '', []));
    expect(doc.content[1]?.content).toEqual([
      { type: 'paragraph', attrs: { genKey: null, edited: false } },
      {
        type: 'heading',
        attrs: { genKey: null, edited: false, level: 3 },
        content: [{ type: 'text', text: 'Hi' }],
      },
      { type: 'photo', attrs: { genKey: null, edited: false, photoId: 'p1', caption: '' } },
      { type: 'routeMap', attrs: { genKey: null, edited: false, day: null } },
    ]);
  });

  it('text with marks, hard breaks and http links', () => {
    const doc = ok({
      type: 'doc',
      content: [
        {
          type: 'daySection',
          attrs: { day: 1 },
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'a', marks: [{ type: 'bold' }, { type: 'italic' }] },
                { type: 'hardBreak' },
                {
                  type: 'text',
                  text: 'b',
                  marks: [{ type: 'link', attrs: { href: 'https://example.com/a?b=1' } }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(doc.content[0]?.content[0]).toMatchObject({ type: 'paragraph' });
  });

  it('a custom place and a point', () => {
    const doc = clone(generatedDraft());
    doc.content[0].content.push(
      {
        type: 'poiCard',
        attrs: { provider: 'point', providerId: '', name: 'Roadside', lat: 1, lng: 2 },
      },
      {
        type: 'poiCard',
        attrs: { provider: 'custom', providerId: 'c1', name: 'Camp', lat: 1, lng: 2 },
      },
    );
    ok(doc);
  });
});

describe('validateDoc: rejects', () => {
  const withBlock = (block: unknown) => ({
    type: 'doc',
    content: [{ type: 'daySection', attrs: { day: 1 }, content: [block] }],
  });

  it('things that are not documents', () => {
    expect(error(null)).toMatch(/object/);
    expect(error([])).toMatch(/object/);
    expect(error('doc')).toMatch(/object/);
    expect(error({ type: 'paragraph', content: [] })).toMatch(/expected doc/);
    expect(error({ type: 'doc' })).toMatch(/array/);
    expect(error({ type: 'doc', content: [] })).toMatch(/at least one day/);
    expect(error({ type: 'doc', content: [], extra: 1 })).toMatch(/unknown attribute/);
    const cyclic: Record<string, unknown> = { type: 'doc' };
    cyclic.self = cyclic;
    expect(validateDoc(cyclic).ok).toBe(false);
  });

  it('unknown nodes, attributes and marks, with the path', () => {
    expect(error(withBlock({ type: 'script', content: [] }))).toMatch(
      /content\[0\]\.content\[0\]\.type/,
    );
    expect(error(withBlock({ type: 'bulletList' }))).toMatch(/expected one of/);
    expect(error(withBlock({ type: 'photo', attrs: { photoId: 'p', onclick: 'x()' } }))).toMatch(
      /attrs\.onclick: unknown attribute/,
    );
    expect(error(withBlock({ type: 'paragraph', attrs: { style: 'x' } }))).toMatch(/style/);
    expect(
      error(
        withBlock({
          type: 'paragraph',
          content: [{ type: 'text', text: 'a', marks: [{ type: 'underline' }] }],
        }),
      ),
    ).toMatch(/marks/);
    expect(
      error(
        withBlock({
          type: 'paragraph',
          content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }, { type: 'bold' }] }],
        }),
      ),
    ).toMatch(/duplicate mark/);
    expect(error({ type: 'doc', content: [{ type: 'paragraph' }] })).toMatch(/expected daySection/);
    expect(
      error({
        type: 'doc',
        content: [
          {
            type: 'daySection',
            attrs: { day: 1 },
            content: [{ type: 'daySection', attrs: { day: 2 } }],
          },
        ],
      }),
    ).toMatch(/expected one of/);
  });

  it('dangerous links', () => {
    const link = (href: string) =>
      withBlock({
        type: 'paragraph',
        content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href } }] }],
      });
    expect(error(link('javascript:alert(1)'))).toMatch(/http/);
    expect(error(link('data:text/html,hi'))).toMatch(/http/);
    expect(error(link('//evil.test'))).toMatch(/http/);
    expect(error(link('https://a.test/"onmouseover="x'))).toMatch(/http/);
    expect(error(link('https://a.test/ b'))).toMatch(/http/);
  });

  it('wrong types and ranges', () => {
    expect(error(withBlock({ type: 'photo', attrs: { photoId: 'a/b' } }))).toMatch(/invalid id/);
    expect(error(withBlock({ type: 'photo', attrs: {} }))).toMatch(/invalid id/);
    expect(error(withBlock({ type: 'photo', attrs: { photoId: 'p', caption: 5 } }))).toMatch(
      /string/,
    );
    expect(error(withBlock({ type: 'photoGrid', attrs: { photoIds: [] } }))).toMatch(/1 to 9/);
    expect(
      error(
        withBlock({
          type: 'photoGrid',
          attrs: { photoIds: Array.from({ length: 10 }, (_, i) => `p${i}`) },
        }),
      ),
    ).toMatch(/1 to 9/);
    expect(error(withBlock({ type: 'heading', attrs: { level: 2 } }))).toMatch(/range/);
    expect(error(withBlock({ type: 'routeMap', attrs: { day: 0 } }))).toMatch(/range/);
    expect(error(withBlock({ type: 'routeMap', attrs: { day: 1.5 } }))).toMatch(/integer/);
    expect(
      error(
        withBlock({
          type: 'poiCard',
          attrs: { provider: 'osm', providerId: 'node/1', name: 'x', lat: 91, lng: 0 },
        }),
      ),
    ).toMatch(/range/);
    expect(
      error(
        withBlock({
          type: 'poiCard',
          attrs: { provider: 'osm', providerId: '', name: 'x', lat: 1, lng: 0 },
        }),
      ),
    ).toMatch(/required/);
    expect(
      error(
        withBlock({
          type: 'poiCard',
          attrs: { provider: 'google', providerId: 'x', name: 'x', lat: 1, lng: 0 },
        }),
      ),
    ).toMatch(/expected one of/);
    expect(error(withBlock({ type: 'noteQuote', attrs: { text: 'x', kind: 'video' } }))).toMatch(
      /expected one of/,
    );
    expect(
      error(withBlock({ type: 'noteQuote', attrs: { text: 'x', kind: 'text', lat: 1 } })),
    ).toMatch(/go together/);
    expect(error(withBlock({ type: 'paragraph', attrs: { edited: 'yes' } }))).toMatch(/boolean/);
    expect(
      error({ type: 'doc', content: [{ type: 'daySection', attrs: { day: 'one' } }] }),
    ).toMatch(/number/);
  });

  it('documents that are too big', () => {
    const many = (n: number) => Array.from({ length: n }, () => paragraph('x'));
    expect(error(blogDoc([daySection(1, '', many(BLOG_LIMITS.maxBlocksPerDay + 1))]))).toMatch(
      /too many blocks/,
    );
    const days = Array.from({ length: BLOG_LIMITS.maxDays + 1 }, (_, i) => daySection(i + 1, ''));
    expect(error(blogDoc(days))).toMatch(/too many days/);
    expect(
      error(blogDoc([daySection(1, '', [paragraph('x'.repeat(BLOG_LIMITS.maxTextLength + 1))])])),
    ).toMatch(/longer than|too long/);
    expect(error(blogDoc([daySection(1, 'x'.repeat(BLOG_LIMITS.maxDayTitle + 1))]))).toMatch(
      /longer than/,
    );
    // Total text: many paragraphs under the per-block limit.
    const long = Array.from({ length: 11 }, () => paragraph('y'.repeat(BLOG_LIMITS.maxTextLength)));
    const days2 = [daySection(1, '', long.slice(0, 5)), daySection(2, '', long.slice(5, 11))];
    expect(error(blogDoc(days2))).toMatch(/too much text|too large/);
    // Bytes: multi-byte characters count as bytes, not characters.
    const wide = Array.from({ length: 30 }, () =>
      paragraph('字'.repeat(BLOG_LIMITS.maxTextLength)),
    );
    const days3 = Array.from({ length: 3 }, (_, i) =>
      daySection(i + 1, '', wide.slice(i * 10, i * 10 + 10)),
    );
    expect(error(blogDoc(days3))).toMatch(/too large|too much text/);
  });

  it('a photo grid inside the limits is fine', () => {
    ok(blogDoc([daySection(1, '', [photoGrid(Array.from({ length: 9 }, (_, i) => `p${i}`))])]));
  });
});

describe('docLimitOf', () => {
  const limit = (doc: unknown) => {
    const r = validateDoc(doc);
    return r.ok ? null : docLimitOf(r.error);
  };

  it('names the limit that a too big document hit', () => {
    const many = (n: number) => Array.from({ length: n }, () => paragraph('x'));
    expect(limit(blogDoc([daySection(1, '', many(BLOG_LIMITS.maxBlocksPerDay + 1))]))).toBe(
      'blocks',
    );
    expect(limit(blogDoc([daySection(1, 'x'.repeat(BLOG_LIMITS.maxDayTitle + 1))]))).toBe('text');
    expect(
      limit(blogDoc([daySection(1, '', [paragraph('x'.repeat(BLOG_LIMITS.maxTextLength + 1))])])),
    ).toBe('text');
    const days = Array.from({ length: BLOG_LIMITS.maxDays + 1 }, (_, i) => daySection(i + 1, ''));
    expect(limit(blogDoc(days))).toBe('days');
    const photos = Array.from({ length: BLOG_LIMITS.maxCitedPhotos + 1 }, (_, i) => photo(`p${i}`));
    expect(limit(blogDoc([daySection(1, '', photos)]))).toBe('photos');
    expect(limit(blogDoc([daySection(1, '', [photo('bad id')])]))).toBe('other');
  });
});

import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { blogDoc, daySection, paragraph, validateDoc } from '../src';
import { blogExtensions } from '../src/tiptap';
import { generatedDraft } from './fixtures';

const schema = getSchema(blogExtensions());

describe('TipTap schema', () => {
  it('has the nodes and marks of the model and nothing else', () => {
    expect(Object.keys(schema.nodes).sort()).toEqual(
      [
        'daySection',
        'doc',
        'hardBreak',
        'heading',
        'noteQuote',
        'paragraph',
        'photo',
        'photoGrid',
        'poiCard',
        'routeMap',
        'text',
      ].sort(),
    );
    expect(Object.keys(schema.marks).sort()).toEqual(['bold', 'italic', 'link']);
    expect(schema.topNodeType.name).toBe('doc');
  });

  it('accepts a generated draft and gives back the same document', () => {
    const draft = generatedDraft();
    const node = schema.nodeFromJSON(draft);
    node.check();
    const back = validateDoc(node.toJSON());
    expect(back.ok).toBe(true);
    expect(back.ok && back.doc).toEqual(draft);
  });

  it('round-trips marks, links and empty days', () => {
    const doc = blogDoc([
      daySection(1, 'Empty'),
      daySection(2, 'Text', [
        {
          type: 'paragraph',
          attrs: { genKey: null, edited: true },
          content: [
            { type: 'text', text: 'a', marks: [{ type: 'bold' }, { type: 'italic' }] },
            { type: 'hardBreak' },
            {
              type: 'text',
              text: 'b',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
          ],
        },
        paragraph(''),
      ]),
    ]);
    const node = schema.nodeFromJSON(doc);
    node.check();
    const back = validateDoc(node.toJSON());
    expect(back.ok && back.doc).toEqual(doc);
  });

  it('agrees with validateDoc on structure: days hold blocks, the document holds days', () => {
    const paragraphAtTop = { type: 'doc', content: [{ type: 'paragraph' }] };
    expect(() => schema.nodeFromJSON(paragraphAtTop).check()).toThrow();
    expect(validateDoc(paragraphAtTop).ok).toBe(false);

    const nestedDay = {
      type: 'doc',
      content: [
        {
          type: 'daySection',
          attrs: { day: 1 },
          content: [{ type: 'daySection', attrs: { day: 2 } }],
        },
      ],
    };
    expect(() => schema.nodeFromJSON(nestedDay).check()).toThrow();
    expect(validateDoc(nestedDay).ok).toBe(false);

    const noDays = { type: 'doc', content: [] };
    expect(() => schema.nodeFromJSON(noDays).check()).toThrow();
    expect(validateDoc(noDays).ok).toBe(false);

    expect(() =>
      schema.nodeFromJSON({
        type: 'doc',
        content: [{ type: 'daySection', content: [{ type: 'bulletList' }] }],
      }),
    ).toThrow();
  });

  it('gives new blocks the defaults the model expects', () => {
    expect(schema.nodes.heading?.create().attrs).toMatchObject({
      level: 3,
      genKey: null,
      edited: false,
    });
    expect(schema.nodes.paragraph?.create().attrs).toEqual({ genKey: null, edited: false });
    expect(schema.nodes.daySection?.create().attrs).toMatchObject({
      day: 1,
      title: '',
      collapsed: false,
    });
    expect(schema.nodes.photo?.create().attrs).toMatchObject({ photoId: null, caption: '' });
  });
});

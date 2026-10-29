import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { validateDoc, type BlogDoc } from '../src';
import { blogExtensions } from '../src/tiptap';
import {
  insertBlocks,
  insertParagraph,
  insertPoint,
  moveBlock,
  noteBlock,
  photoBlocks,
  placeBlock,
  routeBlock,
} from '../../../apps/mobile/src/features/blog/editor/commands';
import { generatedDraft } from './fixtures';

// The editing commands of the blog editor live in the mobile app (they run in the WebView) but are
// pure ProseMirror functions, so they are tested here against the real schema.

const schema = getSchema(blogExtensions());

function stateOf(doc: BlogDoc = generatedDraft()) {
  return EditorState.create({ doc: schema.nodeFromJSON(doc) });
}

/** Position before the `index`-th child of the `day`-th day (both from 0). */
function blockPos(state: EditorState, day: number, index: number): number {
  let pos = 1;
  for (let i = 0; i < day; i++) pos += state.doc.child(i).nodeSize;
  const dayNode = state.doc.child(day);
  for (let i = 0; i < index; i++) pos += dayNode.child(i).nodeSize;
  return pos;
}

const typesOf = (state: EditorState, day: number) =>
  state.doc.child(day).children.map((c) => c.type.name);

const apply = (state: EditorState, tr: ReturnType<typeof insertBlocks> | null) => {
  expect(tr).not.toBeNull();
  return state.apply(tr!);
};

describe('insertPoint', () => {
  it('goes after the block the caret is in', () => {
    let state = stateOf();
    // Caret inside the summary paragraph of day 1.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, blockPos(state, 0, 0) + 1)),
    );
    const point = insertPoint(state);
    expect(point).toMatchObject({ day: 1, collapsed: false });
    expect(point.pos).toBe(blockPos(state, 0, 1));
  });

  it('goes after a selected block', () => {
    let state = stateOf();
    const pos = blockPos(state, 0, 2); // the photo p1
    state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    expect(insertPoint(state).pos).toBe(pos + state.doc.nodeAt(pos)!.nodeSize);
  });

  it('falls back to the end of the last day', () => {
    // A selection at the very start of an empty-text document sits in the first day, so force the
    // fallback with a node selection of a whole day.
    let state = stateOf();
    state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)));
    const point = insertPoint(state);
    expect(point.day).toBe(2);
    expect(point.pos).toBe(state.doc.content.size - 1);
  });
});

describe('insertBlocks', () => {
  it('adds a paragraph after the caret and puts the caret in it', () => {
    let state = stateOf();
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, blockPos(state, 0, 0) + 1)),
    );
    const next = apply(state, insertParagraph(state));
    expect(typesOf(next, 0).slice(0, 3)).toEqual(['paragraph', 'paragraph', 'poiCard']);
    expect(next.selection.$from.parent.type.name).toBe('paragraph');
    expect(next.selection.$from.parent.attrs).toMatchObject({ genKey: null, edited: false });
    expect(next.selection.$from.parent.content.size).toBe(0);
  });

  it('does not add another paragraph while the caret is in an empty one', () => {
    let state = stateOf();
    state = apply(state, insertParagraph(state));
    expect(insertParagraph(state)).toBeNull();
  });

  it("adds photos, places, routes and notes as the user's own blocks", () => {
    let state = stateOf();
    state = apply(state, insertBlocks(state, photoBlocks(schema, ['x1'])));
    state = apply(state, insertBlocks(state, photoBlocks(schema, ['x2', 'x3', 'x2'])));
    state = apply(
      state,
      insertBlocks(state, [
        placeBlock(schema, {
          provider: 'osm',
          providerId: 'node/9',
          name: 'Lake',
          lat: 30,
          lng: 100,
          kind: 'lake',
        }),
      ]),
    );
    state = apply(
      state,
      insertBlocks(state, [
        noteBlock(schema, {
          noteId: 'n9',
          text: 'Hello',
          kind: 'text',
          time: 1,
          offsetMin: 0,
          place: null,
          lat: null,
          lng: null,
        }),
      ]),
    );
    const doc = validateDoc(state.doc.toJSON());
    expect(doc.ok).toBe(true);
    const blocks = state.doc.child(0).children;
    const mine = blocks.filter((b) => b.attrs.genKey === null);
    expect(mine.map((b) => b.type.name)).toEqual(['photo', 'photoGrid', 'poiCard', 'noteQuote']);
    expect(mine[1]!.attrs.photoIds).toEqual(['x2', 'x3']);
    expect(mine[2]!.attrs).toMatchObject({ provider: 'osm', name: 'Lake', onSite: false });
    // The generated blocks are still there.
    expect(blocks.filter((b) => b.attrs.genKey !== null)).toHaveLength(5);
  });

  it('opens a folded day before it adds to it', () => {
    const doc = generatedDraft();
    doc.content[1]!.attrs.collapsed = true;
    let state = stateOf(doc);
    // The caret is in day 2.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, blockPos(state, 1, 0) + 1)),
    );
    expect(state.doc.child(1).attrs.collapsed).toBe(true);
    const next = apply(state, insertParagraph(state));
    expect(next.doc.child(1).attrs.collapsed).toBe(false);
    expect(typesOf(next, 1)[1]).toBe('paragraph');
  });

  it('splits photos into grids of nine', () => {
    const ids = Array.from({ length: 11 }, (_, i) => `p${i}`);
    const blocks = photoBlocks(schema, ids);
    expect(blocks.map((b) => b.type.name)).toEqual(['photoGrid', 'photoGrid']);
    expect(blocks.map((b) => b.attrs.photoIds.length)).toEqual([9, 2]);
    expect(photoBlocks(schema, [])).toEqual([]);
  });
});

describe('routeBlock', () => {
  it('is the route of the day, or of the whole trip when the day already has it', () => {
    let state = stateOf();
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, blockPos(state, 0, 0) + 1)),
    );
    // Day 1 has a route already.
    expect(routeBlock(state).attrs.day).toBeNull();
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, blockPos(state, 1, 0) + 1)),
    );
    expect(routeBlock(state).attrs.day).toBe(2);
  });
});

describe('moveBlock', () => {
  it('swaps a block with its neighbour and keeps it selected', () => {
    const state = stateOf();
    const pos = blockPos(state, 0, 2); // photo p1
    const down = apply(state, moveBlock(state, pos, 1));
    expect(typesOf(down, 0)).toEqual(['paragraph', 'poiCard', 'photoGrid', 'photo', 'routeMap']);
    expect(down.selection).toBeInstanceOf(NodeSelection);
    expect((down.selection as NodeSelection).node.type.name).toBe('photo');
    const up = apply(down, moveBlock(down, (down.selection as NodeSelection).from, -1));
    expect(typesOf(up, 0)).toEqual(typesOf(state, 0));
    expect(up.doc.toJSON()).toEqual(state.doc.toJSON());
  });

  it('does not move past the ends of the day', () => {
    const state = stateOf();
    expect(moveBlock(state, blockPos(state, 0, 0), -1)).toBeNull();
    expect(moveBlock(state, blockPos(state, 0, 4), 1)).toBeNull();
    expect(moveBlock(state, 0, 1)).toBeNull(); // a day is not a block
  });
});

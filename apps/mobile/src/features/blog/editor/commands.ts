import { Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';

import type { NoteChoice, PlaceChoice } from './types';

// Editing commands of the blog editor as pure ProseMirror functions (state in, transaction out),
// so they can be tested without a browser (packages/blog-schema/test/editor-commands.test.ts).
// The document is `doc > daySection+ > block*`; every new block is the user's own (`genKey` null).
//
// Moving or deleting a generated block needs no bookkeeping here: the native side compares the
// saved document with the new one (`reconcileEdits` of blog-schema) and marks what changed.

export type InsertPoint = {
  /** Position where a new block goes: after the block the caret is in. */
  pos: number;
  /** Position before the day section, and its attributes. */
  dayPos: number;
  day: number;
  collapsed: boolean;
};

/** Where the next block goes: after the block with the caret, else at the end of the last day. */
export function insertPoint(state: EditorState): InsertPoint {
  const { doc, selection } = state;
  const $from = selection.$from;
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (node.type.name !== 'daySection') continue;
    let pos: number;
    if (selection instanceof NodeSelection) pos = selection.to;
    else if ($from.depth > depth) pos = $from.after(depth + 1);
    else pos = $from.pos;
    return {
      pos,
      dayPos: $from.before(depth),
      day: Number(node.attrs.day),
      collapsed: Boolean(node.attrs.collapsed),
    };
  }
  const last = doc.lastChild;
  return {
    pos: doc.content.size - 1,
    dayPos: doc.content.size - (last?.nodeSize ?? 0),
    day: Number(last?.attrs.day ?? 1),
    collapsed: Boolean(last?.attrs.collapsed),
  };
}

/**
 * Inserts blocks at the insertion point (opening a folded day first) and selects the first one:
 * the caret goes into a paragraph, a custom block is selected as a whole.
 */
export function insertBlocks(state: EditorState, blocks: readonly PMNode[]): Transaction {
  const point = insertPoint(state);
  const tr = state.tr;
  if (point.collapsed) {
    const day = state.doc.nodeAt(point.dayPos);
    if (day) tr.setNodeMarkup(point.dayPos, undefined, { ...day.attrs, collapsed: false });
  }
  tr.insert(point.pos, Fragment.fromArray([...blocks]));
  const first = blocks[0];
  if (first) {
    tr.setSelection(
      first.isTextblock
        ? TextSelection.create(tr.doc, point.pos + 1)
        : NodeSelection.create(tr.doc, point.pos),
    );
  }
  return tr.scrollIntoView();
}

/** 文字: a new paragraph; when the caret already is in an empty one there is nothing to add. */
export function insertParagraph(state: EditorState): Transaction | null {
  const { $from } = state.selection;
  if (
    state.selection.empty &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0
  ) {
    return null;
  }
  return insertBlocks(state, [state.schema.nodes.paragraph!.create()]);
}

const GRID_MAX = 9;

/** 照片: one `photo` for one id, `photoGrid` blocks of at most nine for more. */
export function photoBlocks(schema: Schema, ids: readonly string[]): PMNode[] {
  const unique = [...new Set(ids)];
  const out: PMNode[] = [];
  for (let i = 0; i < unique.length; i += GRID_MAX) {
    const part = unique.slice(i, i + GRID_MAX);
    out.push(
      part.length === 1
        ? schema.nodes.photo!.create({ photoId: part[0] })
        : schema.nodes.photoGrid!.create({ photoIds: part }),
    );
  }
  return out;
}

/** 地点. */
export function placeBlock(schema: Schema, place: PlaceChoice): PMNode {
  return schema.nodes.poiCard!.create({ ...place, onSite: false });
}

/** 随手记. */
export function noteBlock(schema: Schema, note: NoteChoice): PMNode {
  return schema.nodes.noteQuote!.create({ ...note });
}

/**
 * 路线: the route of the day the caret is in; when that day already shows its route, the route of
 * the whole trip (`day` null).
 */
export function routeBlock(state: EditorState): PMNode {
  const point = insertPoint(state);
  const dayNode = state.doc.nodeAt(point.dayPos);
  let hasDayRoute = false;
  dayNode?.forEach((child) => {
    if (child.type.name === 'routeMap' && child.attrs.day === point.day) hasDayRoute = true;
  });
  return state.schema.nodes.routeMap!.create({ day: hasDayRoute ? null : point.day });
}

/**
 * Swaps the block at `pos` with its neighbour in the same day; the block stays selected. Null at
 * the first or last place of the day (a block does not jump into another day).
 */
export function moveBlock(state: EditorState, pos: number, direction: -1 | 1): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  const $pos = state.doc.resolve(pos);
  if ($pos.parent.type.name !== 'daySection') return null;
  const target = $pos.index() + direction;
  if (target < 0 || target >= $pos.parent.childCount) return null;
  const neighbour = $pos.parent.child(target);
  const tr = state.tr;
  let selectAt: number;
  if (direction < 0) {
    const from = pos - neighbour.nodeSize;
    tr.replaceWith(from, pos + node.nodeSize, Fragment.fromArray([node, neighbour]));
    selectAt = from;
  } else {
    tr.replaceWith(
      pos,
      pos + node.nodeSize + neighbour.nodeSize,
      Fragment.fromArray([neighbour, node]),
    );
    selectAt = pos + neighbour.nodeSize;
  }
  tr.setSelection(NodeSelection.create(tr.doc, selectAt));
  return tr.scrollIntoView();
}

/** Selection helper for tests and the editor: the start of the document's first textblock. */
export function startOfText(state: EditorState): Selection {
  return Selection.atStart(state.doc);
}

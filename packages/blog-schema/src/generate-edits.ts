import type { BlogBlock, BlogDoc, DaySectionNode, InlineNode } from './doc';

// What the editor does to a generated draft. The user's changes arrive as a whole document from
// the editor; `reconcileEdits` compares it with the document that was saved before and sets the
// bookkeeping that `mergeRegenerated` (merge.ts) relies on: a generated block the user changed or
// moved is `edited`, a copy of a generated block (a paste) is the user's own. The editor does not
// have to track this itself.

const sortMarks = (nodes: InlineNode[] | undefined) =>
  (nodes ?? []).map((n) =>
    n.type === 'text' && n.marks
      ? { ...n, marks: [...n.marks].sort((a, b) => (a.type < b.type ? -1 : 1)) }
      : n,
  );

/** The content of a block without its bookkeeping, as text; equal signatures mean "not changed". */
function signature(block: BlogBlock): string {
  const attrs: Record<string, unknown> = { ...block.attrs };
  delete attrs.genKey;
  delete attrs.edited;
  const content = 'content' in block ? sortMarks(block.content) : undefined;
  return JSON.stringify([block.type, attrs, content]);
}

/**
 * Indices (into `sequence`) of one longest strictly increasing subsequence. The elements outside
 * of it are the ones that moved.
 */
export function longestIncreasingIndices(sequence: readonly number[]): Set<number> {
  const tails: number[] = []; // index into sequence of the smallest tail of a run of each length
  const previous: number[] = new Array<number>(sequence.length).fill(-1);
  for (let i = 0; i < sequence.length; i++) {
    const value = sequence[i] as number;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((sequence[tails[mid] as number] as number) < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[i] = tails[low - 1] as number;
    tails[low] = i;
  }
  const keep = new Set<number>();
  let at = tails.length > 0 ? (tails[tails.length - 1] as number) : -1;
  while (at >= 0) {
    keep.add(at);
    at = previous[at] as number;
  }
  return keep;
}

type Located = { block: BlogBlock; order: number };

function locate(doc: BlogDoc): Map<string, Located> {
  const map = new Map<string, Located>();
  let order = 0;
  for (const day of doc.content) {
    for (const block of day.content) {
      const key = block.attrs.genKey;
      if (key !== null && !map.has(key)) map.set(key, { block, order });
      order += 1;
    }
  }
  return map;
}

/**
 * Returns `next` with the bookkeeping set (a new object; `next` is not modified, untouched days
 * keep their identity). `previous` is the saved document; without it (first save) `next` is
 * returned as it is.
 *
 * - A generated block whose content differs from the saved one, or that is not in the same
 *   order as the other generated blocks any more (moved), becomes `edited`.
 * - A generated day whose title changed becomes `edited` (its `collapsed` state is not an edit).
 * - A `genKey` that appears twice (a copy) stays on the first block; the later ones become the
 *   user's own blocks (`genKey` null, `edited` false).
 * - A block without a saved version (new key) is left alone.
 */
export function reconcileEdits(previous: BlogDoc | null, next: BlogDoc): BlogDoc {
  if (previous === null) return next;
  const before = locate(previous);
  const beforeDays = new Map(
    previous.content.flatMap((d) =>
      d.attrs.genKey !== null ? [[d.attrs.genKey, d] as const] : [],
    ),
  );

  // Order of the generated blocks that exist in both documents.
  const seen = new Set<string>();
  const shared: { key: string; was: number }[] = [];
  for (const day of next.content) {
    for (const block of day.content) {
      const key = block.attrs.genKey;
      if (key === null || seen.has(key)) continue;
      seen.add(key);
      const old = before.get(key);
      if (old) shared.push({ key, was: old.order });
    }
  }
  const stable = longestIncreasingIndices(shared.map((s) => s.was));
  const moved = new Set(shared.filter((_, i) => !stable.has(i)).map((s) => s.key));

  const used = new Set<string>();
  const content = next.content.map((day): DaySectionNode => {
    let changed = false;
    const blocks = day.content.map((block): BlogBlock => {
      const key = block.attrs.genKey;
      if (key === null) return block;
      if (used.has(key)) {
        changed = true;
        return { ...block, attrs: { ...block.attrs, genKey: null, edited: false } } as BlogBlock;
      }
      used.add(key);
      const old = before.get(key);
      if (!old || block.attrs.edited) return block;
      if (moved.has(key) || signature(old.block) !== signature(block)) {
        changed = true;
        return { ...block, attrs: { ...block.attrs, edited: true } } as BlogBlock;
      }
      return block;
    });
    const dayKey = day.attrs.genKey;
    const oldDay = dayKey !== null ? beforeDays.get(dayKey) : undefined;
    const titleChanged = oldDay !== undefined && oldDay.attrs.title !== day.attrs.title;
    if (!changed && !(titleChanged && !day.attrs.edited)) return day;
    return {
      ...day,
      attrs: { ...day.attrs, edited: day.attrs.edited || titleChanged },
      content: blocks,
    };
  });
  return { type: 'doc', content };
}

export type Preserved = {
  /** Day numbers that have something the user wrote or changed. */
  days: number[];
  /** Blocks the user made or changed, in the whole document. */
  blocks: number;
};

/** What a regeneration kept: the days with the user's own or edited blocks (or an edited title). */
export function preservedParts(doc: BlogDoc): Preserved {
  const days: number[] = [];
  let blocks = 0;
  for (const day of doc.content) {
    const mine = day.content.filter((b) => b.attrs.genKey === null || b.attrs.edited).length;
    blocks += mine;
    if (mine > 0 || day.attrs.edited) days.push(day.attrs.day);
  }
  return { days, blocks };
}

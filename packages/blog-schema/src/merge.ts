import type { BlogBlock, BlogDoc, DaySectionNode } from './doc';

// 「重新生成不覆盖用户改过的内容」: regenerating a draft from the trip must never lose or overwrite
// what the user did. `mergeRegenerated(current, generated)` is the rule.
//
// A block is one of three things:
// - the user's own: `genKey` is null (the user inserted it);
// - generated and edited: `genKey` set and `edited` true (the user changed it);
// - generated and untouched: `genKey` set and `edited` false.
//
// The result:
// 1. The user's own blocks and the edited blocks stay exactly as they are, in place, even when the
//    new draft no longer has them (a photo that left the trip, a place that was merged).
// 2. An untouched generated block is replaced by its new version, matched by `genKey`, in place.
//    One the new draft no longer has is dropped.
// 3. A block the new draft has and the document does not (new photos, a new place) is added right
//    after the block that precedes it in the new draft (or at the start of the day when nothing
//    before it is in the document).
// 4. Days are matched by their day section's `genKey`. A day the user made is kept. A generated
//    day missing from the new draft keeps what the user added to it and loses the rest; a day
//    left empty and untouched disappears. New days are added; days are ordered by day number
//    (a tie keeps the current order, so the user's own day stays where it was).
// 5. A day's title and `collapsed` state: `collapsed` is always the current one; the title is the
//    current one when the day is `edited`, else the new one.
//
// What it cannot know: a generated block the user deleted comes back (deleting is not recorded).
// The editor must set `edited` on every change to a generated block, including moving it.

const isUntouched = (block: BlogBlock) => block.attrs.genKey !== null && !block.attrs.edited;

type Entry = { block: BlogBlock };

function mergeBlocks(current: BlogBlock[], generated: BlogBlock[]): BlogBlock[] {
  // Generated blocks by key, in order (a key can repeat in a broken draft; each is used once).
  const pending = new Map<string, BlogBlock[]>();
  for (const g of generated) {
    const key = g.attrs.genKey;
    if (key === null) continue;
    const list = pending.get(key) ?? [];
    list.push(g);
    pending.set(key, list);
  }
  const entryOf = new Map<BlogBlock, Entry>();
  const entries: Entry[] = [];
  const claim = (key: string): BlogBlock | undefined => pending.get(key)?.shift();

  for (const block of current) {
    const key = block.attrs.genKey;
    if (key === null) {
      entries.push({ block });
    } else if (!isUntouched(block)) {
      // Edited: keep, and the new draft's version of it is spoken for.
      const g = claim(key);
      const entry = { block };
      entries.push(entry);
      if (g) entryOf.set(g, entry);
    } else {
      const g = claim(key);
      if (!g) continue; // untouched and gone from the new draft
      const entry = { block: g };
      entries.push(entry);
      entryOf.set(g, entry);
    }
  }

  // New blocks go after the nearest preceding block of the new draft that is in the document.
  let anchor: Entry | null = null;
  for (const g of generated) {
    const known = entryOf.get(g);
    if (known) {
      anchor = known;
      continue;
    }
    // Still unclaimed (a generated block without a key can never be matched): it is new.
    const entry: Entry = { block: g };
    const at: number = anchor ? entries.indexOf(anchor) + 1 : 0;
    entries.splice(at, 0, entry);
    entryOf.set(g, entry);
    anchor = entry;
  }
  return entries.map((e) => e.block);
}

function mergeDay(current: DaySectionNode, generated: DaySectionNode): DaySectionNode {
  return {
    type: 'daySection',
    attrs: {
      genKey: generated.attrs.genKey,
      edited: current.attrs.edited,
      day: generated.attrs.day,
      title: current.attrs.edited ? current.attrs.title : generated.attrs.title,
      collapsed: current.attrs.collapsed,
    },
    content: mergeBlocks(current.content, generated.content),
  };
}

/** What stays of a generated day that the new draft no longer has: the user's blocks and edits. */
function keepUserPart(day: DaySectionNode): DaySectionNode | null {
  const content = day.content.filter((b) => !isUntouched(b));
  if (content.length === 0 && !day.attrs.edited) return null;
  return { ...day, content };
}

/**
 * Merges a freshly generated draft into the current document (rules above). Neither argument is
 * modified; untouched parts of the result are shared with them. The result always has at least
 * one day: when everything would disappear, the new draft is returned.
 */
export function mergeRegenerated(current: BlogDoc, generated: BlogDoc): BlogDoc {
  const generatedByKey = new Map<string, DaySectionNode>();
  for (const day of generated.content) {
    const key = day.attrs.genKey;
    if (key !== null && !generatedByKey.has(key)) generatedByKey.set(key, day);
  }

  const days: DaySectionNode[] = [];
  const used = new Set<DaySectionNode>();
  for (const day of current.content) {
    const key = day.attrs.genKey;
    if (key === null) {
      days.push(day);
      continue;
    }
    const match = generatedByKey.get(key);
    if (match && !used.has(match)) {
      used.add(match);
      days.push(mergeDay(day, match));
    } else {
      const kept = keepUserPart(day);
      if (kept) days.push(kept);
    }
  }
  for (const day of generated.content) {
    if (!used.has(day)) days.push(day);
  }

  // Stable sort by day number: the array order of equal days is the current document's.
  const ordered = days
    .map((day, index) => ({ day, index }))
    .sort((a, b) => a.day.attrs.day - b.day.attrs.day || a.index - b.index)
    .map((x) => x.day);
  return ordered.length > 0 ? { type: 'doc', content: ordered } : generated;
}

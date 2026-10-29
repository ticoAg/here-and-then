import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  daySection,
  longestIncreasingIndices,
  mergeRegenerated,
  paragraph,
  photo,
  poiCard,
  preservedParts,
  reconcileEdits,
  type BlogDoc,
} from '../src';
import { generatedDraft } from './fixtures';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('longestIncreasingIndices', () => {
  it('finds the elements that kept their order', () => {
    expect([...longestIncreasingIndices([0, 1, 2, 3])].sort()).toEqual([0, 1, 2, 3]);
    expect([...longestIncreasingIndices([])]).toEqual([]);
    // 3 moved to the front: the rest keep their order.
    expect(longestIncreasingIndices([3, 0, 1, 2])).toEqual(new Set([1, 2, 3]));
    // a swap moves one of the two
    expect(longestIncreasingIndices([1, 0, 2, 3]).size).toBe(3);
  });
});

describe('reconcileEdits', () => {
  it('leaves the first save alone', () => {
    const doc = generatedDraft();
    expect(reconcileEdits(null, doc)).toBe(doc);
  });

  it('changes nothing when nothing changed, and does not call the collapse an edit', () => {
    const before = generatedDraft();
    const after = clone(before);
    after.content[0]!.attrs.collapsed = true;
    const result = reconcileEdits(before, after);
    expect(result).toEqual(after);
    expect(result.content[0]!.attrs.edited).toBe(false);
  });

  it('marks a generated paragraph the user typed in', () => {
    const before = generatedDraft();
    const after = clone(before);
    const p = after.content[0]!.content[0]!;
    (p as { content?: unknown }).content = [{ type: 'text', text: 'Left town at eight.' }];
    const result = reconcileEdits(before, after);
    expect(result.content[0]!.content[0]!.attrs.edited).toBe(true);
    // Other blocks are untouched, also by identity.
    expect(result.content[1]).toBe(after.content[1]);
    expect(result.content[0]!.content[1]).toBe(after.content[0]!.content[1]);
  });

  it('marks a changed caption, but not a text with the same marks in another order', () => {
    const before = blogDoc([
      daySection(
        1,
        'D',
        [
          photo('p1', '', { genKey: 'd1:photo:p1' }),
          {
            type: 'paragraph',
            attrs: { genKey: 'd1:summary', edited: false },
            content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }, { type: 'italic' }] }],
          },
        ],
        { genKey: 'd1' },
      ),
    ]);
    const after = clone(before);
    (after.content[0]!.content[0] as ReturnType<typeof photo>).attrs.caption = 'A caption';
    (after.content[0]!.content[1] as { content: unknown }).content = [
      { type: 'text', text: 'x', marks: [{ type: 'italic' }, { type: 'bold' }] },
    ];
    const result = reconcileEdits(before, after);
    expect(result.content[0]!.content[0]!.attrs.edited).toBe(true);
    expect(result.content[0]!.content[1]!.attrs.edited).toBe(false);
  });

  it('marks a day whose title changed', () => {
    const before = generatedDraft();
    const after = clone(before);
    after.content[1]!.attrs.title = 'Litang, my favourite';
    const result = reconcileEdits(before, after);
    expect(result.content[1]!.attrs.edited).toBe(true);
    expect(result.content[0]!.attrs.edited).toBe(false);
  });

  it('does not mark a block when the user only inserted or removed others', () => {
    const before = generatedDraft();
    const after = clone(before);
    const day = after.content[0]!;
    day.content.splice(1, 0, paragraph('mine'));
    day.content.splice(3, 1); // the photo p1 is deleted
    const result = reconcileEdits(before, after);
    const flags = result.content[0]!.content.map((b) => [b.attrs.genKey, b.attrs.edited]);
    expect(flags.every(([, edited]) => edited === false)).toBe(true);
  });

  it('marks a block that moved', () => {
    const before = generatedDraft();
    const after = clone(before);
    const day = after.content[0]!;
    const [route] = day.content.splice(4, 1); // routeMap to the top
    day.content.unshift(route!);
    const result = reconcileEdits(before, after);
    expect(result.content[0]!.content[0]!.attrs).toMatchObject({
      genKey: 'd1:route',
      edited: true,
    });
    // The rest kept their order.
    expect(result.content[0]!.content.slice(1).every((b) => !b.attrs.edited)).toBe(true);
  });

  it("turns a pasted copy of a generated block into the user's own block", () => {
    const before = generatedDraft();
    const after = clone(before);
    const day = after.content[0]!;
    day.content.push(clone(day.content[1]!)); // a copy of the poi card
    const result = reconcileEdits(before, after);
    const copies = result.content[0]!.content.filter((b) => b.type === 'poiCard');
    expect(copies).toHaveLength(2);
    expect(copies[0]!.attrs.genKey).toBe('d1:poi:osm/node/100');
    expect(copies[1]!.attrs).toMatchObject({ genKey: null, edited: false });
  });

  it('keeps edited flags that are already set', () => {
    const before = generatedDraft();
    before.content[0]!.content[0]!.attrs.edited = true;
    const after = clone(before);
    expect(reconcileEdits(before, after).content[0]!.content[0]!.attrs.edited).toBe(true);
  });

  it('works with regeneration: edit, reconcile, regenerate keeps the edit', () => {
    const generated = generatedDraft();
    const typed = clone(generated);
    (typed.content[0]!.content[0] as { content?: unknown }).content = [
      { type: 'text', text: 'Mine' },
    ];
    // The poi card is edited too (the user toggled something on it).
    (typed.content[0]!.content[1] as ReturnType<typeof poiCard>).attrs.onSite = false;
    const saved = reconcileEdits(generated, typed);
    const merged = mergeRegenerated(saved, generatedDraft());
    expect(merged.content[0]!.content[0]).toEqual(saved.content[0]!.content[0]);
    expect(merged.content[0]!.content[1]).toEqual(saved.content[0]!.content[1]);
  });
});

describe('preservedParts', () => {
  it("lists the days with the user's own or edited blocks", () => {
    const doc = generatedDraft();
    expect(preservedParts(doc)).toEqual({ days: [], blocks: 0 });
    doc.content[1]!.content.push(paragraph('mine'));
    doc.content[0]!.attrs.edited = true;
    expect(preservedParts(doc)).toEqual({ days: [1, 2], blocks: 1 });
  });
});

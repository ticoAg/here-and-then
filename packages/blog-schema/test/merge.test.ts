import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  daySection,
  genKeys,
  heading,
  mergeRegenerated,
  noteQuote,
  paragraph,
  photo,
  poiCard,
  validateDoc,
  type BlogBlock,
  type BlogDoc,
  type DaySectionNode,
} from '../src';
import { generatedDraft } from './fixtures';

/** Marks a generated block as edited, the way the editor does when the user changes it. */
const edit = <T extends BlogBlock>(block: T, patch: Partial<T['attrs']> = {}): T => ({
  ...block,
  attrs: { ...block.attrs, ...patch, edited: true },
});
const keys = (day: DaySectionNode | undefined) => (day?.content ?? []).map((b) => b.attrs.genKey);
const text = (block: BlogBlock | undefined) =>
  block && 'content' in block
    ? (block.content ?? []).map((n) => (n.type === 'text' ? n.text : '\n')).join('')
    : '';

describe('mergeRegenerated', () => {
  it('returns the new draft when nothing was touched', () => {
    const merged = mergeRegenerated(generatedDraft(), generatedDraft());
    expect(merged).toEqual(generatedDraft());
  });

  it('replaces untouched blocks by the new version, in place', () => {
    const current = generatedDraft();
    const next = generatedDraft();
    (next.content[0]!.content[0] as BlogBlock) = paragraph('Left town at six.', {
      genKey: genKeys.summary(1),
    });
    const merged = mergeRegenerated(current, next);
    expect(text(merged.content[0]?.content[0])).toBe('Left town at six.');
    expect(keys(merged.content[0])).toEqual(keys(current.content[0]));
  });

  it('keeps an edited block, even when the new draft has a different version of it', () => {
    const current = generatedDraft();
    const mine = edit(paragraph('My own words about the morning.', { genKey: genKeys.summary(1) }));
    current.content[0]!.content[0] = mine;
    const next = generatedDraft();
    next.content[0]!.content[0] = paragraph('Machine words.', { genKey: genKeys.summary(1) });
    const merged = mergeRegenerated(current, next);
    expect(merged.content[0]?.content[0]).toBe(mine);
    // And it is not added a second time.
    expect(keys(merged.content[0]).filter((k) => k === genKeys.summary(1))).toHaveLength(1);
  });

  it("keeps the user's own blocks where the user put them", () => {
    const current = generatedDraft();
    const own = paragraph('A note to myself.');
    current.content[0]!.content.splice(2, 0, own);
    const merged = mergeRegenerated(current, generatedDraft());
    expect(merged.content[0]?.content[2]).toBe(own);
    expect(merged.content[0]?.content).toHaveLength(current.content[0]!.content.length);
  });

  it('keeps an edited block the new draft no longer has, and drops an untouched one', () => {
    const current = generatedDraft();
    const photoBlock = current.content[0]!.content[2]!;
    expect(photoBlock.type).toBe('photo');
    const edited = edit(photoBlock as ReturnType<typeof photo>, { caption: 'Sunrise' });
    current.content[0]!.content[2] = edited;
    const next = generatedDraft();
    next.content[0]!.content.splice(2, 1); // the photo left the trip
    next.content[0]!.content.splice(2, 1); // and so did the grid, which is untouched in current
    const merged = mergeRegenerated(current, next);
    expect(merged.content[0]?.content).toContain(edited);
    expect(keys(merged.content[0])).not.toContain(genKeys.photoGrid(1, 'p2'));
  });

  it('adds new blocks after the block before them in the new draft', () => {
    const current = generatedDraft();
    const next = generatedDraft();
    const added = photo('p9', '', { genKey: genKeys.photo(1, 'p9') });
    next.content[0]!.content.splice(3, 0, added); // after the first photo
    const merged = mergeRegenerated(current, next);
    expect(keys(merged.content[0])).toEqual([
      genKeys.summary(1),
      genKeys.poi(1, 'osm', 'node/100'),
      genKeys.photo(1, 'p1'),
      genKeys.photo(1, 'p9'),
      genKeys.photoGrid(1, 'p2'),
      genKeys.route(1),
    ]);
  });

  it("places several new blocks in their new-draft order, also around the user's blocks", () => {
    const current = generatedDraft();
    const own = paragraph('Mine.');
    current.content[0]!.content.splice(1, 0, own);
    const next = generatedDraft();
    next.content[0]!.content.splice(
      1,
      0,
      paragraph('new a', { genKey: 'd1:x:a' }),
      paragraph('new b', { genKey: 'd1:x:b' }),
    );
    const merged = mergeRegenerated(current, next);
    const order = merged.content[0]!.content.map((b) => b.attrs.genKey ?? 'own');
    expect(order.slice(0, 4)).toEqual([genKeys.summary(1), 'd1:x:a', 'd1:x:b', 'own']);
  });

  it('puts a new block with nothing before it at the start of the day', () => {
    const current = generatedDraft();
    const next = generatedDraft();
    next.content[1]!.content.unshift(paragraph('new first', { genKey: 'd2:first' }));
    // The old first block of day 2 is the summary; the new block precedes it in the new draft.
    const merged = mergeRegenerated(current, next);
    expect(keys(merged.content[1])[0]).toBe('d2:first');
  });

  it('keeps the order the user gave to edited blocks', () => {
    const current = generatedDraft();
    const [a, b, c] = current.content[0]!.content;
    current.content[0]!.content = [edit(c!), edit(a!), b!, ...current.content[0]!.content.slice(3)];
    const merged = mergeRegenerated(current, generatedDraft());
    expect(keys(merged.content[0]).slice(0, 3)).toEqual([
      c!.attrs.genKey,
      a!.attrs.genKey,
      b!.attrs.genKey,
    ]);
  });

  describe('days', () => {
    it('keeps the title and collapsed state the user set', () => {
      const current = generatedDraft();
      current.content[0] = {
        ...current.content[0]!,
        attrs: { ...current.content[0]!.attrs, title: 'My title', edited: true, collapsed: true },
      };
      current.content[1] = {
        ...current.content[1]!,
        attrs: { ...current.content[1]!.attrs, collapsed: true },
      };
      const next = generatedDraft();
      next.content[0]!.attrs.title = 'New generated title';
      next.content[1]!.attrs.title = 'New generated title 2';
      const merged = mergeRegenerated(current, next);
      expect(merged.content[0]?.attrs).toMatchObject({
        title: 'My title',
        collapsed: true,
        edited: true,
      });
      expect(merged.content[1]?.attrs).toMatchObject({
        title: 'New generated title 2',
        collapsed: true,
      });
    });

    it('keeps a day the user made, and orders by day number with ties keeping the current order', () => {
      const current = generatedDraft();
      const ownDay = daySection(2, 'My detour', [paragraph('Not generated.')]);
      current.content.splice(1, 0, ownDay); // between day 1 and the generated day 2
      const merged = mergeRegenerated(current, generatedDraft());
      expect(merged.content.map((d) => d.attrs.title)).toEqual([
        'Chengdu to Xinduqiao',
        'My detour',
        'Litang',
      ]);
    });

    it('adds new days in day order', () => {
      const current = generatedDraft();
      const next = generatedDraft();
      next.content.push(daySection(3, 'Daocheng', [], { genKey: genKeys.day(3) }));
      next.content.unshift(daySection(0 + 1, 'ignored duplicate', [], { genKey: 'd1b' }));
      const merged = mergeRegenerated(current, next);
      expect(merged.content.map((d) => d.attrs.genKey)).toEqual(['d1', 'd1b', 'd2', 'd3']);
    });

    it('drops a generated day that left the draft, but keeps what the user wrote in it', () => {
      const current = generatedDraft();
      const mine = edit(current.content[1]!.content[0]!);
      current.content[1]!.content[0] = mine;
      const next = generatedDraft();
      next.content.pop(); // day 2 is gone
      const merged = mergeRegenerated(current, next);
      expect(merged.content).toHaveLength(2);
      expect(merged.content[1]?.content).toEqual([mine]);
      expect(merged.content[1]?.attrs.day).toBe(2);
    });

    it('drops a generated day that left the draft and has nothing of the user in it', () => {
      const next = generatedDraft();
      next.content.pop();
      const merged = mergeRegenerated(generatedDraft(), next);
      expect(merged.content.map((d) => d.attrs.genKey)).toEqual(['d1']);
    });

    it('keeps an empty day whose title the user changed', () => {
      const current = generatedDraft();
      current.content[1] = {
        ...current.content[1]!,
        attrs: { ...current.content[1]!.attrs, title: 'Rest day', edited: true },
        content: [],
      };
      const next = generatedDraft();
      next.content.pop();
      const merged = mergeRegenerated(current, next);
      expect(merged.content[1]?.attrs.title).toBe('Rest day');
    });

    it('never returns a document without days', () => {
      const current = blogDoc([daySection(1, '', [], { genKey: 'd1' })]);
      const next = blogDoc([daySection(1, 'Fresh', [], { genKey: 'd9' })]);
      expect(mergeRegenerated(current, next).content.length).toBeGreaterThan(0);
    });
  });

  describe('never loses what the user wrote', () => {
    const allText = (doc: BlogDoc) =>
      doc.content
        .flatMap((d) => d.content)
        .map((b) =>
          b.type === 'noteQuote'
            ? b.attrs.text
            : b.type === 'photo'
              ? b.attrs.caption
              : 'content' in b
                ? text(b)
                : '',
        )
        .join('|');

    it('keeps every edited and every own text across repeated regenerations', () => {
      let current = generatedDraft();
      current.content[0]!.content[0] = edit(
        paragraph('Edited intro.', { genKey: genKeys.summary(1) }),
      );
      current.content[0]!.content.push(heading('My heading'), paragraph('My closing words.'));
      current.content[1]!.content[2] = edit(
        noteQuote(
          { text: 'My corrected quote.', kind: 'voice' },
          { genKey: genKeys.note(2, 'n1') },
        ),
      );
      const wanted = ['Edited intro.', 'My heading', 'My closing words.', 'My corrected quote.'];
      for (let i = 0; i < 3; i++) {
        const next = generatedDraft();
        next.content[0]!.content.shift(); // the generator no longer writes an intro
        next.content[1]!.content.pop();
        current = mergeRegenerated(current, next);
        const joined = allText(current);
        for (const w of wanted) expect(joined).toContain(w);
      }
    });

    it('is idempotent: merging the same draft again changes nothing', () => {
      const current = generatedDraft();
      current.content[0]!.content[0] = edit(paragraph('Mine.', { genKey: genKeys.summary(1) }));
      const once = mergeRegenerated(current, generatedDraft());
      expect(mergeRegenerated(once, generatedDraft())).toEqual(once);
    });

    it('does not modify its arguments and returns a valid document', () => {
      const current = generatedDraft();
      current.content[0]!.content.push(paragraph('Mine.'));
      const before = JSON.stringify(current);
      const next = generatedDraft();
      const nextBefore = JSON.stringify(next);
      const merged = mergeRegenerated(current, next);
      expect(JSON.stringify(current)).toBe(before);
      expect(JSON.stringify(next)).toBe(nextBefore);
      expect(validateDoc(merged).ok).toBe(true);
    });
  });

  it('copes with a repeated key in the new draft (a place visited twice)', () => {
    const a = poiCard(
      { provider: 'osm', providerId: 'node/1', name: 'Cafe', lat: 1, lng: 1 },
      { genKey: genKeys.poi(1, 'osm', 'node/1') },
    );
    const draft = () =>
      blogDoc([
        daySection(1, '', [a, paragraph('between', { genKey: 'd1:b' }), a], { genKey: 'd1' }),
      ]);
    const once = mergeRegenerated(draft(), draft());
    expect(once.content[0]?.content).toHaveLength(3);
    expect(mergeRegenerated(once, draft())).toEqual(once);
  });
});

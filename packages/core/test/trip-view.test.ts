import { describe, expect, it } from 'vitest';
import {
  buildEventCards,
  buildTimelineRows,
  groupByDay,
  isTravelModeForgotten,
  tripDays,
  type ViewEvent,
  type ViewNote,
  type ViewPhoto,
} from '../src';

const H = 3_600_000;
const START = Date.UTC(2026, 9, 26, 0, 0, 0);

const event = (id: string, orderIndex: number, day = 1): ViewEvent => ({
  id,
  poiId: null,
  startAt: START,
  endAt: START,
  center: null,
  orderIndex,
  day,
});
const photo = (id: string, hours: number, eventId: string | null): ViewPhoto => ({
  id,
  takenAt: START + hours * H,
  eventId,
});
const note = (id: string, hours: number, extra: Partial<ViewNote> = {}): ViewNote => ({
  id,
  kind: 'text',
  createdAt: START + hours * H,
  body: null,
  transcript: null,
  checkIn: false,
  onSite: false,
  eventId: 'e1',
  ...extra,
});

describe('buildEventCards', () => {
  it('numbers cards by route order and counts what each event holds', () => {
    const cards = buildEventCards(
      [event('e2', 1), event('e1', 0)],
      [photo('a', 1, 'e1'), photo('b', 2, 'e1'), photo('c', 3, 'e1'), photo('d', 4, 'e2')],
      [
        note('n1', 1, { kind: 'voice', transcript: 'speech' }),
        note('n2', 2, { kind: 'video' }),
        note('n3', 3, { body: '  风很大，\n湖是奶蓝色的 ' }),
        note('n4', 4, { checkIn: true, onSite: true }),
        note('n5', 5, { checkIn: true, onSite: false, eventId: 'e2' }),
      ],
      2,
    );
    expect(cards.map((c) => c.number)).toEqual([1, 2]);
    const first = cards[0]!;
    expect(first.photoCount).toBe(3);
    expect(first.thumbIds).toEqual(['a', 'b']);
    expect(first.voiceCount).toBe(1);
    expect(first.videoCount).toBe(1);
    expect(first.noteCount).toBe(2); // the text note and the check-in without text
    expect(first.checkInCount).toBe(1);
    expect(first.onSite).toBe(true);
    // The first note with text in time order is the voice transcript.
    expect(first.excerpt).toBe('speech');
    expect(cards[1]!.onSite).toBe(false);
    expect(cards[1]!.checkInCount).toBe(1);
  });

  it('shortens long excerpts and has none without text', () => {
    const long = 'x'.repeat(200);
    const [card] = buildEventCards([event('e1', 0)], [], [note('n1', 1, { body: long })]);
    expect([...card!.excerpt!]).toHaveLength(80);
    expect(card!.excerpt!.endsWith('…')).toBe(true);
    const [empty] = buildEventCards([event('e1', 0)], [], []);
    expect(empty!.excerpt).toBeNull();
  });
});

describe('tripDays and groupByDay', () => {
  it('lists every day of the trip, even without events', () => {
    expect(tripDays(START, START + 50 * H, [], 0)).toEqual([1, 2, 3]);
    expect(tripDays(START, START, [{ day: 4 }], 0)).toEqual([1, 2, 3, 4]);
  });

  it('groups by day, ascending, keeping order inside a day', () => {
    const groups = groupByDay([
      { day: 2, id: 'c' },
      { day: 1, id: 'a' },
      { day: 2, id: 'd' },
    ]);
    expect(groups.map((g) => [g.day, g.items.map((i) => i.id)])).toEqual([
      [1, ['a']],
      [2, ['c', 'd']],
    ]);
  });
});

describe('buildTimelineRows', () => {
  it('collapses photo runs of one event and keeps notes as their own rows', () => {
    const rows = buildTimelineRows(
      START,
      [photo('a', 1, 'e1'), photo('b', 2, 'e1'), photo('c', 4, 'e1'), photo('d', 5, 'e2')],
      [note('n1', 3)],
      0,
    );
    expect(rows.map((r) => (r.type === 'photos' ? r.photoIds.join('') : r.note.id))).toEqual([
      'ab',
      'n1',
      'c',
      'd',
    ]);
  });

  it('starts a new photo row on a new day and ignores photos without a time', () => {
    const rows = buildTimelineRows(
      START,
      [photo('a', 23, 'e1'), photo('b', 25, 'e1'), { id: 'x', takenAt: null, eventId: null }],
      [],
      0,
    );
    expect(rows.map((r) => [r.day, r.type === 'photos' ? r.photoIds : []])).toEqual([
      [1, ['a']],
      [2, ['b']],
    ]);
  });
});

describe('isTravelModeForgotten', () => {
  it('needs more than 24 hours without a record', () => {
    expect(isTravelModeForgotten(START, START + 24 * H)).toBe(false);
    expect(isTravelModeForgotten(START, START + 24 * H + 1)).toBe(true);
  });
});

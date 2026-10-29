import { describe, expect, it } from 'vitest';
import { SYNC_BLOG_PLACE_NAME_MAX, SYNC_BLOG_TITLE_MAX } from '@hereandthen/core';
import {
  BLOG_LIMITS,
  blogDoc,
  buildBlogDraft,
  clipText,
  collectPhotoIds,
  daySection,
  fitDocToLimits,
  paragraph,
  photo,
  validateDoc,
  type DraftEvent,
  type DraftInput,
  type DraftNote,
  type DraftPhoto,
} from '../src';

// The generator must never make a document `validateDoc` rejects: a long trip, a huge note or a
// long name gives a shorter or clipped draft, not a blog nobody can open.

const DAY = 86_400_000;

const labels: DraftInput['labels'] = {
  dayTitle: ({ day, from }) => `Day ${day} ${from ?? ''}`,
  daySummary: () => 's',
  unnamedPlace: () => 'Somewhere',
};

const event = (i: number, day: number, name: string): DraftEvent => ({
  id: `e${i}`,
  poiId: `p${i}`,
  place: {
    provider: 'osm',
    providerId: `node/${i}`,
    names: { en: name },
    kind: null,
    lat: 30 + (i % 50) * 0.01,
    lng: 100,
  },
  startAt: day * DAY + i,
  endAt: day * DAY + i + 1,
  center: { lat: 30, lng: 100 },
  orderIndex: i,
  day,
});

const photoOf = (i: number, eventId: string): DraftPhoto => ({
  id: `ph${i}`,
  takenAt: i,
  lat: null,
  lng: null,
  positionCorrected: false,
  headingDeg: null,
  eventId,
  poiId: null,
  placeName: null,
});

const input = (over: Partial<DraftInput>): DraftInput => ({
  trip: { name: 'T', startAt: 0, endAt: 0, offsetMin: 0, distanceM: null },
  events: [],
  photos: [],
  notes: [],
  language: 'en',
  labels,
  ...over,
});

describe('generated drafts stay inside the validateDoc limits', () => {
  it('clamps the days of a very long trip', () => {
    const draft = buildBlogDraft(
      input({
        trip: { name: 'Long', startAt: 0, endAt: 400 * DAY, offsetMin: 0, distanceM: null },
        events: [event(0, 1, 'a'), event(1, 250, 'b')],
      }),
    );
    expect(draft.doc.content).toHaveLength(BLOG_LIMITS.maxDays);
    expect(draft.stats.days).toBe(BLOG_LIMITS.maxDays);
    expect(validateDoc(draft.doc).ok).toBe(true);
    // The event of day 250 lands on the last day.
    expect(
      draft.doc.content[BLOG_LIMITS.maxDays - 1]!.content.some((b) => b.type === 'poiCard'),
    ).toBe(true);
  });

  it('cuts the blocks of a day and the blocks of the whole blog', () => {
    const events = Array.from({ length: 450 }, (_, i) => event(i, 1, `Place ${i}`));
    const draft = buildBlogDraft(input({ events }));
    expect(draft.doc.content[0]!.content.length).toBeLessThanOrEqual(BLOG_LIMITS.maxBlocksPerDay);
    expect(validateDoc(draft.doc).ok).toBe(true);

    const many = Array.from({ length: 100 }, (_, d) =>
      Array.from({ length: 60 }, (_, k) => event(d * 60 + k, d + 1, `P${d}-${k}`)),
    ).flat();
    const big = buildBlogDraft(
      input({
        trip: { name: 'Big', startAt: 0, endAt: 99 * DAY, offsetMin: 0, distanceM: null },
        events: many,
      }),
    );
    expect(validateDoc(big.doc).ok).toBe(true);
  });

  it('cites at most maxCitedPhotos distinct photos and keeps something of every day', () => {
    const events: DraftEvent[] = [];
    const photos: DraftPhoto[] = [];
    for (let d = 1; d <= 60; d++) {
      events.push(event(d, d, `P${d}`));
      for (let k = 0; k < 20; k++) photos.push(photoOf(d * 100 + k, `e${d}`));
    }
    const draft = buildBlogDraft(
      input({
        trip: { name: 'Photos', startAt: 0, endAt: 59 * DAY, offsetMin: 0, distanceM: null },
        events,
        photos,
      }),
    );
    const ids = collectPhotoIds(draft.doc);
    expect(ids.length).toBeLessThanOrEqual(BLOG_LIMITS.maxCitedPhotos);
    expect(ids.length).toBeGreaterThan(100);
    expect(draft.stats.photos).toBe(ids.length);
    expect(validateDoc(draft.doc).ok).toBe(true);
    const lastDay = draft.doc.content[59]!;
    expect(lastDay.content.some((b) => b.type === 'photo' || b.type === 'photoGrid')).toBe(true);
  });

  it('clips names, titles and quotes to the limits', () => {
    const long = 'n'.repeat(500);
    const note: DraftNote = {
      id: 'n1',
      kind: 'text',
      text: 'q'.repeat(9000),
      createdAt: 1,
      lat: null,
      lng: null,
      eventId: 'e0',
      checkIn: false,
      onSite: false,
    };
    const draft = buildBlogDraft(
      input({
        trip: { name: 't'.repeat(500), startAt: 0, endAt: 0, offsetMin: 0, distanceM: null },
        events: [event(0, 1, long), event(1, 1, long + '2')],
        notes: [note],
        labels: {
          ...labels,
          dayTitle: () => 'd'.repeat(300),
          daySummary: () => 's'.repeat(30_000),
        },
      }),
    );
    expect(draft.title.length).toBe(SYNC_BLOG_TITLE_MAX);
    expect(draft.tripSummary.originName!.length).toBeLessThanOrEqual(SYNC_BLOG_PLACE_NAME_MAX);
    expect(draft.tripSummary.destinationName!.length).toBeLessThanOrEqual(SYNC_BLOG_PLACE_NAME_MAX);
    expect(draft.doc.content[0]!.attrs.title.length).toBe(BLOG_LIMITS.maxDayTitle);
    expect(validateDoc(draft.doc).ok).toBe(true);
  });

  it('drops blocks from the end when the notes are too heavy for the size limit', () => {
    const events = [event(0, 1, 'A')];
    const notes: DraftNote[] = Array.from({ length: 200 }, (_, i) => ({
      id: `n${i}`,
      kind: 'text' as const,
      text: '字'.repeat(3000),
      createdAt: i,
      lat: null,
      lng: null,
      eventId: 'e0',
      checkIn: false,
      onSite: false,
    }));
    const draft = buildBlogDraft(input({ events, notes }));
    expect(validateDoc(draft.doc).ok).toBe(true);
    expect(draft.doc.content[0]!.content.length).toBeGreaterThan(5);
    expect(draft.doc.content[0]!.content.length).toBeLessThan(200);
  });
});

describe('clipText and fitDocToLimits', () => {
  it('does not split a surrogate pair', () => {
    expect(clipText('ab😀', 3)).toBe('ab');
    expect(clipText('ab😀', 4)).toBe('ab😀');
    expect(clipText('abc', 10)).toBe('abc');
  });

  it('leaves a valid document and a document that is invalid for another reason alone', () => {
    const ok = blogDoc([daySection(1, 'x', [paragraph('hi')])]);
    expect(fitDocToLimits(ok)).toBe(ok);
    const bad = blogDoc([daySection(1, 'x', [photo('has space', '')])]);
    expect(fitDocToLimits(bad)).toBe(bad);
  });
});

describe('validateDoc: cited photos', () => {
  const photos = (n: number) =>
    blogDoc([
      daySection(
        1,
        '',
        Array.from({ length: n }, (_, i) => photo(`p${i}`)),
      ),
    ]);

  it('accepts maxCitedPhotos distinct photos and refuses one more', () => {
    expect(validateDoc(photos(BLOG_LIMITS.maxCitedPhotos)).ok).toBe(true);
    const over = validateDoc(photos(BLOG_LIMITS.maxCitedPhotos + 1));
    expect(over.ok).toBe(false);
    expect(!over.ok && over.error).toMatch(/too many photos/);
  });

  it('counts a photo cited twice once', () => {
    const doc = blogDoc([
      daySection(
        1,
        '',
        Array.from({ length: BLOG_LIMITS.maxCitedPhotos + 5 }, (_, i) =>
          photo(`p${i % BLOG_LIMITS.maxCitedPhotos}`),
        ),
      ),
    ]);
    expect(validateDoc(doc).ok).toBe(true);
  });
});

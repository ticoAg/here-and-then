import { buildTripRoute, type RouteEvent } from '@hereandthen/core';
import { buildBlogDraft, type BlogDraft, type DraftLabels } from '@hereandthen/blog-schema';
import {
  listPrivacyZonesQuery,
  loadBlogSource,
  toPrivacyZone,
  trackPointsQuery,
} from '@hereandthen/db';

import { db } from '@/db';
import { formatCoarseCoords } from '@/features/timeline/format';
import { deviceOffsetMin } from '@/features/trips/format';
import { i18n } from '@/i18n';
import { tCount } from '@/i18n/count';

// The blog draft of a trip: the rows of the trip's database (`loadBlogSource`) go through the
// generator of blog-schema (`buildBlogDraft`), with the sentences worded by the `blog` namespace.

/** The generator's sentences in the UI language. */
export function draftLabels(): DraftLabels {
  const t = i18n.getFixedT(null, 'blog');
  const tTimeline = i18n.getFixedT(null, 'timeline');
  const sentence = (key: string, values: Record<string, unknown> = {}) => t(key, values);
  return {
    dayTitle: ({ day, from, to }) => {
      if (from === null) return t('draft.dayTitleNone', { day });
      if (to === null) return t('draft.dayTitleOne', { day, from });
      return t('draft.dayTitle', { day, from, to });
    },
    daySummary: ({ places, photoCount, noteCount }) => {
      const parts: string[] = [];
      if (places.length >= 3) {
        parts.push(
          sentence('draft.routeVia', {
            first: places[0],
            middle: places.slice(1, -1).join(t('draft.listSeparator')),
            last: places[places.length - 1],
          }),
        );
      } else if (places.length === 2) {
        parts.push(sentence('draft.routeTo', { first: places[0], last: places[1] }));
      } else if (places.length === 1) {
        parts.push(sentence('draft.stay', { place: places[0] }));
      }
      if (photoCount > 0) parts.push(tCount(t, 'draft.photos', photoCount));
      if (noteCount > 0) parts.push(tCount(t, 'draft.notes', noteCount));
      return parts.join(t('draft.sentenceSeparator'));
    },
    unnamedPlace: ({ lat, lng }) =>
      t('draft.nearby', { coords: formatCoarseCoords(tTimeline, lat, lng) }),
  };
}

/**
 * The draft of a trip right now, or null when the trip does not exist. Reads the database and
 * does no writing.
 */
export function generateDraft(tripId: string): BlogDraft | null {
  const source = loadBlogSource(db, tripId);
  if (!source) return null;
  const offsetMin = deviceOffsetMin(source.trip.startAt ?? Date.now());

  // The length of the route: the recorded track, else the lines between the events.
  const routeEvents: RouteEvent[] = source.events.map((e) => ({
    orderIndex: e.orderIndex,
    day: e.day,
    center: e.center,
  }));
  const distanceM =
    source.trip.startAt === null
      ? null
      : buildTripRoute({
          tripStartMs: source.trip.startAt,
          events: routeEvents,
          track: trackPointsQuery(db, tripId)
            .all()
            .map((p) => ({ t: p.t, lat: p.lat, lng: p.lng, accuracyM: p.accuracy })),
          options: { deviceOffsetMinAt: deviceOffsetMin },
        }).distanceM;

  return buildBlogDraft({
    trip: {
      name: source.trip.name,
      startAt: source.trip.startAt,
      endAt: source.trip.endAt,
      offsetMin,
      distanceM: distanceM !== null && distanceM > 0 ? distanceM : null,
    },
    events: source.events,
    photos: source.photos,
    notes: source.notes,
    language: i18n.language,
    labels: draftLabels(),
    // Places inside a privacy zone keep their cards but are not named in the generated text.
    zones: listPrivacyZonesQuery(db).all().map(toPrivacyZone),
  });
}

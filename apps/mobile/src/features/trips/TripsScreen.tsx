import Ionicons from '@expo/vector-icons/Ionicons';
import { tripDayNumber } from '@hereandthen/core';
import { tripEventsQuery, tripSummariesQuery, type Trip } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { formatPlace } from '@/features/timeline/format';
import { routes } from '@/navigation/routes';
import type { SourceKind } from '@/platform/media-index';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { PrimaryButton } from '@/ui/Buttons';
import { colors, radii, spacing, text } from '@/ui/theme';

import { useActiveTrip } from './active-trip';
import { formatDateRange, formatKm, deviceOffsetMin } from './format';
import {
  useFocusTick,
  useForgottenTravelMode,
  useNow,
  useTripCounts,
  useTripRoute,
  useTripSuggestion,
} from './hooks';
import { MiniRoute, type MiniPlace } from './MiniRoute';
import { pickPoiName } from './poi-name';
import { setSuggestionHandoff } from './suggestion-handoff';
import { Thumb } from './Thumb';
import { dismissSuggestion, endTrip } from './trip-actions';
import { i18n } from '@/i18n';

/** Large number that no real timestamp reaches: the open end of a trip in progress. */
const OPEN_END = Number.MAX_SAFE_INTEGER;

/**
 * 15 旅程: the trip in progress with its miniature route and counts, a suggestion found in the
 * album, and the past trips.
 */
export function TripsScreen() {
  const { t } = useTranslation('trips');
  const { t: tTimeline } = useTranslation('timeline');
  const insets = useSafeAreaInsets();
  const tick = useFocusTick();
  const active = useActiveTrip();
  const { data: summaries } = useLiveQuery(tripSummariesQuery(db), [tick]);

  const past = useMemo(() => summaries.filter((s) => s.status !== 'active'), [summaries]);
  const ranges = useMemo(
    () =>
      summaries.flatMap((s) =>
        s.startAt == null ? [] : [{ startMs: s.startAt, endMs: s.endAt ?? OPEN_END }],
      ),
    [summaries],
  );
  const { suggestion, samples } = useTripSuggestion(ranges, tick);

  const createFromSuggestion = () => {
    if (!suggestion) return;
    const range = formatDateRange(t, suggestion.startMs, suggestion.endMs);
    const name =
      suggestion.place.kind === 'name'
        ? suggestion.place.name
        : t('suggest.defaultName', { range });
    setSuggestionHandoff({
      key: suggestion.key,
      startAt: suggestion.startMs,
      endAt: suggestion.endMs,
      name,
    });
    router.push(
      routes.newTrip({ mode: 'backfill', start: suggestion.startMs, end: suggestion.endMs }),
    );
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text accessibilityRole="header" style={text.screenTitle}>
          {t('title')}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(routes.newTrip())}
          style={styles.newButton}
        >
          <Ionicons name="add" size={18} color={colors.ink} />
          <Text style={styles.newButtonText}>{t('newTrip')}</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {active ? (
          <ActiveTripSection trip={active} tick={tick} />
        ) : (
          <Card style={styles.idle}>
            <Text style={text.cardTitle}>{t('idle.title')}</Text>
            <Text style={text.body}>{t('idle.body')}</Text>
            <PrimaryButton label={t('idle.action')} onPress={() => router.push(routes.newTrip())} />
          </Card>
        )}

        {suggestion ? (
          <View accessibilityLabel={t('suggest.label')} style={styles.suggest}>
            <View style={{ gap: 2 }}>
              <Text style={styles.suggestTitle}>{t('suggest.title')}</Text>
              <Text style={text.caption}>
                <Trans
                  t={t}
                  i18nKey={
                    formatPlace(tTimeline, suggestion.place)
                      ? 'suggest.summary'
                      : 'suggest.summaryNoPlace'
                  }
                  values={{
                    range: formatDateRange(t, suggestion.startMs, suggestion.endMs),
                    place: formatPlace(tTimeline, suggestion.place) ?? '',
                    photos: formatNumber(suggestion.photoCount),
                    places: formatNumber(suggestion.placeCount),
                  }}
                  components={{ num: <MonoText style={styles.inlineNumber} /> }}
                />
              </Text>
            </View>
            <View style={styles.suggestThumbs}>
              {samples.map((photo) => (
                <Thumb
                  key={`${photo.sourceKind}|${photo.sourceId}`}
                  photo={photo}
                  style={styles.suggestThumb}
                />
              ))}
            </View>
            <View style={styles.suggestActions}>
              <Pressable
                accessibilityRole="button"
                onPress={createFromSuggestion}
                style={styles.createButton}
              >
                <Text style={styles.createText}>{t('suggest.create')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => dismissSuggestion(suggestion)}
                style={styles.dismissButton}
              >
                <Text style={styles.dismissText}>{t('suggest.dismiss')}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <View style={styles.pastHeader}>
          <Text style={text.label}>{t('past.title')}</Text>
          <Pressable
            accessibilityRole="link"
            hitSlop={8}
            onPress={() => router.push(routes.newTrip({ mode: 'backfill' }))}
          >
            <Text style={styles.link}>{t('past.backfill')}</Text>
          </Pressable>
        </View>
        {past.length === 0 ? (
          <Text style={[text.body, styles.pastEmpty]}>{t('past.empty')}</Text>
        ) : (
          past.map((trip) => <PastTripRow key={trip.id} trip={trip} />)
        )}
      </ScrollView>
    </View>
  );
}

function ActiveTripSection({ trip, tick }: { trip: Trip; tick: number }) {
  const { t } = useTranslation('trips');
  const now = useNow();
  const counts = useTripCounts(trip.id);
  const { data: eventRows } = useLiveQuery(tripEventsQuery(db, trip.id), [trip.id]);
  const routeEvents = useMemo(
    () =>
      eventRows.map((e) => ({
        orderIndex: e.orderIndex,
        day: e.day,
        center:
          e.centerLat != null && e.centerLng != null
            ? { lat: e.centerLat, lng: e.centerLng }
            : null,
      })),
    [eventRows],
  );
  const route = useTripRoute(trip, routeEvents, tick);
  const places = useMemo<MiniPlace[]>(
    () =>
      eventRows.flatMap((e) =>
        e.centerLat != null && e.centerLng != null
          ? [{ lat: e.centerLat, lng: e.centerLng, name: pickPoiName(e.poiNames, i18n.language) }]
          : [],
      ),
    [eventRows],
  );
  const day = trip.startAt == null ? 1 : tripDayNumber(trip.startAt, now);
  const lastDay = route.segments.reduce((m, s) => Math.max(m, s.day), day);
  const { forgotten, lastActivityAt } = useForgottenTravelMode(trip, tick);

  const confirmEnd = () =>
    Alert.alert(t('forgotten.confirmTitle'), t('forgotten.confirmMessage', { name: trip.name }), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('forgotten.end'),
        onPress: () => void endTrip(trip.id, lastActivityAt ?? undefined),
      },
    ]);

  return (
    <>
      {forgotten ? (
        <Notice tone="warn" action={{ label: t('forgotten.end'), onPress: confirmEnd }}>
          {t('forgotten.message', { name: trip.name })}
        </Notice>
      ) : null}
      <View accessibilityLabel={t('active.label')} style={styles.activeCard}>
        <View style={styles.activeTop}>
          <View style={styles.badge}>
            <View style={styles.badgeDot} />
            <Text style={styles.badgeText}>{t('active.badge')}</Text>
          </View>
          <MonoText style={styles.dayText}>{t('active.day', { n: day })}</MonoText>
        </View>
        <Text numberOfLines={2} style={styles.activeName}>
          {trip.name}
        </Text>
        <MiniRoute
          segments={route.segments}
          places={places}
          lastDay={lastDay}
          empty={t('active.noRoute')}
        />
        <View style={styles.stats}>
          <Stat value={formatNumber(counts.photos)} label={t('active.photos')} />
          <Stat value={formatNumber(counts.notes)} label={t('active.records')} />
          <Stat value={formatNumber(counts.events)} label={t('active.places')} />
          <Stat value={formatKm(route.distanceM)} label={t('active.km')} />
        </View>
        <View style={styles.activeActions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(routes.newNote({ tripId: trip.id, from: 'trip' }))}
            style={styles.noteButton}
          >
            <Ionicons name="add" size={18} color={colors.ink} />
            <Text style={styles.noteButtonText}>{t('active.note')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(routes.trip(trip.id))}
            style={styles.openButton}
          >
            <Text style={styles.openButtonText}>{t('active.open')}</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <MonoText medium style={styles.statValue}>
        {value}
      </MonoText>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

type Summary = Awaited<ReturnType<typeof tripSummariesQuery>>[number];

function PastTripRow({ trip }: { trip: Summary }) {
  const { t } = useTranslation('trips');
  const dates =
    trip.startAt == null
      ? null
      : [
          formatDateRange(t, trip.startAt, trip.endAt ?? trip.startAt),
          tCount(
            t,
            'daysCount',
            tripDayNumber(trip.startAt, trip.endAt ?? trip.startAt, deviceOffsetMin(trip.startAt)),
          ),
        ].join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('past.open', { name: trip.name })}
      onPress={() => router.push(routes.trip(trip.id))}
      style={styles.pastRow}
    >
      {trip.coverSourceKind && trip.coverSourceId ? (
        <Thumb
          photo={{ sourceKind: trip.coverSourceKind as SourceKind, sourceId: trip.coverSourceId }}
          style={styles.cover}
        />
      ) : (
        <View style={[styles.cover, styles.coverEmpty]}>
          <Ionicons name="image-outline" size={22} color={colors.placeholder} />
        </View>
      )}
      <View style={styles.pastText}>
        <Text numberOfLines={1} style={styles.pastTitle}>
          {trip.name}
        </Text>
        {dates ? <Text style={text.caption}>{dates}</Text> : null}
        <View style={styles.pastMeta}>
          <MonoText style={styles.pastCount}>
            {t('past.counts', {
              photos: formatNumber(trip.photoCount),
              notes: formatNumber(trip.noteCount),
            })}
          </MonoText>
          <View style={styles.chip}>
            <Text style={styles.chipText}>{t(`visibility.${trip.defaultVisibility}`)}</Text>
          </View>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  header: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  newButton: {
    height: 36,
    paddingLeft: 10,
    paddingRight: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  newButtonText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 4, paddingBottom: 24, gap: 12 },
  idle: { gap: 10, padding: 16 },
  activeCard: { gap: 12, padding: 16, borderRadius: radii.hero, backgroundColor: colors.ink },
  activeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badgeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FB923C',
    borderWidth: 3,
    borderColor: 'rgba(251, 146, 60, 0.3)',
    boxSizing: 'content-box',
  },
  badgeText: { fontSize: 12, color: '#FDBA74' },
  dayText: { fontSize: 12, color: colors.border },
  activeName: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: colors.onInk },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { fontSize: 17, color: colors.onInk },
  statLabel: { fontSize: 11, color: colors.border },
  activeActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  noteButton: {
    flex: 1,
    height: 44,
    borderRadius: radii.tile,
    backgroundColor: colors.onInk,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  noteButtonText: { fontSize: 14, fontWeight: '700', color: colors.ink },
  openButton: {
    flex: 1,
    height: 44,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: '#5B635E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  openButtonText: { fontSize: 14, fontWeight: '500', color: colors.onInk },
  suggest: {
    gap: 10,
    padding: 14,
    borderRadius: radii.card,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
  },
  suggestTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  inlineNumber: { fontSize: 12, color: colors.muted },
  suggestThumbs: { flexDirection: 'row', gap: 4 },
  suggestThumb: { flex: 1, height: 56, borderRadius: radii.chip },
  suggestActions: { flexDirection: 'row', gap: 8 },
  createButton: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radii.inset,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  createText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  dismissButton: { height: 36, paddingHorizontal: 12, justifyContent: 'center' },
  dismissText: { fontSize: 13, color: colors.inkSoft },
  pastHeader: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  link: { fontSize: 13, color: colors.link },
  pastEmpty: { paddingVertical: 8 },
  pastRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  cover: { width: 64, height: 64, borderRadius: radii.tile },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  pastText: { flex: 1, minWidth: 0, gap: 3 },
  pastTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  pastMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pastCount: { fontSize: 12, color: colors.inkSoft },
  chip: {
    height: 20,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipText: { fontSize: 11, color: colors.inkSoft },
});

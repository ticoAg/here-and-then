import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  boxAround,
  buildEventCards,
  buildTimelineRows,
  DEFAULT_EVENT_OPTIONS,
  groupByDay,
  localDateParts,
  localDayStartMs,
  localParts,
  summarizePlace,
  tripDayNumber,
  tripDays,
  type EventCard,
  type ViewEvent,
  type ViewNote,
  type ViewPhoto,
} from '@hereandthen/core';
import {
  blogsOfTripQuery,
  tripByIdQuery,
  tripEventsQuery,
  tripNotesQuery,
  tripPhotosQuery,
  type Trip,
} from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { i18n } from '@/i18n';
import { tCount } from '@/i18n/count';
import { formatCoarseCoords, formatDayTitle } from '@/features/timeline/format';
import { routes, type TripViewMode } from '@/navigation/routes';
import {
  PhotoMap,
  type MapCameraTarget,
  type MapEventMarker,
  type MapPhoto,
  type MapRouteSegment,
} from '@/platform/photo-map';
import type { PhotoRef, SourceKind } from '@/platform/media-index';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing } from '@/ui/theme';

import { useActiveTrip } from './active-trip';
import { AddPhotosModal } from './AddPhotosModal';
import { deviceOffsetMin, formatClock, formatDuration, formatKm, formatShortDate } from './format';
import { useFocusTick, useNow, useTrackRecorderStatus, useTripRoute } from './hooks';
import { removeNotesFromTrip, removePhotosFromTrip } from './membership';
import { pickPoiName } from './poi-name';
import {
  EventCardView,
  TimelineRowView,
  type EventCardModel,
  type TimelineRowModel,
} from './TripRows';
import { ActiveTripExistsError, beginTracking, endTrip, resumeTrip } from './trip-actions';

const DAY_MS = 86_400_000;
const EMPTY_PHOTOS: MapPhoto[] = [];
const SHEET_SNAPS = ['42%', '90%'];
const SHEET_MIN = 0.42;

type DaySelection = number | 'all';

/** 17 旅程详情: the route on the map and the trip's events (or its flat timeline) below. */
export function TripDetailScreen({
  id,
  initialDay,
  initialView,
}: {
  id: string;
  initialDay: number | null;
  initialView: TripViewMode;
}) {
  const { t } = useTranslation('trip');
  const insets = useSafeAreaInsets();
  const { data, updatedAt } = useLiveQuery(tripByIdQuery(db, id), [id]);
  const trip = data[0];

  if (!trip) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top + 12 }]}>
        <BackButton />
        <Text style={styles.emptyText}>
          {updatedAt === undefined ? t('loading') : t('notFound')}
        </Text>
      </View>
    );
  }
  return <TripDetail key={trip.id} trip={trip} initialDay={initialDay} initialView={initialView} />;
}

function BackButton() {
  const { t } = useTranslation('trip');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('back')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace(routes.trips))}
      style={styles.round}
    >
      <Ionicons name="chevron-back" size={22} color={colors.ink} />
    </Pressable>
  );
}

function TripDetail({
  trip,
  initialDay,
  initialView,
}: {
  trip: Trip;
  initialDay: number | null;
  initialView: TripViewMode;
}) {
  const { t } = useTranslation('trip');
  const { t: tTimeline } = useTranslation('timeline');
  const { t: tBlog } = useTranslation('blog');
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const tick = useFocusTick();
  const now = useNow();
  const activeTrip = useActiveTrip();
  const active = trip.status === 'active';
  const language = i18n.language;
  const offset = deviceOffsetMin();

  const photos = useLiveQuery(tripPhotosQuery(db, trip.id), [trip.id]).data;
  const notes = useLiveQuery(tripNotesQuery(db, trip.id), [trip.id]).data;
  const eventRows = useLiveQuery(tripEventsQuery(db, trip.id), [trip.id]).data;
  // 生成游记 opens the trip's blog when it has one, else makes the draft (#28).
  const blogId = useLiveQuery(blogsOfTripQuery(db, trip.id), [trip.id]).data[0]?.id ?? null;

  const startMs = trip.startAt ?? photos.find((p) => p.takenAt != null)?.takenAt ?? now;
  const endOrNow = trip.endAt ?? now;
  const currentDay = tripDayNumber(startMs, endOrNow, offset);

  // ---- view models -------------------------------------------------------------------------
  const viewEvents = useMemo<ViewEvent[]>(
    () =>
      eventRows.map((e) => ({
        id: e.id,
        poiId: e.poiId,
        startAt: e.startAt,
        endAt: e.endAt,
        center:
          e.centerLat != null && e.centerLng != null
            ? { lat: e.centerLat, lng: e.centerLng }
            : null,
        orderIndex: e.orderIndex,
        day: e.day,
      })),
    [eventRows],
  );
  const viewPhotos = useMemo<ViewPhoto[]>(
    () => photos.map((p) => ({ id: p.id, takenAt: p.takenAt, eventId: p.eventId })),
    [photos],
  );
  const viewNotes = useMemo<ViewNote[]>(
    () =>
      notes.map((n) => ({
        id: n.id,
        kind: n.kind,
        createdAt: n.createdAt,
        body: n.body,
        transcript: n.transcript,
        checkIn: n.checkIn,
        onSite: n.onSite,
        eventId: n.eventId,
      })),
    [notes],
  );
  const cards = useMemo(
    () => buildEventCards(viewEvents, viewPhotos, viewNotes, 4),
    [viewEvents, viewPhotos, viewNotes],
  );
  const route = useTripRoute(trip, viewEvents, tick);
  const refs = useMemo(() => {
    const map = new Map<string, PhotoRef>();
    for (const p of photos)
      map.set(p.id, { sourceKind: p.sourceKind as SourceKind, sourceId: p.sourceId });
    return map;
  }, [photos]);

  /** Title of every event: its place, a name a photo carries, or the coarse position. */
  const titles = useMemo(() => {
    const byEvent = new Map<string, typeof photos>();
    for (const p of photos) {
      if (!p.eventId) continue;
      const list = byEvent.get(p.eventId);
      if (list) list.push(p);
      else byEvent.set(p.eventId, [p]);
    }
    const out = new Map<string, string>();
    for (const e of eventRows) {
      const poi = pickPoiName(e.poiNames, language);
      if (poi) {
        out.set(e.id, poi);
        continue;
      }
      const place = summarizePlace(byEvent.get(e.id) ?? []);
      if (place.kind === 'name') out.set(e.id, place.name);
      else if (e.centerLat != null && e.centerLng != null) {
        out.set(
          e.id,
          t('event.nearby', { coords: formatCoarseCoords(tTimeline, e.centerLat, e.centerLng) }),
        );
      } else out.set(e.id, t('event.unknownPlace'));
    }
    return out;
  }, [eventRows, photos, language, t, tTimeline]);

  /** The wall-clock offset of an event: that of its first photo that has one. */
  const eventOffsets = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of photos) {
      if (p.eventId && p.takenOffsetMin != null && !out.has(p.eventId)) {
        out.set(p.eventId, p.takenOffsetMin);
      }
    }
    return out;
  }, [photos]);

  // ---- selection -----------------------------------------------------------------------------
  const days = useMemo(
    () => tripDays(startMs, endOrNow, viewEvents, offset),
    [startMs, endOrNow, viewEvents, offset],
  );
  const [selectedDay, setSelectedDay] = useState<DaySelection>(
    initialDay ?? (active ? currentDay : 'all'),
  );
  const [view, setView] = useState<TripViewMode>(initialView);
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ key: string; lat: number; lng: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const pickDay = (day: DaySelection) => {
    setSelectedDay(day);
    setSelectedEvent(null);
    setFocus(null);
  };

  const visibleCards = useMemo(
    () => (selectedDay === 'all' ? cards : cards.filter((c) => c.event.day === selectedDay)),
    [cards, selectedDay],
  );
  const lastOrder = cards.reduce((m, c) => Math.max(m, c.event.orderIndex), -1);
  const isCurrent = (c: EventCard) =>
    active &&
    c.event.orderIndex === lastOrder &&
    now - c.event.endAt <= DEFAULT_EVENT_OPTIONS.maxGapMs;

  // ---- map -----------------------------------------------------------------------------------
  const mapRoute = useMemo<MapRouteSegment[]>(
    () =>
      route.segments.map((s, i) => ({
        id: `${s.day}-${i}`,
        points: s.points,
        tone:
          selectedDay === 'all'
            ? active && s.day === currentDay
              ? 'active'
              : 'normal'
            : s.day === selectedDay
              ? 'active'
              : 'muted',
      })),
    [route, selectedDay, active, currentDay],
  );
  const markers = useMemo<MapEventMarker[]>(
    () =>
      visibleCards.flatMap((c) =>
        c.event.center
          ? [
              {
                id: c.event.id,
                lat: c.event.center.lat,
                lng: c.event.center.lng,
                number: c.number,
                tone: isCurrent(c) ? ('current' as const) : ('normal' as const),
                selected: c.event.id === selectedEvent,
              },
            ]
          : [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleCards, selectedEvent, now],
  );
  const fitBox = useMemo(() => {
    const points = [
      ...route.segments
        .filter((s) => selectedDay === 'all' || s.day === selectedDay)
        .flatMap((s) => s.points),
      ...markers,
    ];
    return boxAround(points);
  }, [route, selectedDay, markers]);
  const sheetMin = height * SHEET_MIN;
  const target = useMemo<MapCameraTarget | undefined>(() => {
    if (focus) return { key: focus.key, center: focus, zoom: 15 };
    if (!fitBox) return undefined;
    return {
      key: `${trip.id}:${selectedDay}:${route.segments.length > 0 ? 'route' : 'events'}`,
      bounds: fitBox,
      padding: { top: insets.top + 72, right: 48, bottom: sheetMin + 24, left: 48 },
    };
  }, [focus, fitBox, trip.id, selectedDay, route.segments.length, insets.top, sheetMin]);

  // ---- list ----------------------------------------------------------------------------------
  const scroll = useRef<React.ComponentRef<typeof BottomSheetScrollView>>(null);
  const sectionY = useRef(new Map<number, number>());
  const cardY = useRef(new Map<string, number>());

  const selectEvent = useCallback(
    (eventId: string, from: 'map' | 'list') => {
      setSelectedEvent(eventId);
      const card = cards.find((c) => c.event.id === eventId);
      if (card?.event.center) {
        setFocus({ key: `event:${eventId}:${Date.now()}`, ...card.event.center });
      }
      if (from === 'map' && card) {
        const y = (sectionY.current.get(card.event.day) ?? 0) + (cardY.current.get(eventId) ?? 0);
        scroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
      }
    },
    [cards],
  );

  const dayDate = (day: number) =>
    formatDayTitle(
      tTimeline,
      localParts(
        localDayStartMs(localDateParts(startMs, offset), offset) + (day - 1) * DAY_MS + DAY_MS / 2,
        offset,
      ),
    );

  const cardModels = useMemo<Map<string, EventCardModel>>(() => {
    const out = new Map<string, EventCardModel>();
    for (const c of visibleCards) {
      const row = eventRows.find((e) => e.id === c.event.id);
      const eventOffset = eventOffsets.get(c.event.id) ?? offset;
      const start = formatClock(c.event.startAt, eventOffset);
      const end = formatClock(c.event.endAt, eventOffset);
      const range = start === end ? start : t('event.stopTime', { start, end });
      const stats = [
        c.photoCount > 0 ? t('stats.photos', { n: c.photoCount }) : null,
        c.voiceCount > 0 ? t('stats.voice', { n: c.voiceCount }) : null,
        c.videoCount > 0 ? t('stats.video', { n: c.videoCount }) : null,
        c.noteCount > 0 ? t('stats.notes', { n: c.noteCount }) : null,
        c.checkInCount > 0 ? t('stats.checkIns', { n: c.checkInCount }) : null,
      ]
        .filter(Boolean)
        .join(' · ');
      out.set(c.event.id, {
        id: c.event.id,
        number: c.number,
        time: start,
        title: titles.get(c.event.id) ?? t('event.unknownPlace'),
        meta: row?.poiSubtitle ? `${range} · ${row.poiSubtitle}` : range,
        onSite: c.onSite,
        current: isCurrent(c),
        selected: c.event.id === selectedEvent,
        thumbs: c.thumbIds.flatMap((pid) => {
          const ref = refs.get(pid);
          return ref ? [{ id: pid, ref }] : [];
        }),
        photoCount: c.photoCount,
        stats,
        excerpt: c.excerpt,
        canAddNote: active,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleCards, eventRows, eventOffsets, titles, refs, selectedEvent, active, now, offset, t]);

  const eventGroups = useMemo(
    () => groupByDay(visibleCards.map((c) => ({ day: c.event.day, id: c.event.id }))),
    [visibleCards],
  );

  const timelineGroups = useMemo(() => {
    if (view !== 'timeline') return [];
    const rows = buildTimelineRows(startMs, viewPhotos, viewNotes, offset).filter(
      (r) => selectedDay === 'all' || r.day === selectedDay,
    );
    const noteById = new Map(notes.map((n) => [n.id, n]));
    return groupByDay(
      rows.map((r) => {
        const place = r.type === 'photos' ? r.eventId : r.note.eventId;
        const placeTitle = place ? (titles.get(place) ?? null) : null;
        if (r.type === 'photos') {
          const thumbs = r.photoIds.slice(0, 5).flatMap((pid) => {
            const ref = refs.get(pid);
            return ref ? [{ id: pid, ref }] : [];
          });
          const model: TimelineRowModel = {
            key: r.key,
            time: formatClock(r.at, offset),
            kind: 'photos',
            text: tCount(t, 'line.photos', r.photoIds.length),
            place: placeTitle,
            thumbs,
            moreCount: r.photoIds.length > 5 ? r.photoIds.length - 5 : undefined,
          };
          return { day: r.day, model };
        }
        const n = noteById.get(r.note.id)!;
        const text = r.note.body?.trim() || r.note.transcript?.trim() || '';
        const label = n.checkIn
          ? [n.onSite ? t('line.checkIn') : t('line.checkInOff'), text].filter(Boolean).join(' · ')
          : n.kind === 'voice'
            ? [t('line.voice', { duration: formatDuration(n.durationMs) }), text]
                .filter(Boolean)
                .join(' · ')
            : n.kind === 'video'
              ? t('line.video', { duration: formatDuration(n.durationMs) })
              : text
                ? `“${text}”`
                : t('line.noText');
        const model: TimelineRowModel = {
          key: r.key,
          time: formatClock(r.at, offset),
          kind: n.checkIn ? 'checkIn' : n.kind,
          text: label,
          place: placeTitle,
          onPress: () => router.push(routes.note(n.id)),
          onLongPress: () => confirmRemove('note', n.id),
        };
        return { day: r.day, model };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, startMs, viewPhotos, viewNotes, offset, selectedDay, notes, titles, refs, t]);

  // ---- actions -------------------------------------------------------------------------------
  const confirmRemove = (kind: 'photo' | 'note', itemId: string) =>
    Alert.alert(
      t(kind === 'photo' ? 'remove.photoTitle' : 'remove.noteTitle'),
      t('remove.message'),
      [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('remove.confirm'),
          style: 'destructive',
          onPress: () =>
            kind === 'photo'
              ? removePhotosFromTrip(trip.id, [itemId])
              : removeNotesFromTrip(trip.id, [itemId]),
        },
      ],
    );

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      if (!(e instanceof ActiveTripExistsError)) Alert.alert(t('error'));
    } finally {
      setBusy(false);
    }
  };

  const confirmEnd = () =>
    Alert.alert(t('endConfirm.title'), t('endConfirm.message'), [
      { text: t('common:cancel'), style: 'cancel' },
      { text: t('endConfirm.confirm'), onPress: () => void run(() => endTrip(trip.id)) },
    ]);

  const blockedByOther = !active && activeTrip != null && activeTrip.id !== trip.id;
  const trackStatus = useTrackRecorderStatus(trip, tick);
  const trackStopped =
    trackStatus != null && (trackStatus.interrupted || trackStatus.state === 'idle');

  // ---- header text ---------------------------------------------------------------------------
  const sub = [
    trip.endAt == null
      ? t('sub.ongoing', {
          start: formatShortDate(i18n.getFixedT(null, 'trips'), startMs, offset),
          day: currentDay,
        })
      : currentDay <= 1
        ? t('sub.singleDay', {
            start: formatShortDate(i18n.getFixedT(null, 'trips'), startMs, offset),
          })
        : t('sub.ended', {
            start: formatShortDate(i18n.getFixedT(null, 'trips'), startMs, offset),
            end: formatShortDate(i18n.getFixedT(null, 'trips'), trip.endAt, offset),
            days: currentDay,
          }),
    route.distanceM >= 100 ? t('sub.km', { km: formatKm(route.distanceM) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const empty = cards.length === 0 && photos.length === 0 && notes.length === 0;

  return (
    <GestureHandlerRootView style={styles.root}>
      <PhotoMap
        photos={EMPTY_PHOTOS}
        route={mapRoute}
        eventMarkers={markers}
        onSelectEvent={(eventId) => selectEvent(eventId, 'map')}
        cameraTarget={target}
        bottomInset={sheetMin}
      />
      <View style={[styles.overlay, { top: insets.top + 8 }]} pointerEvents="box-none">
        <BackButton />
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(blogId ? routes.blog(blogId) : routes.newBlog(trip.id))}
          style={styles.blog}
        >
          <Ionicons name="create-outline" size={18} color={colors.ink} />
          <Text style={styles.blogText}>{blogId ? tBlog('entry.open') : t('blog')}</Text>
        </Pressable>
      </View>

      <BottomSheet
        index={0}
        snapPoints={SHEET_SNAPS}
        enableDynamicSizing={false}
        backgroundStyle={styles.sheet}
        handleIndicatorStyle={styles.handle}
      >
        <View accessibilityLabel={t('sheet')} style={styles.sheetBody}>
          <View style={styles.titleRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={2} accessibilityRole="header" style={styles.title}>
                {trip.name}
              </Text>
              <MonoText style={styles.sub}>{sub}</MonoText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('add.open')}
              onPress={() => setAdding(true)}
              style={styles.iconButton}
            >
              <Ionicons name="images-outline" size={20} color={colors.ink} />
            </Pressable>
          </View>

          {active ? (
            <View style={[styles.banner, { backgroundColor: '#FDF0E7' }]}>
              <View style={styles.bannerDot} />
              <Text style={styles.bannerText}>{t('banner.active')}</Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={confirmEnd}
                style={styles.bannerButton}
              >
                <Text style={styles.bannerButtonText}>{t('banner.end')}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.banner, { backgroundColor: colors.ground }]}>
              <Ionicons name="checkmark" size={16} color={colors.ink} />
              <Text style={styles.bannerText}>{t('banner.ended')}</Text>
              {!blockedByOther ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void run(() => resumeTrip(trip.id))}
                  style={[styles.bannerButton, styles.bannerButtonSoft]}
                >
                  <Text style={styles.bannerButtonText}>{t('banner.resume')}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
          {blockedByOther ? (
            <Notice
              tone="warn"
              action={{
                label: t('trips:new.openActive'),
                onPress: () => router.replace(routes.trip(activeTrip.id)),
              }}
            >
              {t('banner.otherActive', { name: activeTrip.name })}
            </Notice>
          ) : null}
          {active && trip.recordTrack && trackStopped ? (
            <Notice
              tone="warn"
              action={{
                label: t('trackStopped.restart'),
                onPress: () => void beginTracking({ id: trip.id }),
              }}
            >
              {t('trackStopped.message')}
            </Notice>
          ) : null}

          <View style={styles.controls}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel={t('days.label')}
              contentContainerStyle={styles.chips}
              style={{ flex: 1 }}
            >
              {(['all', ...days] as DaySelection[]).map((d) => {
                const on = selectedDay === d;
                const label =
                  d === 'all'
                    ? t('days.all')
                    : active && d === currentDay
                      ? t('days.today')
                      : t('days.day', { n: d });
                return (
                  <Pressable
                    key={d}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => pickDay(d)}
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && { color: colors.onInk }]}>{label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View accessibilityLabel={t('view.label')} style={styles.segmented}>
              {(['events', 'timeline'] as const).map((v) => (
                <Pressable
                  key={v}
                  accessibilityRole="button"
                  accessibilityState={{ selected: view === v }}
                  onPress={() => setView(v)}
                  style={[styles.segment, view === v && styles.segmentOn]}
                >
                  <Text style={[styles.segmentText, view === v && { fontWeight: '700' }]}>
                    {t(`view.${v}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <BottomSheetScrollView
            ref={scroll}
            contentContainerStyle={{ paddingTop: 4, paddingBottom: insets.bottom + 24 }}
          >
            {empty ? (
              <View style={styles.emptyList}>
                <Text style={styles.emptyTitle}>{t('empty.title')}</Text>
                <Text style={styles.emptyText}>
                  {active ? t('empty.active') : t('empty.ended')}
                </Text>
              </View>
            ) : view === 'events' ? (
              eventGroups.map((g) => (
                <View
                  key={g.day}
                  onLayout={(e) => sectionY.current.set(g.day, e.nativeEvent.layout.y)}
                  style={{ marginBottom: 8 }}
                >
                  <Text style={styles.dayTitle}>
                    {t('dayTitle', { n: g.day, date: dayDate(g.day) })}
                  </Text>
                  {g.items.map((item) => {
                    const model = cardModels.get(item.id);
                    return model ? (
                      <View
                        key={item.id}
                        onLayout={(e) => cardY.current.set(item.id, e.nativeEvent.layout.y)}
                      >
                        <EventCardView
                          model={model}
                          onSelect={(eventId) => selectEvent(eventId, 'list')}
                          onOpenPhoto={(pid) => router.push(routes.photo(pid))}
                          onRemovePhoto={(pid) => confirmRemove('photo', pid)}
                          onAddNote={() =>
                            router.push(
                              routes.newNote({
                                tripId: trip.id,
                                poiId: viewEvents.find((e) => e.id === item.id)?.poiId ?? undefined,
                                from: 'event',
                              }),
                            )
                          }
                        />
                      </View>
                    ) : null;
                  })}
                </View>
              ))
            ) : (
              timelineGroups.map((g) => (
                <View key={g.day} style={{ marginBottom: 12 }}>
                  <Text style={styles.dayTitle}>
                    {t('dayTitle', { n: g.day, date: dayDate(g.day) })}
                  </Text>
                  {g.items.map(({ model }) => (
                    <TimelineRowView
                      key={model.key}
                      model={model}
                      onOpenPhoto={(pid) => router.push(routes.photo(pid))}
                      onRemovePhoto={(pid) => confirmRemove('photo', pid)}
                    />
                  ))}
                </View>
              ))
            )}
          </BottomSheetScrollView>
        </View>
      </BottomSheet>

      {adding ? <AddPhotosModal trip={trip} onClose={() => setAdding(false)} /> : null}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface2 },
  empty: { flex: 1, paddingHorizontal: spacing.gutter, backgroundColor: colors.ground, gap: 16 },
  emptyList: { alignItems: 'center', gap: 6, padding: 24 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  emptyText: { fontSize: 14, lineHeight: 22, color: colors.muted, textAlign: 'center' },
  overlay: {
    position: 'absolute',
    left: spacing.gutter,
    right: spacing.gutter,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  blog: {
    height: 44,
    paddingLeft: 12,
    paddingRight: 16,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    elevation: 3,
  },
  blogText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: colors.card },
  handle: { width: 36, backgroundColor: colors.border },
  sheetBody: { flex: 1, paddingHorizontal: spacing.gutter, gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  banner: {
    minHeight: 44,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: radii.tile,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bannerDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  bannerText: { flex: 1, fontSize: 13, color: colors.inkSoft },
  bannerButton: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radii.chip,
    borderWidth: 1,
    borderColor: colors.ink,
    justifyContent: 'center',
  },
  bannerButtonSoft: { borderColor: colors.border, backgroundColor: colors.card },
  bannerButtonText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { gap: 4, paddingRight: 4 },
  chip: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 12, fontWeight: '500', color: colors.ink },
  segmented: {
    flexDirection: 'row',
    gap: 2,
    padding: 2,
    borderRadius: radii.inset,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.chip,
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 12, fontWeight: '500', color: colors.ink },
  dayTitle: {
    marginTop: 4,
    marginBottom: 10,
    fontSize: 13,
    fontWeight: '500',
    color: colors.muted,
  },
});

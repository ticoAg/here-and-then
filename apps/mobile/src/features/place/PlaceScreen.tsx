import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DEFAULT_PLACE_FILTER,
  headingCaption,
  headingFanLengths,
  latestStamp,
  pickPlaceName,
  placePhotoDate,
  resolveLanguage,
  SLOT_FILTER_NEEDS_MINUTE_TIME,
  webPlacePath,
  type PlaceProvider,
  type PlaceRange,
  type PublicPhotoDto,
  type TimeSlot,
} from '@hereandthen/core';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { putPlannedPlaces } from '@/navigation/planned-places-handoff';
import { webUrl } from '@/platform/app-config';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { HeadingFigure } from './HeadingFigure';
import { PlaceFilters } from './PlaceFilters';
import { PlacePhotoTile, TILE_GAP } from './PlacePhotoTile';
import { NearbyList, RouteCards } from './PlaceSections';
import type { PlaceHint } from './place-api';
import { usePlaceFavorite } from './usePlaceFavorite';
import { usePlacePage } from './usePlacePage';

const STATE_KEYS: readonly string[] = [
  'notConfigured',
  'offline',
  'timeout',
  'notFound',
  'badResponse',
];
/** The word of `state.*` for an error kind; anything else is the server's fault. */
const stateKey = (kind: string) => (STATE_KEYS.includes(kind) ? kind : 'server');

/** Pages that load by themselves while scrolling; after that a button asks for more. */
const AUTO_PAGES = 3;
const COLUMNS = 3;

/**
 * 21 地点: the on-site photos of one place, where they point, the routes that pass here and the
 * places around, with a favorite toggle and 加入旅程计划. `place` is null for an id the app cannot
 * use (nothing to ask the server then).
 */
export function PlaceScreen({
  place,
  hint,
}: {
  place: { provider: PlaceProvider; providerId: string } | null;
  hint: PlaceHint | null;
}) {
  const { t, i18n } = useTranslation('place');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const language = resolveLanguage([i18n.language]);
  // "Now" for 最近一张 and the year of the date labels; taken when the screen opens.
  const [now] = useState(() => Date.now());

  const [range, setRange] = useState<PlaceRange>(DEFAULT_PLACE_FILTER.range);
  const [slot, setSlot] = useState<TimeSlot | null>(DEFAULT_PLACE_FILTER.slot);
  const filter = useMemo(() => ({ range, slot }), [range, slot]);
  const page = usePlacePage(place, hint, filter);
  const { current, latest } = page;
  // The favorite state does not depend on the filter: reading `latest` keeps it steady while a
  // filter change reloads `current`.
  const favorite = usePlaceFavorite(place, latest);

  const name = latest
    ? pickPlaceName(latest.place.names, language, latest.place.name) || hint?.name || t('unnamed')
    : hint?.name || t('unnamed');
  const known = latest !== null || hint !== null;
  const shareUrl = place ? webUrl(webPlacePath(place.provider, place.providerId)) : null;

  const share = () => {
    if (!shareUrl) return;
    void Share.share({ message: `${name}\n${shareUrl}`, url: shareUrl });
  };
  const addToTrip = () => {
    if (!place) return;
    const position = latest ? latest.place : hint;
    if (!position) return;
    const requestId = putPlannedPlaces([
      {
        name,
        provider: place.provider,
        providerId: place.providerId,
        lat: position.lat,
        lng: position.lng,
        kind: latest?.place.kind ?? null,
      },
    ]);
    router.push(routes.newTrip({ plannedRequestId: requestId }));
  };
  const openPhoto = useCallback((id: string) => router.push(routes.publicPhoto(id)), []);

  const tile = Math.floor((width - spacing.gutter * 2 - TILE_GAP * (COLUMNS - 1)) / COLUMNS);
  const currentYear = new Date(now).getFullYear();
  const renderPhoto = useCallback(
    ({ item }: { item: PublicPhotoDto }) => {
      const date = placePhotoDate(item, currentYear);
      const heading = item.headingDeg == null ? null : `${Math.round(item.headingDeg)}°`;
      const label = [date, heading].filter((part): part is string => part !== null).join(' · ');
      return (
        <PlacePhotoTile
          photo={item}
          size={tile}
          label={label}
          pill={t('photo.onSite')}
          accessibilityLabel={t('photo.label', {
            name: item.photographer.name,
            date: date ?? t('photo.noDate'),
            heading: heading ?? t('photo.unknownHeading'),
          })}
          onPress={openPhoto}
        />
      );
    },
    [currentYear, openPhoto, t, tile],
  );

  const back = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('common:back')}
      onPress={() => router.back()}
      style={[styles.iconButton, styles.backButton]}
    >
      <Ionicons name="chevron-back" size={24} color={colors.ink} />
    </Pressable>
  );

  // The page cannot be shown: no usable id, no server, or the first answer failed.
  const fatal = !place ? 'notFound' : !latest && page.error ? page.error : null;
  if (fatal) {
    const retryable = fatal !== 'notFound' && fatal !== 'notConfigured';
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <View style={styles.header}>{back}</View>
        <View style={styles.gutter}>
          <Card style={styles.stateCard}>
            {place && known ? <Text style={styles.title}>{name}</Text> : null}
            <Text style={text.body}>{t(`state.${stateKey(fatal)}`)}</Text>
            {retryable ? <OutlineButton label={t('state.retry')} onPress={page.retry} /> : null}
          </Card>
        </View>
      </View>
    );
  }

  const headingInfo = current?.headings;
  const caption = headingInfo ? headingCaption(headingInfo) : { kind: 'none' as const };
  const sectorWord = (s: string) => t(`sector.${s}`);
  const captionText =
    caption.kind === 'none'
      ? t('heading.none')
      : t(caption.kind === 'most' ? 'heading.most' : 'heading.spread', {
          sector: sectorWord(caption.sector),
        });

  const subtitle = [
    latest?.place.kind && i18n.exists(`place:kind.${latest.place.kind}`)
      ? t(`kind.${latest.place.kind}`)
      : null,
    latest?.place.subtitle ?? null,
  ]
    .filter((part): part is string => !!part)
    .join(' · ');

  const stamp = page.photos.length > 0 ? latestStamp(page.photos[0], now) : null;
  const latestText = stamp
    ? stamp.kind === 'ago'
      ? stamp.ago.unit === 'now'
        ? t('ago.now')
        : tCount(t, `ago.${stamp.ago.unit}`, stamp.ago.count)
      : stamp.date
    : '–';
  const number = (n: number | undefined) => (n === undefined ? '–' : formatNumber(n));

  const header = (
    <View style={styles.headerContent}>
      <Card style={styles.summary}>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.title}>
            {name}
          </Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        <View style={styles.stats}>
          <Stat value={number(current?.counts.photos)} label={t('stats.photos')} />
          <Stat value={number(current?.counts.photographers)} label={t('stats.photographers')} />
          <Stat value={latestText} label={t('stats.latest')} />
        </View>
        {headingInfo && headingInfo.known > 0 ? (
          <View style={styles.figure}>
            <HeadingFigure
              lengths={headingFanLengths(headingInfo.buckets)}
              northLabel={t('sector.N')}
              accessibilityLabel={`${t('heading.label')}: ${captionText}`}
            />
            <Text style={text.small}>{captionText}</Text>
          </View>
        ) : null}
      </Card>
      <View style={styles.filters}>
        <PlaceFilters range={range} slot={slot} onRange={setRange} onSlot={setSlot} />
        <Text style={text.caption}>
          {current
            ? tCount(t, 'count', current.counts.photos, {
                formatted: formatNumber(current.counts.photos),
              })
            : t('loadingPhotos')}
        </Text>
        {slot !== null && SLOT_FILTER_NEEDS_MINUTE_TIME ? (
          <Text style={text.caption}>{t('slotNote')}</Text>
        ) : null}
      </View>
      {favorite.failed ? <Notice tone="error">{t('favorite.failed')}</Notice> : null}
    </View>
  );

  const empty = page.loading ? (
    <View style={styles.centered}>
      <ActivityIndicator color={colors.muted} />
    </View>
  ) : page.error ? (
    <Notice tone="error" action={{ label: t('state.retry'), onPress: page.retry }}>
      {t(`state.${stateKey(page.error)}`)}
    </Notice>
  ) : (
    <Card inset style={styles.empty}>
      <Ionicons name="image-outline" size={26} color={colors.faint} />
      <Text style={styles.emptyTitle}>
        {current && current.counts.allPhotos > 0 ? t('empty.filtered') : t('empty.title')}
      </Text>
      <Text style={[text.caption, styles.emptyBody]}>
        {current && current.counts.allPhotos > 0 ? t('empty.filteredBody') : t('empty.body')}
      </Text>
    </Card>
  );

  const footer = (
    <View style={styles.footerContent}>
      {page.loadingMore ? <ActivityIndicator color={colors.muted} /> : null}
      {page.moreFailed ? (
        <Notice tone="error" action={{ label: t('state.retry'), onPress: page.loadMore }}>
          {t('state.moreFailed')}
        </Notice>
      ) : null}
      {page.hasMore && page.pages >= AUTO_PAGES && !page.loadingMore && !page.moreFailed ? (
        <OutlineButton label={t('showMore')} onPress={page.loadMore} />
      ) : null}
      <RouteCards items={latest?.routes ?? []} />
      <NearbyList items={latest?.nearby ?? []} language={language} />
    </View>
  );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        {back}
        <View style={styles.headerActions}>
          {shareUrl && latest ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('share')}
              onPress={share}
              style={styles.iconButton}
            >
              <Ionicons name="share-outline" size={22} color={colors.ink} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={favorite.favorited ? t('favorite.remove') : t('favorite.add')}
            accessibilityState={{ selected: favorite.favorited, busy: favorite.busy }}
            disabled={favorite.busy}
            onPress={favorite.toggle}
            style={[styles.iconButton, styles.favoriteButton, favorite.busy && styles.busy]}
          >
            <Ionicons
              name={favorite.favorited ? 'bookmark' : 'bookmark-outline'}
              size={22}
              color={colors.ink}
            />
          </Pressable>
        </View>
      </View>
      <FlatList
        data={page.photos}
        keyExtractor={(photo) => photo.id}
        renderItem={renderPhoto}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        onEndReached={() => {
          if (page.pages < AUTO_PAGES) page.loadMore();
        }}
        onEndReachedThreshold={0.6}
        contentContainerStyle={styles.content}
      />
      <View style={[styles.cta, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        <PrimaryButton label={t('plan')} onPress={addToTrip} disabled={!known} />
      </View>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <MonoText medium numberOfLines={1} style={styles.statValue}>
        {value}
      </MonoText>
      <Text style={text.caption}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  gutter: { paddingHorizontal: spacing.gutter },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.gutter,
    minHeight: 44,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backButton: { marginLeft: -10 },
  favoriteButton: { marginRight: -10 },
  busy: { opacity: 0.5 },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 24 },
  headerContent: { gap: spacing.md, paddingBottom: spacing.md },
  summary: { gap: spacing.md, padding: 16, borderRadius: 18 },
  titleBlock: { gap: 2 },
  title: { fontSize: 24, fontWeight: '700', lineHeight: 32, color: colors.ink },
  subtitle: { fontSize: 13, color: colors.muted },
  stats: { flexDirection: 'row', gap: spacing.sm },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: 18 },
  figure: { gap: spacing.sm },
  filters: { gap: spacing.sm },
  row: { gap: TILE_GAP, marginBottom: TILE_GAP },
  centered: { paddingVertical: 32, alignItems: 'center' },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 24 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  emptyBody: { textAlign: 'center' },
  footerContent: { gap: spacing.md, paddingTop: spacing.sm },
  stateCard: { gap: spacing.md, borderRadius: radii.card },
  cta: { paddingHorizontal: spacing.gutter, paddingTop: 8, backgroundColor: colors.ground },
});

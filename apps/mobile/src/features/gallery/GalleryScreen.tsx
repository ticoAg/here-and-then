import Ionicons from '@expo/vector-icons/Ionicons';
import {
  countGalleryFacets,
  filterGalleryPhotos,
  groupByMonth,
  hasPosition,
  NO_GALLERY_FILTER,
  UNKNOWN_TIME_KEY,
  type GalleryFilter,
} from '@hereandthen/core';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tCount } from '@/i18n/count';
import { routes, type GalleryParams } from '@/navigation/routes';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';
import { formatMonthTitle } from '../timeline/format';

import { HeaderIconButton } from './HeaderIconButton';
import { PhotoTile } from './PhotoTile';
import { ScopeChip } from './ScopeChip';
import { useScopedPhotos, type PhotoRow } from './usePhotos';

const COLUMNS = 4;
const GAP = 3;
/** The most photos one 批量补充位置 opens at once: the ids travel in the route's query string. */
export const FIX_BATCH_MAX = 500;

type Item =
  { type: 'month'; key: string; title: string } | { type: 'row'; key: string; photos: PhotoRow[] };

/** 06 图库: all photos as a grid grouped by month, with filters. */
export function GalleryScreen({
  scope,
  onShowTimeline,
}: {
  scope: GalleryParams;
  onShowTimeline: () => void;
}) {
  const { t } = useTranslation('gallery');
  const { t: tl } = useTranslation('timeline');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tile = Math.floor((width - 2 * spacing.gutter - GAP * (COLUMNS - 1)) / COLUMNS);

  const all = useScopedPhotos(scope);
  const [filter, setFilter] = useState<GalleryFilter>(NO_GALLERY_FILTER);

  const counts = useMemo(() => countGalleryFacets(all), [all]);
  const shown = useMemo(() => filterGalleryPhotos(all, filter), [all, filter]);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const section of groupByMonth(shown)) {
      out.push({
        type: 'month',
        key: `m-${section.key}`,
        title:
          section.key === UNKNOWN_TIME_KEY || section.year == null || section.month == null
            ? tl('unknownTime')
            : formatMonthTitle(tl, section.year, section.month),
      });
      for (let i = 0; i < section.photos.length; i += COLUMNS) {
        out.push({
          type: 'row',
          key: `r-${section.photos[i]!.id}`,
          photos: section.photos.slice(i, i + COLUMNS),
        });
      }
    }
    return out;
  }, [shown, tl]);

  const showBanner = counts.withoutLocation > 0 && filter.location !== 'known';
  const fixIds = useMemo(
    () =>
      showBanner
        ? all
            .filter((p) => !hasPosition(p))
            .slice(0, FIX_BATCH_MAX)
            .map((p) => p.id)
        : [],
    [all, showBanner],
  );

  const toggleLocation = (v: 'known' | 'unknown') =>
    setFilter((f) => ({ ...f, location: f.location === v ? 'any' : v }));
  const toggleHeading = (v: 'known' | 'unknown') =>
    setFilter((f) => ({ ...f, heading: f.heading === v ? 'any' : v }));

  const chips = [
    {
      id: 'all',
      label: t('filters.all'),
      count: counts.total,
      on: filter.location === 'any' && filter.heading === 'any',
      press: () => setFilter(NO_GALLERY_FILTER),
    },
    {
      id: 'loc',
      label: t('filters.withLocation'),
      count: counts.withLocation,
      on: filter.location === 'known',
      press: () => toggleLocation('known'),
    },
    {
      id: 'noloc',
      label: t('filters.withoutLocation'),
      count: counts.withoutLocation,
      on: filter.location === 'unknown',
      press: () => toggleLocation('unknown'),
    },
    {
      id: 'hd',
      label: t('filters.withHeading'),
      count: counts.withHeading,
      on: filter.heading === 'known',
      press: () => toggleHeading('known'),
    },
    {
      id: 'nohd',
      label: t('filters.headingUnknown'),
      count: counts.withoutHeading,
      on: filter.heading === 'unknown',
      press: () => toggleHeading('unknown'),
    },
  ];

  const renderItem = useCallback(
    ({ item }: { item: Item }) =>
      item.type === 'month' ? (
        <Text style={styles.month}>{item.title}</Text>
      ) : (
        <View style={styles.row}>
          {item.photos.map((p) => (
            <PhotoTile key={p.id} photo={p} size={tile} />
          ))}
        </View>
      ),
    [tile],
  );

  const banner = showBanner ? (
    <Card style={styles.banner}>
      <View style={styles.bannerText}>
        <Ionicons name="location-outline" size={18} color={colors.ink} style={styles.bannerIcon} />
        <Text style={[text.small, styles.bannerMessage]}>
          <Trans
            t={t}
            i18nKey="banner.message"
            values={{ n: formatNumber(counts.withoutLocation) }}
            components={{ num: <MonoText medium style={styles.num} /> }}
          />
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(routes.fix(fixIds))}
        style={styles.bannerAction}
      >
        <Text style={styles.bannerActionText}>
          {fixIds.length < counts.withoutLocation
            ? t('banner.actionCapped', { n: formatNumber(fixIds.length) })
            : t('banner.action')}
        </Text>
      </Pressable>
    </Card>
  ) : null;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.titleRow}>
          <View style={styles.titleGroup}>
            <Text style={text.screenTitle}>{t('title')}</Text>
            <MonoText style={styles.count}>{tCount(t, 'count', shown.length)}</MonoText>
          </View>
          <View style={styles.actions}>
            <HeaderIconButton
              icon="calendar-outline"
              label={t('toTimeline')}
              onPress={onShowTimeline}
            />
            <HeaderIconButton
              icon="cloud-outline"
              label={t('permissions')}
              onPress={() => router.push(routes.permissions)}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('selectHint')}
              onPress={() => router.push(routes.permissionsBatch())}
              style={({ pressed }) => [styles.selectButton, pressed && styles.pressed]}
            >
              <Text style={styles.selectText}>{t('select')}</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={t('filters.group')}
          contentContainerStyle={styles.chips}
          style={styles.chipScroll}
        >
          {chips.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityState={{ selected: c.on }}
              onPress={c.press}
              style={[styles.chip, c.on ? styles.chipOn : styles.chipOff]}
            >
              <Text style={[styles.chipText, { color: c.on ? colors.onInk : colors.ink }]}>
                {c.label}
              </Text>
              <MonoText style={[styles.chipCount, { color: c.on ? colors.onInk : colors.ink }]}>
                {formatNumber(c.count)}
              </MonoText>
            </Pressable>
          ))}
        </ScrollView>
        <ScopeChip scope={scope} />
      </View>

      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        ListHeaderComponent={banner}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {all.length === 0 && !scope.sourceId && !scope.status ? t('emptyIndex') : t('empty')}
          </Text>
        }
        contentContainerStyle={styles.list}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: { paddingHorizontal: spacing.gutter, paddingBottom: 10, gap: 10 },
  titleRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleGroup: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexShrink: 1 },
  count: { fontSize: 13, color: colors.muted },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  selectButton: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  selectText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  chipScroll: { marginHorizontal: -spacing.gutter, flexGrow: 0 },
  chips: { paddingHorizontal: spacing.gutter, gap: 6 },
  chip: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipOn: { backgroundColor: colors.ink },
  chipOff: { backgroundColor: colors.card },
  chipText: { fontSize: 13, fontWeight: '500' },
  chipCount: { fontSize: 12 },
  list: { paddingHorizontal: spacing.gutter, paddingBottom: 24 },
  month: { fontSize: 13, fontWeight: '500', color: colors.muted, paddingTop: 12, paddingBottom: 8 },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP },
  banner: { gap: 10, marginTop: 4, marginBottom: 4, borderWidth: 1, borderColor: colors.tabBorder },
  bannerText: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  bannerIcon: { marginTop: 2 },
  bannerMessage: { flex: 1 },
  num: { fontSize: 13 },
  bannerAction: {
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radii.inset,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  bannerActionText: { color: colors.onInk, fontSize: 13, fontWeight: '500' },
  empty: { ...text.body, textAlign: 'center', marginVertical: 24 },
});

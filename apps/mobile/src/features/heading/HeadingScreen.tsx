import Ionicons from '@expo/vector-icons/Ionicons';
import { headingBucket, headingStats, sectorRange, HEADING_SECTORS } from '@hereandthen/core';
import { photoListQuery, photosInBboxQuery } from '@hereandthen/db';
import { router, useLocalSearchParams } from 'expo-router';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo, useState } from 'react';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { PhotoThumb } from '@/features/map/PhotoThumb';
import { parseHeadingBbox, routes } from '@/navigation/routes';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { Compass } from './Compass';

const COLUMNS = 4;
/** Space between cells; FlashList has no column gap, so each cell pads itself by half. */
const GAP = 6;
/** The fix screen takes its photos in the URL, so the list handed to it is capped. */
const MAX_FIX_IDS = 200;

type Row = {
  id: string;
  sourceKind: 'mediastore' | 'folder' | 'photokit';
  sourceId: string;
  headingDeg: number | null;
  placeName: string | null;
};

/**
 * 按朝向查看 (04): the photos of an area (the map's view, from the `bbox` param) counted in eight
 * 45° sectors. Tapping a sector lists its photos below; photos without a heading are counted
 * separately and cannot be filtered by direction.
 */
export function HeadingScreen() {
  const { t } = useTranslation('heading');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams();
  // The param arrives as a string; parse it once per value, not per render.
  const bboxParam = Array.isArray(params.bbox) ? params.bbox[0] : params.bbox;
  const bbox = useMemo(() => parseHeadingBbox({ bbox: bboxParam }), [bboxParam]);

  const { data } = useLiveQuery(
    bbox ? photosInBboxQuery(db, bbox) : photoListQuery(db, { location: 'known' }),
    [bboxParam],
  );
  const rows: Row[] = data;

  const stats = useMemo(() => headingStats(rows.map((r) => r.headingDeg)), [rows]);
  const knownCount = rows.length - stats.unknown;
  const strongest = useMemo(() => {
    let best = -1;
    stats.buckets.forEach((n, i) => {
      if (n > 0 && (best < 0 || n > (stats.buckets[best] ?? 0))) best = i;
    });
    return best < 0 ? null : best;
  }, [stats]);

  // Until the user picks a direction, the one with the most photos is selected.
  const [picked, setPicked] = useState<number | null>(null);
  const selected = picked ?? strongest;

  const inSector = useMemo(
    () =>
      selected == null
        ? []
        : rows.filter((r) => r.headingDeg != null && headingBucket(r.headingDeg) === selected),
    [rows, selected],
  );
  const unknownIds = useMemo(
    () => rows.filter((r) => r.headingDeg == null).map((r) => r.id),
    [rows],
  );

  const cell = Math.floor((width - spacing.gutter * 2) / COLUMNS - GAP);
  const place = rows.find((r) => r.placeName)?.placeName;

  const selectedName = selected == null ? '' : t(`sectors.${HEADING_SECTORS[selected]}`);
  const range = selected == null ? null : sectorRange(selected);

  function renderItem({ item }: ListRenderItemInfo<Row>) {
    const deg = item.headingDeg == null ? null : Math.round(item.headingDeg);
    return (
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={deg == null ? t('photo.unknown') : t('photo.known', { deg })}
        onPress={() => router.push(routes.photo(item.id))}
        style={{ margin: GAP / 2, width: cell, height: 84 }}
      >
        <PhotoThumb
          photo={{ sourceKind: item.sourceKind, sourceId: item.sourceId }}
          style={[StyleSheet.absoluteFill, { borderRadius: radii.inset }]}
        >
          {deg != null ? (
            <View style={styles.degBadge}>
              <MonoText style={styles.degText}>{`${deg}°`}</MonoText>
            </View>
          ) : null}
        </PhotoThumb>
      </Pressable>
    );
  }

  const header = (
    <View style={{ gap: spacing.md, marginHorizontal: GAP / 2, marginBottom: GAP }}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => (router.canGoBack() ? router.back() : router.navigate(routes.map))}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.barTitle}>{t('title')}</Text>
        <View style={styles.back} />
      </View>

      <View style={styles.areaCard}>
        <Svg width={48} height={48} viewBox="0 0 48 48" style={styles.areaIcon}>
          <Circle cx={24} cy={24} r={24} fill={colors.surface2} />
          <Circle
            cx={33}
            cy={16}
            r={9}
            fill={colors.ink}
            fillOpacity={0.08}
            stroke={colors.ink}
            strokeWidth={1}
            strokeDasharray="2 2"
          />
          <Circle cx={33} cy={16} r={2.5} fill={colors.ink} />
        </Svg>
        <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.areaTitle}>
            {place ?? (bbox ? t('area.title') : t('area.titleAll'))}
          </Text>
          <Text style={text.caption}>
            <Trans
              t={t}
              i18nKey="area.summary"
              values={{ known: formatNumber(knownCount), unknown: formatNumber(stats.unknown) }}
              components={{ num: <MonoText style={styles.inlineNumber} /> }}
            />
          </Text>
        </View>
        <Pressable
          accessibilityRole="link"
          onPress={() => (router.canGoBack() ? router.back() : router.navigate(routes.map))}
          hitSlop={8}
          style={styles.adjust}
        >
          <Text style={styles.adjustText}>{t('area.adjust')}</Text>
        </Pressable>
      </View>

      <Compass counts={stats.buckets} selected={selected} onSelect={setPicked} />

      <View style={styles.selectedRow}>
        <View style={styles.selectedTitle}>
          {selected == null ? null : (
            <>
              <Text style={styles.h2}>{t('selected.title', { name: selectedName })}</Text>
              {range ? (
                <MonoText style={text.caption}>
                  {t('selected.range', { from: range.from, to: range.to })}
                </MonoText>
              ) : null}
            </>
          )}
        </View>
        {selected == null ? null : (
          <MonoText medium style={styles.selectedCount}>
            {tCount(t, 'selected.count', inSector.length, { n: formatNumber(inSector.length) })}
          </MonoText>
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.screen}>
      <FlashList
        data={inSector}
        keyExtractor={(r) => r.id}
        renderItem={renderItem}
        numColumns={COLUMNS}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 },
        ]}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <Text style={[text.small, styles.empty]}>
            {knownCount === 0 ? t('empty.none') : t('empty.sector')}
          </Text>
        }
        ListFooterComponent={
          stats.unknown > 0 ? (
            <View style={[styles.unknownNotice, { marginHorizontal: GAP / 2 }]}>
              <Svg width={18} height={18} viewBox="0 0 24 24">
                <Circle
                  cx={12}
                  cy={12}
                  r={9.5}
                  fill="none"
                  stroke="#3E4641"
                  strokeWidth={1.5}
                  strokeDasharray="3 2.5"
                />
                <Circle
                  cx={12}
                  cy={12}
                  r={4.5}
                  fill="#FFFFFF"
                  stroke={colors.ink}
                  strokeWidth={1.75}
                />
              </Svg>
              <Text style={[text.small, { flex: 1 }]}>
                {tCount(t, 'unknown.notice', stats.unknown, { n: formatNumber(stats.unknown) })}
              </Text>
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push(routes.fix(unknownIds.slice(0, MAX_FIX_IDS)))}
                style={styles.adjust}
              >
                <Text style={styles.adjustText}>{t('unknown.fix')}</Text>
              </Pressable>
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter - GAP / 2 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
  },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  barTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  areaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  areaIcon: { borderRadius: radii.inset },
  areaTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  inlineNumber: { fontSize: 12, color: colors.muted },
  adjust: { paddingVertical: 8, paddingLeft: 8 },
  adjustText: { fontSize: 13, fontWeight: '500', color: colors.link },
  selectedRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  selectedTitle: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  h2: { fontSize: 17, fontWeight: '700', color: colors.ink },
  selectedCount: { fontSize: 13 },
  degBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  degText: { fontSize: 10, color: colors.onInk },
  empty: { paddingVertical: 24, textAlign: 'center' },
  unknownNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.surface2,
  },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { formatUtcOffset, groupTimeline, UNKNOWN_TIME_KEY } from '@hereandthen/core';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderIconButton } from '../gallery/HeaderIconButton';
import { PhotoTile } from '../gallery/PhotoTile';
import { ScopeChip } from '../gallery/ScopeChip';
import { useScopedPhotos } from '../gallery/usePhotos';
import { tCount } from '@/i18n/count';
import { routes, type GalleryParams } from '@/navigation/routes';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { formatDayTitle, formatMonthTitle, formatPlace } from './format';
import { buildTimelineItems, TIMELINE_COLUMNS, type TimelineItem } from './rows';

const RAIL = 14;
const RAIL_GAP = 12;
const GAP = 4;

/**
 * 05 时间轴: photos grouped by the day they were taken, in the photo's own local time, with the
 * place and, for days taken in another timezone than the device's, the local timezone.
 */
export function TimelineScreen({
  scope,
  onShowGrid,
}: {
  scope: GalleryParams;
  onShowGrid: () => void;
}) {
  const { t } = useTranslation('timeline');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tile = Math.floor(
    (width - 2 * spacing.gutter - RAIL - RAIL_GAP - GAP * (TIMELINE_COLUMNS - 1)) /
      TIMELINE_COLUMNS,
  );

  const photos = useScopedPhotos(scope);
  const groups = useMemo(() => groupTimeline(photos), [photos]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const toggle = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const items = useMemo(
    () =>
      buildTimelineItems(groups, {
        expanded,
        monthTitle: (g) =>
          g.date && g.key !== UNKNOWN_TIME_KEY
            ? formatMonthTitle(t, g.date.year, g.date.month)
            : null,
      }),
    [groups, expanded, t],
  );

  const assumedZone = useMemo(() => groups.reduce((n, g) => n + g.offsetAssumedCount, 0), [groups]);

  const renderItem = useCallback(
    ({ item }: { item: TimelineItem }) => {
      switch (item.type) {
        case 'month':
          return <Text style={styles.month}>{item.title}</Text>;

        case 'head': {
          const { group } = item;
          const place = formatPlace(t, group.place);
          const allUnlocated = group.unlocatedIds.length === group.photos.length;
          return (
            <Rail continues={item.continues} dot={item.dashed ? 'dashed' : 'solid'}>
              <View style={styles.head}>
                <View style={styles.titleRow}>
                  <Text style={styles.dayTitle}>
                    {group.date ? formatDayTitle(t, group.date) : t('unknownTime')}
                  </Text>
                  <MonoText style={styles.groupCount}>
                    {tCount(t, 'count', group.photos.length)}
                  </MonoText>
                </View>
                <View style={styles.placeRow}>
                  <View style={styles.placeLabel}>
                    <MaterialIcons
                      name={place ? 'place' : 'location-off'}
                      size={15}
                      color={colors.inkSoft}
                    />
                    <Text style={styles.placeText} numberOfLines={1}>
                      {place ?? t('place.none')}
                    </Text>
                  </View>
                  {group.headingKnownCount > 0 ? (
                    <View style={styles.pill}>
                      <MaterialIcons name="navigation" size={12} color={colors.accent} />
                      <Text style={styles.pillText}>{t('withHeading')}</Text>
                      <MonoText style={styles.pillText}>{group.headingKnownCount}</MonoText>
                    </View>
                  ) : null}
                  {group.differsFromDevice && group.localOffsetMin !== null ? (
                    <View style={styles.pill}>
                      <Ionicons name="time-outline" size={12} color={colors.ink} />
                      <Text style={styles.pillText}>{t('localTime')}</Text>
                      <MonoText style={styles.pillText}>
                        {formatUtcOffset(group.localOffsetMin)}
                      </MonoText>
                    </View>
                  ) : null}
                  {allUnlocated ? <FixLink ids={group.unlocatedIds} label={t('fix')} end /> : null}
                </View>
              </View>
            </Rail>
          );
        }

        case 'tiles':
          return (
            <Rail continues={item.continues}>
              <View style={[styles.tiles, item.closesGroup && styles.closesGroup]}>
                {item.photos.map((p, i) => (
                  <PhotoTile
                    key={p.id}
                    photo={p}
                    size={tile}
                    radius={radii.chip}
                    showHeading={false}
                    more={
                      item.more > 0 && i === TIMELINE_COLUMNS - 1
                        ? {
                            label: `+${formatNumber(item.more)}`,
                            accessibilityLabel: t('more', { n: formatNumber(item.more) }),
                            onPress: () => toggle(item.groupKey),
                          }
                        : undefined
                    }
                  />
                ))}
              </View>
            </Rail>
          );

        case 'foot':
          return (
            <Rail continues={item.continues}>
              <View style={styles.foot}>
                {item.partlyUnlocated ? (
                  <View style={styles.partial}>
                    <MaterialIcons name="location-off" size={16} color={colors.ink} />
                    <Text style={[styles.partialText]}>
                      <Trans
                        t={t}
                        i18nKey="partNoLocation"
                        values={{ n: formatNumber(item.group.unlocatedIds.length) }}
                        components={{ num: <MonoText style={styles.partialNum} /> }}
                      />
                    </Text>
                    <FixLink ids={item.group.unlocatedIds} label={t('fix')} />
                  </View>
                ) : null}
                {item.canCollapse ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => toggle(item.group.key)}
                    style={styles.collapse}
                  >
                    <Text style={styles.link}>{t('collapse')}</Text>
                  </Pressable>
                ) : null}
              </View>
            </Rail>
          );
      }
    },
    [t, tile, toggle],
  );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerRow}>
          <Text style={text.screenTitle}>{t('title')}</Text>
          <HeaderIconButton icon="grid-outline" label={t('toGrid')} onPress={onShowGrid} />
        </View>
        <ScopeChip scope={scope} />
      </View>

      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        ListHeaderComponent={
          assumedZone > 0 ? (
            <View style={styles.notice}>
              <Notice>{tCount(t, 'assumedZone', assumedZone)}</Notice>
            </View>
          ) : null
        }
        ListEmptyComponent={<Text style={styles.empty}>{t('empty')}</Text>}
        contentContainerStyle={styles.list}
      />
    </View>
  );
}

/** The 补充位置 link; opens the fix flow for these photos. */
function FixLink({ ids, label, end }: { ids: string[]; label: string; end?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(routes.fix(ids))}
      hitSlop={6}
      style={[styles.fixLink, end && styles.fixLinkEnd]}
    >
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

/** The dot and vertical line on the left of a group, drawn per item so the line is continuous. */
function Rail({
  continues,
  dot,
  children,
}: {
  continues: boolean;
  dot?: 'solid' | 'dashed';
  children: ReactNode;
}) {
  return (
    <View style={styles.railRow}>
      <View style={styles.rail}>
        {continues ? <View style={[styles.line, dot ? styles.lineFromDot : null]} /> : null}
        {dot === 'solid' ? <View style={styles.dot} /> : null}
        {dot === 'dashed' ? <View style={styles.dotDashed} /> : null}
      </View>
      <View style={styles.railContent}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: { paddingHorizontal: spacing.gutter, paddingBottom: 10, gap: 10 },
  headerRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginRight: -10,
  },
  list: { paddingHorizontal: spacing.gutter, paddingBottom: 24 },
  notice: { paddingBottom: 6 },
  month: { fontSize: 13, fontWeight: '500', color: colors.muted, paddingTop: 6, paddingBottom: 10 },
  railRow: { flexDirection: 'row', columnGap: RAIL_GAP },
  rail: { width: RAIL },
  railContent: { flex: 1, minWidth: 0 },
  line: {
    position: 'absolute',
    left: 6.5,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: colors.border,
  },
  lineFromDot: { top: 22 },
  dot: {
    position: 'absolute',
    left: 3,
    top: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.ink,
  },
  dotDashed: {
    position: 'absolute',
    left: 2,
    top: 7,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.inkSoft,
    backgroundColor: colors.ground,
  },
  head: { gap: 8, paddingBottom: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  dayTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  groupCount: { fontSize: 12, color: colors.muted },
  placeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  placeLabel: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  placeText: { fontSize: 13, color: colors.inkSoft, flexShrink: 1 },
  pill: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pillText: { fontSize: 11, color: colors.ink },
  fixLink: { paddingVertical: 4 },
  fixLinkEnd: { marginLeft: 'auto' },
  link: { fontSize: 13, fontWeight: '500', color: colors.link },
  tiles: { flexDirection: 'row', gap: GAP, paddingBottom: GAP },
  closesGroup: { paddingBottom: 22 },
  foot: { gap: 4, paddingBottom: 22 },
  partial: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.tile,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
    marginTop: 4,
  },
  partialText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.inkSoft },
  partialNum: { fontSize: 13 },
  collapse: { alignSelf: 'flex-start', paddingVertical: 6 },
  empty: { ...text.body, textAlign: 'center', marginVertical: 24 },
});

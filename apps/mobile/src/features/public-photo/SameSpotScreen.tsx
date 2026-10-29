import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DEFAULT_SAME_SPOT_FILTER,
  formatPublicTaken,
  PHOTO_PAGE_MAX_LIMIT,
  publicSameSpotPath,
  RESET_SAME_SPOT_FILTER,
  SAME_SPOT_HEADING_TOLERANCE_DEG,
  SAME_SPOT_RADIUS_M,
  sameSpotFilterActive,
  sameSpotInfo,
  sameSpotUnavailableReason,
  sameSpotView,
  seasonFilterApplies,
  TIME_SLOTS,
  type PublicPhotoDto,
  type PublicSameSpotResponse,
  type SameSpotFilter,
} from '@hereandthen/core';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { publicImageUrl } from '@/features/explore';
import { ContentApiError, getContent } from '@/features/public-content';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { OutlineButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { SideBySide, SlideCompare } from './CompareView';
import { useLabels } from './labels';
import { Avatar, BackButton, StateScreen } from './shared';
import { useContentResource } from './useContentResource';

/** Matches are few (50 m, 20°), so they are all loaded and filtered on the phone. */
const MAX_PAGES = 4;

type Loaded = { base: PublicPhotoDto; photos: PublicPhotoDto[]; total: number };

async function loadAll(id: string, signal: AbortSignal): Promise<Loaded> {
  let cursor: string | null = null;
  let base: PublicPhotoDto | null = null;
  const photos: PublicPhotoDto[] = [];
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query: string = `limit=${PHOTO_PAGE_MAX_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const response: PublicSameSpotResponse = await getContent<PublicSameSpotResponse>(
      `${publicSameSpotPath(id)}?${query}`,
      { signal },
    );
    base = response.base;
    total = response.total;
    photos.push(...response.photos);
    cursor = response.nextCursor;
    if (!cursor) break;
  }
  if (!base) throw new ContentApiError('badResponse');
  return { base, photos, total };
}

/**
 * 25 同机位对比 (prototype SameSpot): the rule line, a before/after comparison of the base photo
 * with the chosen match (a divider to drag, or side by side), the strip of matches labelled with
 * date, season and time of day, and the filters. Matching is the server's (`isSameSpot` on public
 * values); the filters 同一季节 and the time slots are applied here to what it returned, with the
 * pure rules of `@hereandthen/core` `public-photo.ts`.
 */
export function SameSpotScreen({ id }: { id: string }) {
  const { state, reload } = useContentResource<Loaded>(
    id ? publicSameSpotPath(id) : null,
    (_path, signal) => loadAll(id, signal),
  );
  if (!id) return <StateScreen state={{ status: 'notFound' }} gone="photoGone" onRetry={reload} />;
  if (state.status !== 'ready')
    return <StateScreen state={state} gone="photoGone" onRetry={reload} />;
  return (
    <GestureHandlerRootView style={styles.root}>
      <Board data={state.data} />
    </GestureHandlerRootView>
  );
}

function Board({ data }: { data: Loaded }) {
  const { t } = useTranslation('publicPhoto');
  const labels = useLabels();
  const insets = useSafeAreaInsets();
  const { base, photos } = data;
  const [filter, setFilter] = useState<SameSpotFilter>(DEFAULT_SAME_SPOT_FILTER);
  const [mode, setMode] = useState<'slide' | 'side'>('slide');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const view = useMemo(() => sameSpotView(base, photos, filter), [base, photos, filter]);
  const shown = view.kind === 'results' ? view.photos : [];
  const picked = shown.find((p) => p.id === selectedId) ?? shown[0] ?? null;
  const reset = useCallback(() => setFilter(RESET_SAME_SPOT_FILTER), []);

  const baseLabel = labels.seasonSlot(base);
  const baseDate = formatPublicTaken(base) ?? t('noDate');
  const rule = t('same.rule', {
    radius: SAME_SPOT_RADIUS_M,
    tolerance: SAME_SPOT_HEADING_TOLERANCE_DEG,
  });
  const hasMatches = view.kind === 'results' || view.kind === 'filtered';
  const seasonApplies = seasonFilterApplies(base);
  const seasonOnly = filter.season === 'same' && seasonApplies;
  const slotNote = filter.slot !== 'all' && photos.some((p) => p.takenAt == null);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <BackButton />
        <Text style={styles.topTitle} accessibilityRole="header">
          {t('same.title')}
        </Text>
        <View style={styles.topSpacer} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.rule}>
          <Ionicons name="compass-outline" size={20} color={colors.ink} style={{ marginTop: 1 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <MonoText medium style={styles.ruleTitle}>
              {rule}
            </MonoText>
            <Text style={text.caption}>{t('same.eligibility')}</Text>
          </View>
        </View>

        {view.kind === 'unavailable' ? (
          <View style={styles.unavailable}>
            <Text style={styles.emptyTitle}>{t('same.unavailable.title')}</Text>
            <Text style={[text.small, styles.centered]}>
              {t(`same.unavailable.${sameSpotUnavailableReason(base) ?? 'both'}`)}
            </Text>
            <OutlineButton label={t('back')} onPress={() => router.back()} style={styles.action} />
          </View>
        ) : null}

        {picked ? (
          <View style={styles.compare}>
            <View style={styles.compareHead}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {t('same.compare.title')}
              </Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t('same.compare.mode')}
                style={styles.segmented}
              >
                {(['slide', 'side'] as const).map((key) => (
                  <Pressable
                    key={key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: mode === key }}
                    onPress={() => setMode(key)}
                    style={[styles.modeButton, mode === key && styles.modeButtonOn]}
                  >
                    <Text style={styles.modeText}>{t(`same.compare.${key}`)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            {mode === 'slide' ? (
              <SlideCompare
                base={{
                  photoId: base.id,
                  label: t('same.compare.thisLabel', { date: baseDate }),
                }}
                other={{ photoId: picked.id, label: formatPublicTaken(picked) ?? t('noDate') }}
              />
            ) : (
              <SideBySide
                base={{
                  photoId: base.id,
                  label: t('same.compare.thisLabel', { date: baseDate }),
                }}
                other={{ photoId: picked.id, label: formatPublicTaken(picked) ?? t('noDate') }}
              />
            )}
            <PickedCard base={base} photo={picked} />
          </View>
        ) : null}

        {hasMatches ? (
          <View style={styles.filters}>
            {seasonApplies ? (
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t('same.filters.seasonLabel')}
                style={styles.seasonRow}
              >
                {(['same', 'all'] as const).map((key) => (
                  <Pressable
                    key={key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: filter.season === key }}
                    onPress={() => setFilter((f) => ({ ...f, season: key }))}
                    style={[styles.seasonButton, filter.season === key && styles.seasonButtonOn]}
                  >
                    <Text style={[styles.seasonText, filter.season === key && styles.seasonTextOn]}>
                      {t(key === 'same' ? 'same.filters.seasonSame' : 'same.filters.seasonAll')}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel={t('same.filters.slotLabel')}
              contentContainerStyle={styles.chips}
            >
              {(['all', ...TIME_SLOTS] as const).map((key) => {
                const on = filter.slot === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => setFilter((f) => ({ ...f, slot: key }))}
                    style={styles.chipTouch}
                  >
                    <View style={[styles.chip, on && styles.chipOn]}>
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>
                        {key === 'all' ? t('same.filters.slotAll') : labels.slot(key)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text style={text.caption}>
              {base.headingDeg != null && baseLabel
                ? tCount(t, 'same.filters.count', shown.length, {
                    label: baseLabel,
                    deg: Math.round(base.headingDeg),
                  })
                : tCount(t, 'same.filters.countPlain', shown.length)}
              {seasonOnly ? t('same.filters.seasonOnly') : ''}
            </Text>
            {slotNote ? <Text style={text.caption}>{t('same.filters.slotNote')}</Text> : null}
          </View>
        ) : null}

        {picked ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityLabel={t('same.strip.label')}
            contentContainerStyle={styles.strip}
          >
            {shown.map((photo) => (
              <StripCard
                key={photo.id}
                photo={photo}
                selected={photo.id === picked.id}
                onPress={() => setSelectedId(photo.id)}
              />
            ))}
          </ScrollView>
        ) : null}

        {view.kind === 'none' || view.kind === 'filtered' ? (
          <View style={styles.empty}>
            <View style={styles.emptyPanes}>
              <View style={styles.emptyPane}>
                <Image
                  source={{ uri: publicImageUrl(base.id, 'thumb') }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  accessibilityLabel={t('same.empty.baseLabel')}
                  style={StyleSheet.absoluteFill}
                />
              </View>
              <View style={[styles.emptyPane, styles.emptyPaneDashed]}>
                <Text style={text.small}>{t('same.empty.pending')}</Text>
              </View>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.emptyTitle}>
                {view.kind === 'none' ? t('same.empty.noneTitle') : t('same.empty.filteredTitle')}
              </Text>
              <Text style={[text.small, styles.centered, { color: colors.muted }]}>
                {view.kind === 'none'
                  ? t('same.empty.noneBody', {
                      radius: SAME_SPOT_RADIUS_M,
                      tolerance: SAME_SPOT_HEADING_TOLERANCE_DEG,
                    })
                  : t('same.empty.filteredBody')}
              </Text>
            </View>
            {view.kind === 'filtered' && sameSpotFilterActive(base, filter) ? (
              <OutlineButton
                label={t('same.empty.filteredAction')}
                onPress={reset}
                style={styles.action}
              />
            ) : null}
            {view.kind === 'none' ? (
              <OutlineButton
                label={t('same.empty.noneAction')}
                onPress={() => router.replace(routes.map)}
                style={styles.action}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** Who took the chosen photo, how it relates to this one, and a link to it. */
function PickedCard({ base, photo }: { base: PublicPhotoDto; photo: PublicPhotoDto }) {
  const { t } = useTranslation('publicPhoto');
  const labels = useLabels();
  const info = sameSpotInfo(base, photo);
  const label = labels.seasonSlot(photo);
  return (
    <View style={styles.picked}>
      <Avatar id={photo.photographer.id} name={photo.photographer.name} size={32} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={styles.pickedName}>
          {photo.photographer.name}
        </Text>
        {info && photo.headingDeg != null ? (
          <Text style={text.caption}>
            {t('same.compare.details', {
              label: label || t('noDate'),
              deg: Math.round(photo.headingDeg),
              diff: info.headingDiffDeg,
              dist: info.distanceM,
            })}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="link"
        onPress={() => router.push(routes.publicPhoto(photo.id))}
        style={styles.pickedLink}
      >
        <Text style={styles.pickedLinkText}>{t('same.compare.view')}</Text>
      </Pressable>
    </View>
  );
}

function StripCard({
  photo,
  selected,
  onPress,
}: {
  photo: PublicPhotoDto;
  selected: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const labels = useLabels();
  const date = formatPublicTaken(photo) ?? t('noDate');
  const label = labels.seasonSlot(photo);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={t('same.strip.item', {
        name: photo.photographer.name,
        date,
        label,
      })}
      onPress={onPress}
      style={styles.card}
    >
      <View style={[styles.thumb, selected && styles.thumbOn]}>
        <Image
          source={{ uri: publicImageUrl(photo.id, 'thumb') }}
          recyclingKey={photo.id}
          contentFit="cover"
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFill}
        />
        {photo.headingDeg != null ? (
          <View style={styles.thumbDeg}>
            <MonoText style={styles.thumbDegText}>{Math.round(photo.headingDeg)}°</MonoText>
          </View>
        ) : null}
      </View>
      <MonoText medium style={styles.cardDate}>
        {date}
      </MonoText>
      {label ? <Text style={styles.cardLabel}>{label}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  topBar: {
    height: 44,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
  },
  topTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
    color: colors.ink,
  },
  topSpacer: { width: 44 },
  content: { paddingHorizontal: spacing.gutter, paddingTop: spacing.sm, gap: spacing.md },
  rule: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.card,
  },
  ruleTitle: { fontSize: 14, lineHeight: 22 },
  compare: { gap: 8 },
  compareHead: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.inset,
    backgroundColor: colors.tabBorder,
  },
  modeButton: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeButtonOn: { backgroundColor: colors.card },
  modeText: { fontSize: 13, color: colors.ink },
  picked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.card,
  },
  pickedName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  pickedLink: { height: 44, paddingHorizontal: 4, justifyContent: 'center' },
  pickedLinkText: { fontSize: 13, fontWeight: '500', color: colors.link },
  filters: { gap: 8 },
  seasonRow: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: 12,
    backgroundColor: colors.tabBorder,
  },
  seasonButton: {
    flex: 1,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seasonButtonOn: { backgroundColor: colors.card },
  seasonText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  seasonTextOn: { fontWeight: '700' },
  chips: { gap: 6 },
  chipTouch: { height: 44, justifyContent: 'center' },
  chip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 13, color: colors.ink },
  chipTextOn: { color: colors.onInk },
  strip: { gap: 8, padding: 2 },
  card: { width: 104, gap: 4 },
  thumb: {
    width: 104,
    height: 104,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbOn: { borderColor: colors.ink },
  thumbDeg: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  thumbDegText: { fontSize: 10, color: colors.onInk },
  cardDate: { fontSize: 12 },
  cardLabel: { fontSize: 11, color: colors.muted },
  empty: { gap: 14, padding: 16, borderRadius: 18, backgroundColor: colors.card },
  emptyPanes: { flexDirection: 'row', gap: 4 },
  emptyPane: {
    flex: 1,
    height: 150,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPaneDashed: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  emptyTitle: { ...text.cardTitle, textAlign: 'center' },
  centered: { textAlign: 'center' },
  action: { height: 44 },
  unavailable: { gap: 10, padding: 16, borderRadius: 18, backgroundColor: colors.card },
});

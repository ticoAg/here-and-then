import { sortPublicPhotos, type ExploreTab } from '@hereandthen/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { tCount } from '@/i18n/count';
import { formatNumber } from '@/ui/format';
import { Notice } from '@/ui/Notice';
import { colors, radii, text } from '@/ui/theme';

import { CARD_GAP, CARD_WIDTH, PublicPhotoCard } from './PublicPhotoCard';
import { PublicPhotoViewer } from './PublicPhotoViewer';
import type { Explore } from './useExplore';

const TABS: readonly ExploreTab[] = ['photos', 'routes', 'blogs'];
const LIST_HEIGHT = 124;

/**
 * Content of the map's bottom panel under the public layer (prototype 11): how many public
 * photos and photographers the searched area has, the 照片 / 路线 / 游记 switch and the photo
 * cards. 路线 and 游记 arrive with the travel notes (M4) and show an empty state.
 */
export function ExplorePanel({
  explore,
  available,
  onSelectPhoto,
}: {
  explore: Explore;
  /** A server is configured. Without one the panel only explains that. */
  available: boolean;
  /** A card was tapped: the map centres on that photo. */
  onSelectPhoto: (id: string) => void;
}) {
  const { t } = useTranslation('explore');
  const { state } = explore;
  const { result } = state;
  const photos = useMemo(() => sortPublicPhotos(result?.photos ?? []), [result]);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const viewing = useMemo(() => photos.find((p) => p.id === viewerId) ?? null, [photos, viewerId]);

  const list = useRef<FlatList>(null);
  const selectedIndex = photos.findIndex((p) => p.id === state.selectedId);
  // A marker was tapped: bring its card into view.
  useEffect(() => {
    if (state.tab !== 'photos' || selectedIndex < 0) return;
    const timer = setTimeout(() => {
      try {
        list.current?.scrollToIndex({ index: selectedIndex, viewPosition: 0.5, animated: true });
      } catch {
        // The list is not laid out yet; the card stays where it is.
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedIndex, state.tab, state.selectedId]);

  const openViewer = useCallback((id: string) => setViewerId(id), []);
  const closeViewer = useCallback(() => setViewerId(null), []);

  const summary = result
    ? [
        tCount(t, 'panel.photos', result.total, { n: formatNumber(result.total) }),
        tCount(t, 'panel.photographers', result.photographers, {
          n: formatNumber(result.photographers),
        }),
      ].join(' · ')
    : null;

  return (
    <View accessibilityLabel={t('panel.label')} style={styles.panel}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={styles.title}>
          {available ? (summary ?? t('panel.loading')) : t('panel.label')}
        </Text>
        {available && state.status === 'loading' ? <ActivityIndicator size="small" /> : null}
      </View>

      <View accessibilityRole="tablist" accessibilityLabel={t('tabs.label')} style={styles.tabs}>
        {TABS.map((tab) => {
          const on = state.tab === tab;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => explore.setTab(tab)}
              style={[styles.tab, on && styles.tabOn]}
            >
              <Text style={[styles.tabText, on && styles.tabTextOn]}>{t(`tabs.${tab}`)}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.body}>
        {!available ? (
          <Notice tone="warn">{t('state.notConfigured')}</Notice>
        ) : state.tab !== 'photos' ? (
          <Text style={[text.small, styles.empty]}>{t(`later.${state.tab}`)}</Text>
        ) : state.status === 'error' && state.error ? (
          <Notice
            tone="error"
            action={{ label: t('state.retry'), onPress: explore.retry, filled: true }}
          >
            {t(`state.${state.error}`)}
          </Notice>
        ) : !result ? (
          <View style={styles.loading}>
            <ActivityIndicator />
          </View>
        ) : photos.length === 0 ? (
          <Text style={[text.small, styles.empty]}>{t('empty')}</Text>
        ) : (
          <>
            {result.truncated ? (
              <Text style={text.caption}>{t('panel.truncated', { n: photos.length })}</Text>
            ) : null}
            <FlatList
              ref={list}
              horizontal
              data={photos}
              keyExtractor={(p) => p.id}
              renderItem={({ item }) => (
                <PublicPhotoCard
                  photo={item}
                  selected={item.id === state.selectedId}
                  onPress={onSelectPhoto}
                  onOpen={openViewer}
                />
              )}
              getItemLayout={(_, index) => ({
                length: CARD_WIDTH + CARD_GAP,
                offset: (CARD_WIDTH + CARD_GAP) * index,
                index,
              })}
              ItemSeparatorComponent={Gap}
              initialNumToRender={6}
              windowSize={5}
              showsHorizontalScrollIndicator={false}
              style={styles.list}
            />
          </>
        )}
      </View>

      <PublicPhotoViewer photo={viewing} onClose={closeViewer} />
    </View>
  );
}

function Gap() {
  return <View style={{ width: CARD_GAP }} />;
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  tabs: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: 2,
    padding: 2,
    borderRadius: radii.inset,
    backgroundColor: colors.tabBorder,
  },
  tab: { height: 32, paddingHorizontal: 14, borderRadius: radii.chip, justifyContent: 'center' },
  tabOn: { backgroundColor: colors.card },
  tabText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  tabTextOn: { fontWeight: '700' },
  body: { minHeight: LIST_HEIGHT, gap: 6 },
  list: { height: LIST_HEIGHT, flexGrow: 0 },
  empty: { paddingVertical: 8 },
  loading: { height: LIST_HEIGHT - 20, alignItems: 'center', justifyContent: 'center' },
});

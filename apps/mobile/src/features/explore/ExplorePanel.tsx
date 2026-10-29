import {
  routesOf,
  sortPublicPhotos,
  type ExploreTab,
  type PublicBlogSummaryDto,
} from '@hereandthen/core';
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { tCount } from '@/i18n/count';
import { formatNumber } from '@/ui/format';
import { Notice } from '@/ui/Notice';
import { colors, radii, text } from '@/ui/theme';

import {
  BLOG_CARD_GAP,
  BLOG_CARD_WIDTH,
  PublicBlogCard,
  PublicRouteCard,
  ROUTE_CARD_WIDTH,
} from './PublicBlogCards';
import { CARD_GAP, CARD_WIDTH, PublicPhotoCard } from './PublicPhotoCard';
import type { Explore } from './useExplore';
import type { ExploreBlogs } from './useExploreBlogs';

const TABS: readonly ExploreTab[] = ['photos', 'routes', 'blogs'];
const LIST_HEIGHT = 124;

/**
 * Content of the map's bottom panel under the public layer (prototype 11): how many public
 * photos and photographers the searched area has, the 照片 / 路线 / 游记 switch and the cards of
 * the selected kind. Photo cards come from `explore`; route and blog cards are the public blogs
 * of the searched area (`blogs`), the same list shown two ways.
 */
export function ExplorePanel({
  explore,
  blogs,
  available,
  onPressPhoto,
  onPressBlog,
}: {
  explore: Explore;
  blogs: ExploreBlogs;
  /** A server is configured. Without one the panel only explains that. */
  available: boolean;
  /** A photo card was tapped: the map centres on that photo and its detail opens. */
  onPressPhoto: (id: string) => void;
  /** A route or travel note card was tapped: the map shows its route and screen 22 opens. */
  onPressBlog: (blog: PublicBlogSummaryDto) => void;
}) {
  const { t } = useTranslation('explore');
  const { state } = explore;
  const tab = state.tab;
  const photos = useMemo(() => sortPublicPhotos(state.result?.photos ?? []), [state.result]);
  const blogResult = blogs.state.result;
  const routes = useMemo(() => routesOf(blogResult?.blogs ?? []), [blogResult]);
  const blogList = blogResult?.blogs ?? [];
  const selectedBlogId = blogs.state.selectedId;

  const photoSummary = state.result
    ? [
        tCount(t, 'panel.photos', state.result.total, { n: formatNumber(state.result.total) }),
        tCount(t, 'panel.photographers', state.result.photographers, {
          n: formatNumber(state.result.photographers),
        }),
      ].join(' · ')
    : null;
  const blogSummary = blogResult
    ? tab === 'routes'
      ? tCount(t, 'panel.routes', routes.length, { n: formatNumber(routes.length) })
      : tCount(t, 'panel.blogs', blogResult.total, { n: formatNumber(blogResult.total) })
    : null;
  const summary = tab === 'photos' ? photoSummary : blogSummary;
  const loading = tab === 'photos' ? state.status === 'loading' : blogs.state.status === 'loading';

  return (
    <View accessibilityLabel={t('panel.label')} style={styles.panel}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={styles.title}>
          {available
            ? (summary ?? t(tab === 'photos' ? 'panel.loading' : 'panel.loadingBlogs'))
            : t('panel.label')}
        </Text>
        {available && loading ? <ActivityIndicator size="small" /> : null}
      </View>

      <View accessibilityRole="tablist" accessibilityLabel={t('tabs.label')} style={styles.tabs}>
        {TABS.map((id) => {
          const on = tab === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => explore.setTab(id)}
              style={[styles.tab, on && styles.tabOn]}
            >
              <Text style={[styles.tabText, on && styles.tabTextOn]}>{t(`tabs.${id}`)}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.body}>
        {!available ? (
          <Notice tone="warn">{t('state.notConfigured')}</Notice>
        ) : tab === 'photos' ? (
          state.status === 'error' && state.error ? (
            <Failure error={state.error} onRetry={explore.retry} />
          ) : !state.result ? (
            <Loading />
          ) : photos.length === 0 ? (
            <Text style={[text.small, styles.empty]}>{t('empty')}</Text>
          ) : (
            <>
              {state.result.truncated ? (
                <Text style={text.caption}>{t('panel.truncated', { n: photos.length })}</Text>
              ) : null}
              <Cards
                data={photos}
                itemWidth={CARD_WIDTH}
                gap={CARD_GAP}
                selectedId={state.selectedId}
                idOf={(p) => p.id}
                render={(p) => (
                  <PublicPhotoCard
                    photo={p}
                    selected={p.id === state.selectedId}
                    onPress={onPressPhoto}
                  />
                )}
              />
            </>
          )
        ) : blogs.state.status === 'error' && blogs.state.error ? (
          <Failure error={blogs.state.error} onRetry={blogs.retry} />
        ) : !blogResult ? (
          <Loading />
        ) : (tab === 'routes' ? routes : blogList).length === 0 ? (
          <Text style={[text.small, styles.empty]}>
            {t(tab === 'routes' ? 'emptyRoutes' : 'emptyBlogs')}
          </Text>
        ) : (
          <>
            {blogResult.nextCursor ? (
              <Text style={text.caption}>{t('panel.blogsTruncated', { n: blogList.length })}</Text>
            ) : null}
            {tab === 'routes' ? (
              <Cards
                data={routes}
                itemWidth={ROUTE_CARD_WIDTH}
                gap={BLOG_CARD_GAP}
                selectedId={selectedBlogId}
                idOf={(b) => b.id}
                render={(b) => (
                  <PublicRouteCard
                    blog={b}
                    selected={b.id === selectedBlogId}
                    onPress={onPressBlog}
                  />
                )}
              />
            ) : (
              <Cards
                data={blogList}
                itemWidth={BLOG_CARD_WIDTH}
                gap={BLOG_CARD_GAP}
                selectedId={selectedBlogId}
                idOf={(b) => b.id}
                render={(b) => (
                  <PublicBlogCard
                    blog={b}
                    selected={b.id === selectedBlogId}
                    onPress={onPressBlog}
                  />
                )}
              />
            )}
          </>
        )}
      </View>
    </View>
  );
}

function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator />
    </View>
  );
}

function Failure({
  error,
  onRetry,
}: {
  error: 'notConfigured' | 'offline' | 'timeout' | 'server' | 'badResponse';
  onRetry: () => void;
}) {
  const { t } = useTranslation('explore');
  return (
    <Notice tone="error" action={{ label: t('state.retry'), onPress: onRetry, filled: true }}>
      {t(`state.${error}`)}
    </Notice>
  );
}

/** A horizontal row of equally wide cards that scrolls the selected one into view. */
function Cards<T>({
  data,
  itemWidth,
  gap,
  selectedId,
  idOf,
  render,
}: {
  data: readonly T[];
  itemWidth: number;
  gap: number;
  selectedId: string | null;
  idOf: (item: T) => string;
  render: (item: T) => ReactElement;
}) {
  const list = useRef<FlatList<T>>(null);
  const selectedIndex = data.findIndex((item) => idOf(item) === selectedId);
  // A marker was tapped: bring its card into view.
  useEffect(() => {
    if (selectedIndex < 0) return;
    const timer = setTimeout(() => {
      try {
        list.current?.scrollToIndex({ index: selectedIndex, viewPosition: 0.5, animated: true });
      } catch {
        // The list is not laid out yet; the card stays where it is.
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedIndex, selectedId]);

  return (
    <FlatList
      ref={list}
      horizontal
      data={data as T[]}
      keyExtractor={idOf}
      renderItem={({ item }) => render(item)}
      getItemLayout={(_, index) => ({
        length: itemWidth + gap,
        offset: (itemWidth + gap) * index,
        index,
      })}
      ItemSeparatorComponent={() => <View style={{ width: gap }} />}
      initialNumToRender={6}
      windowSize={5}
      showsHorizontalScrollIndicator={false}
      style={styles.list}
    />
  );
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

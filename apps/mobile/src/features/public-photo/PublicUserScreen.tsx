import Ionicons from '@expo/vector-icons/Ionicons';
import {
  decodePageCursor,
  PHOTO_PAGE_DEFAULT_LIMIT,
  publicUserPath,
  shortPublicDate,
  type PublicBlogSummaryDto,
  type PublicPhotoDto,
  type PublicUserDto,
} from '@hereandthen/core';
import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { publicImageUrl } from '@/features/explore';
import { ContentApiError, getContent } from '@/features/public-content';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { OutlineButton } from '@/ui/Buttons';
import { colors, radii, spacing, text } from '@/ui/theme';

import { Avatar, BackButton, FollowButton, StateScreen } from './shared';
import { useContentResource } from './useContentResource';
import { useFollow } from './useFollow';

type Tab = 'photos' | 'blogs';

const COLUMNS = 3;
const GAP = 4;

/**
 * 24 拍摄者主页 (prototype Photographer): the photographer's name, three counts, 关注, and the
 * segmented 照片 / 游记. Photos are a 3-column grid, newest first, paged with the cursor of
 * `GET /public/users/:id`; the 实地 pill is the server's `onSitePhotoIds`. Blogs are the first page
 * the profile carries. The prototype's bio and city are not in the data and are left out.
 */
export function PublicUserScreen({ id }: { id: string }) {
  const { state, reload, update, touch, refresh } = useContentResource<PublicUserDto>(
    id ? `${publicUserPath(id)}?limit=${PHOTO_PAGE_DEFAULT_LIMIT}` : null,
  );
  if (!id) return <StateScreen state={{ status: 'notFound' }} gone="userGone" onRetry={reload} />;
  if (state.status !== 'ready')
    return <StateScreen state={state} gone="userGone" onRetry={reload} />;
  return <Profile first={state.data} update={update} touch={touch} refresh={refresh} />;
}

function Profile({
  first,
  update,
  touch,
  refresh,
}: {
  first: PublicUserDto;
  update: (change: (d: PublicUserDto) => PublicUserDto) => void;
  touch: () => void;
  refresh: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tileSize = Math.floor((width - 2 * spacing.gutter - (COLUMNS - 1) * GAP) / COLUMNS);
  const [tab, setTab] = useState<Tab>('photos');
  const { user, counts, viewer } = first;

  // More pages of photos, appended to the first (which `update` keeps current for the viewer).
  const [more, setMore] = useState<{
    photos: PublicPhotoDto[];
    onSite: string[];
    cursor: string | null;
    failed: boolean;
    loading: boolean;
  }>({ photos: [], onSite: [], cursor: first.nextCursor, failed: false, loading: false });
  const loadingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || !more.cursor || !decodePageCursor(more.cursor)) return;
    loadingRef.current = true;
    setMore((m) => ({ ...m, loading: true, failed: false }));
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const page = await getContent<PublicUserDto>(
        `${publicUserPath(user.id)}?limit=${PHOTO_PAGE_DEFAULT_LIMIT}&cursor=${encodeURIComponent(more.cursor)}`,
        { signal: controller.signal, auth: 'optional' },
      );
      setMore((m) => ({
        photos: [...m.photos, ...page.photos],
        onSite: [...m.onSite, ...(page.onSitePhotoIds ?? [])],
        cursor: page.nextCursor,
        failed: false,
        loading: false,
      }));
    } catch (e) {
      if (!(e instanceof ContentApiError && e.kind === 'aborted')) {
        setMore((m) => ({ ...m, loading: false, failed: true }));
      }
    } finally {
      loadingRef.current = false;
    }
  }, [more.cursor, user.id]);

  const photos = useMemo(() => [...first.photos, ...more.photos], [first.photos, more.photos]);
  const onSite = useMemo(
    () => new Set([...(first.onSitePhotoIds ?? []), ...more.onSite]),
    [first.onSitePhotoIds, more.onSite],
  );

  const follow = useFollow({
    userId: user.id,
    following: viewer?.following ?? null,
    touch,
    refresh,
    onChange: (following, followerCount) =>
      update((d) => {
        const was = d.viewer?.following ?? false;
        const followers =
          followerCount ?? Math.max(0, d.counts.followers + (following ? 1 : 0) - (was ? 1 : 0));
        return {
          ...d,
          counts: { ...d.counts, followers },
          viewer: { following, isSelf: d.viewer?.isSelf ?? false },
        };
      }),
  });

  const share = async () => {
    try {
      const link = Linking.createURL(`/public/user/${encodeURIComponent(user.id)}`);
      await Share.share({ message: `${t('user.shareMessage', { name: user.name })}\n${link}` });
    } catch {
      Alert.alert(t('photo.share.failed'));
    }
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.topBar}>
        <BackButton />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('user.share')}
          onPress={() => void share()}
          style={styles.topButton}
        >
          <Ionicons name="share-outline" size={22} color={colors.ink} />
        </Pressable>
      </View>

      <View style={styles.card}>
        <View style={styles.identity}>
          <Avatar id={user.id} name={user.name} size={64} />
          <Text style={styles.name} numberOfLines={2} accessibilityRole="header">
            {user.name}
          </Text>
        </View>
        <View style={styles.stats}>
          <Stat value={counts.photos} label={t('user.stats.photos')} />
          <Stat value={counts.blogs} label={t('user.stats.blogs')} />
          <Stat value={counts.followers} label={t('user.stats.followers')} />
        </View>
        {viewer?.isSelf ? null : (
          <FollowButton
            large
            following={viewer?.following ?? false}
            busy={follow.busy}
            onPress={() => void follow.toggle()}
          />
        )}
      </View>

      <View
        accessibilityRole="tablist"
        accessibilityLabel={t('user.tabs.label')}
        style={styles.segmented}
      >
        {(['photos', 'blogs'] as const).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={[styles.segment, tab === key && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, tab === key && styles.segmentTextOn]}>
              {t(`user.tabs.${key}`)}{' '}
              <MonoText style={styles.segmentCount}>
                {formatNumber(key === 'photos' ? counts.photos : counts.blogs)}
              </MonoText>
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === 'photos' && photos.length > 0 ? (
        <Text style={text.caption}>{t('user.photosHint')}</Text>
      ) : null}
    </View>
  );

  const bottom = insets.bottom + spacing.lg;

  if (tab === 'blogs') {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <FlatList
          key="blogs"
          data={first.blogs}
          keyExtractor={(b) => b.id}
          ListHeaderComponent={header}
          renderItem={({ item }) => <BlogRow blog={item} />}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          ListEmptyComponent={
            <EmptyCard
              title={t('user.empty.blogsTitle')}
              body={t('user.empty.blogsBody', { name: user.name })}
              action={{ label: t('user.empty.viewPhotos'), onPress: () => setTab('photos') }}
            />
          }
          ListFooterComponent={
            counts.blogs > first.blogs.length && first.blogs.length > 0 ? (
              <Text style={[text.caption, styles.footer]}>
                {t('user.blog.latest', { n: first.blogs.length })}
              </Text>
            ) : undefined
          }
          contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
          showsVerticalScrollIndicator={false}
        />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <FlatList
        key="photos"
        data={photos}
        numColumns={COLUMNS}
        keyExtractor={(p) => p.id}
        columnWrapperStyle={{ gap: GAP }}
        ItemSeparatorComponent={() => <View style={{ height: GAP }} />}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <PhotoTile photo={item} size={tileSize} onSite={onSite.has(item.id)} />
        )}
        ListEmptyComponent={
          <EmptyCard
            title={t('user.empty.photosTitle')}
            body={t('user.empty.photosBody', { name: user.name })}
          />
        }
        ListFooterComponent={
          photos.length > 0 ? (
            <View style={styles.footer}>
              <Text style={text.caption}>
                {t('user.shown', {
                  shown: photos.length,
                  total: Math.max(counts.photos, photos.length),
                })}
              </Text>
              {more.loading ? <ActivityIndicator color={colors.ink} /> : null}
              {more.failed ? (
                <OutlineButton
                  label={t('user.loadMore')}
                  onPress={() => void loadMore()}
                  style={styles.loadMore}
                />
              ) : null}
            </View>
          ) : undefined
        }
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (!more.failed) void loadMore();
        }}
        contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.stat}>
      <MonoText medium style={styles.statValue}>
        {formatNumber(value)}
      </MonoText>
      <Text style={text.caption}>{label}</Text>
    </View>
  );
}

function PhotoTile({
  photo,
  size,
  onSite,
}: {
  photo: PublicPhotoDto;
  size: number;
  onSite: boolean;
}) {
  const { t } = useTranslation('publicPhoto');
  const date = photo.takenDate ? shortPublicDate(photo.takenDate, new Date().getFullYear()) : null;
  const label = photo.takenDate
    ? t(onSite ? 'user.tileOnSite' : 'user.tile', { date: photo.takenDate })
    : t('user.tileNoDate');
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => router.push(routes.publicPhoto(photo.id))}
      style={[styles.tile, { width: size }]}
    >
      <Image
        source={{ uri: publicImageUrl(photo.id, 'thumb') }}
        recyclingKey={photo.id}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={100}
        style={StyleSheet.absoluteFill}
      />
      {onSite ? (
        <View style={styles.tilePill}>
          <Ionicons name="checkmark" size={10} color={colors.ink} />
          <Text style={styles.tilePillText}>{t('photo.onSite')}</Text>
        </View>
      ) : null}
      {date ? (
        <View style={styles.tileDate}>
          <MonoText style={styles.tileDateText}>{date}</MonoText>
        </View>
      ) : null}
    </Pressable>
  );
}

function BlogRow({ blog }: { blog: PublicBlogSummaryDto }) {
  const { t } = useTranslation('publicPhoto');
  const date = blog.startDate ?? new Date(blog.publishedAt).toISOString().slice(0, 10);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={blog.title}
      onPress={() => router.push(routes.publicBlog(blog.id))}
      style={styles.blog}
    >
      <View style={styles.blogCover}>
        {blog.coverPhotoId ? (
          <Image
            source={{ uri: publicImageUrl(blog.coverPhotoId, 'thumb') }}
            contentFit="cover"
            cachePolicy="memory-disk"
            accessibilityLabel={t('user.blog.noCover')}
            accessible={false}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
      <View style={styles.blogText}>
        <Text style={styles.blogTitle} numberOfLines={3}>
          {blog.title}
        </Text>
        <View style={{ gap: 4 }}>
          <Text style={styles.blogMeta}>
            {[
              blog.dayCount > 0 ? tCount(t, 'user.blog.days', blog.dayCount) : '',
              blog.stops.length > 0 ? tCount(t, 'user.blog.stops', blog.stops.length) : '',
            ]
              .filter((x) => x !== '')
              .join(' · ')}
          </Text>
          <MonoText style={styles.blogDate}>{date}</MonoText>
        </View>
      </View>
    </Pressable>
  );
}

function EmptyCard({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Ionicons name="document-text-outline" size={26} color={colors.muted} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={[text.small, styles.emptyBody]}>{body}</Text>
      {action ? (
        <OutlineButton label={action.label} onPress={action.onPress} style={styles.emptyAction} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter },
  header: { gap: spacing.md, paddingBottom: spacing.sm },
  topBar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: -10,
  },
  topButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  card: { gap: 12, padding: 16, borderRadius: 18, backgroundColor: colors.card },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { flex: 1, fontSize: 22, lineHeight: 30, fontWeight: '700', color: colors.ink },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: 18 },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: 12,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  segmentTextOn: { fontWeight: '700' },
  segmentCount: { fontSize: 12, color: colors.muted },
  tile: {
    height: 116,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  tilePill: {
    position: 'absolute',
    left: 5,
    top: 5,
    height: 18,
    paddingLeft: 4,
    paddingRight: 5,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  tilePillText: { fontSize: 10, color: colors.ink },
  tileDate: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  tileDateText: { fontSize: 10, color: colors.onInk },
  footer: { alignItems: 'center', gap: 8, paddingTop: 12 },
  loadMore: { alignSelf: 'stretch', height: 44 },
  blog: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  blogCover: {
    width: 96,
    height: 96,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  blogText: { flex: 1, minWidth: 0, justifyContent: 'space-between', paddingVertical: 2 },
  blogTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  blogMeta: { fontSize: 12, color: colors.inkSoft },
  blogDate: { fontSize: 12, color: colors.muted },
  empty: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 36,
    paddingHorizontal: 24,
    borderRadius: 18,
    backgroundColor: colors.card,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { ...text.cardTitle, textAlign: 'center' },
  emptyBody: { textAlign: 'center', color: colors.muted },
  emptyAction: { alignSelf: 'stretch', height: 44, marginTop: 4 },
});

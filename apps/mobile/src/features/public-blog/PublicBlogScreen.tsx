import Ionicons from '@expo/vector-icons/Ionicons';
import {
  blogFacts,
  plannedPlacesFromStops,
  webBlogPath,
  type PublicBlogDto,
  type PublicViewerDto,
} from '@hereandthen/core';
import { validateDoc } from '@hereandthen/blog-schema';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { requestSignIn } from '@/features/account/account-store';
import { publicImageUrl } from '@/features/explore/public-api-client';
import { putPlannedPlaces } from '@/navigation/planned-places-handoff';
import { routes } from '@/navigation/routes';
import { webUrl } from '@/platform/app-config';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing } from '@/ui/theme';

import { setBlogFavorite, setFollowing } from './blog-client';
import { BlogDocView } from './BlogDocView';
import { CommentsSheet } from './CommentsSheet';
import { RouteDrawing } from './RouteDrawing';
import { usePublicBlog, type PublicBlog } from './usePublicBlog';
import { tCount } from '@/i18n/count';

const COVER_HEIGHT = 260;
const AVATAR_BG = '#9DB59A';
const NO_VIEWER: PublicViewerDto = { favorited: false, following: false, isAuthor: false };

const goBack = () => (router.canGoBack() ? router.back() : router.replace(routes.map));

/**
 * 22 他人的游记: a public blog by someone else. The Worker sends the public version (only
 * photos that are public now, no stops inside the author's privacy zones); this screen draws it:
 * cover, title, author with 关注, the stats, the route and 用这条路线开始我的旅程, 路线要点, the
 * 沿途 text, and the bottom bar with favorite, comments and 复制路线. States: loading, 404 (这篇游记已不再
 * 公开), offline or error with a retry, and no server.
 */
export function PublicBlogScreen({ id }: { id: string }) {
  const blog = usePublicBlog(id);
  const { state } = blog;
  if (state.status === 'ready') return <ReadyView id={id} data={state.data} blog={blog} />;
  return <Placeholder id={id} blog={blog} />;
}

// --- loading, gone, error ------------------------------------------------------------------------

function CircleButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.circle, pressed && { opacity: 0.8 }]}
    >
      <Ionicons name={icon} size={22} color={colors.ink} />
    </Pressable>
  );
}

function Placeholder({ blog }: { id: string; blog: PublicBlog }) {
  const { t } = useTranslation('publicBlog');
  const insets = useSafeAreaInsets();
  const { state } = blog;
  return (
    <View style={styles.root}>
      <View style={[styles.topRow, { top: insets.top + 8 }]}>
        <CircleButton icon="chevron-back" label={t('back')} onPress={goBack} />
      </View>
      <View style={styles.center}>
        {state.status === 'loading' ? (
          <>
            <ActivityIndicator />
            <Text style={styles.centerText}>{t('state.loading')}</Text>
          </>
        ) : state.status === 'gone' ? (
          <>
            <Ionicons name="lock-closed-outline" size={36} color={colors.faint} />
            <Text style={styles.centerTitle}>{t('state.goneTitle')}</Text>
            <Text style={styles.centerText}>{t('state.goneBody')}</Text>
          </>
        ) : state.status === 'error' ? (
          <View style={styles.errorBox}>
            <Notice
              tone={state.error === 'notConfigured' ? 'warn' : 'error'}
              action={
                state.error === 'notConfigured'
                  ? undefined
                  : { label: t('state.retry'), onPress: blog.reload, filled: true }
              }
            >
              {t(`state.${state.error}`)}
            </Notice>
          </View>
        ) : null}
      </View>
    </View>
  );
}

// --- the blog ------------------------------------------------------------------------------------

function ReadyView({ id, data, blog }: { id: string; data: PublicBlogDto; blog: PublicBlog }) {
  const { t } = useTranslation('publicBlog');
  const insets = useSafeAreaInsets();
  const { blog: summary } = data;
  const facts = useMemo(() => blogFacts(summary), [summary]);
  const photos = useMemo(() => new Map(data.photos.map((p) => [p.id, p])), [data.photos]);
  const checked = useMemo(() => validateDoc(data.doc), [data.doc]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const busy = useRef({ favorite: false, follow: false });

  const viewer = data.viewer ?? NO_VIEWER;
  const shareUrl = webUrl(webBlogPath(id));

  const share = () => {
    if (!shareUrl) return;
    void Share.share(
      Platform.OS === 'ios'
        ? { message: summary.title, url: shareUrl }
        : { message: `${summary.title}\n${shareUrl}` },
    ).catch(() => {});
  };

  /**
   * Both toggles send the state they want, so a repeat is harmless. The screen changes at once;
   * a failure puts the old state back and says so. Signed out, the sign-in screen opens first.
   */
  const toggleFavorite = async () => {
    if (busy.current.favorite) return;
    busy.current.favorite = true;
    try {
      if (!(await requestSignIn('account'))) return;
      const before = { viewer, count: summary.favoriteCount };
      const favorited = !viewer.favorited;
      blog.touch();
      blog.patch((d) => ({
        ...d,
        blog: { ...d.blog, favoriteCount: Math.max(0, before.count + (favorited ? 1 : -1)) },
        viewer: { ...(d.viewer ?? NO_VIEWER), favorited },
      }));
      try {
        const answer = await setBlogFavorite(id, favorited);
        blog.patch((d) => ({
          ...d,
          blog: { ...d.blog, favoriteCount: answer.count },
          viewer: { ...(d.viewer ?? NO_VIEWER), favorited: answer.favorited },
        }));
      } catch {
        blog.patch((d) => ({
          ...d,
          blog: { ...d.blog, favoriteCount: before.count },
          viewer: { ...(d.viewer ?? NO_VIEWER), favorited: before.viewer.favorited },
        }));
        Alert.alert(t('bar.favoriteFailed'));
      }
      // Read the server's state once the change has settled (counts, and the flags of a reload
      // that was ignored while the toggle was under way).
      void blog.refresh();
    } finally {
      busy.current.favorite = false;
    }
  };

  const toggleFollow = async () => {
    if (busy.current.follow) return;
    busy.current.follow = true;
    try {
      if (!(await requestSignIn('account'))) return;
      const was = viewer.following;
      const following = !was;
      blog.touch();
      blog.patch((d) => ({ ...d, viewer: { ...(d.viewer ?? NO_VIEWER), following } }));
      try {
        const answer = await setFollowing(summary.author.id, following);
        blog.patch((d) => ({
          ...d,
          viewer: { ...(d.viewer ?? NO_VIEWER), following: answer.following },
        }));
      } catch {
        blog.patch((d) => ({ ...d, viewer: { ...(d.viewer ?? NO_VIEWER), following: was } }));
        Alert.alert(t('followFailed'));
      }
      void blog.refresh();
    } finally {
      busy.current.follow = false;
    }
  };

  const copyRoute = () => {
    const places = plannedPlacesFromStops(summary.stops);
    if (places.length === 0) {
      Alert.alert(t('copyEmptyTitle'), t('copyEmptyBody'));
      return;
    }
    router.push(routes.newTrip({ plannedRequestId: putPlannedPlaces(places) }));
  };

  const setCommentCount = useCallback(
    (n: number) => blog.patch((d) => ({ ...d, blog: { ...d.blog, commentCount: n } })),
    // `patch` is stable (a dispatch wrapper).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blog.patch],
  );
  const closeComments = useCallback(() => setCommentsOpen(false), []);

  const authorInitial = Array.from(summary.author.name.trim())[0]?.toUpperCase() ?? '?';
  const dates =
    summary.startDate && summary.endDate && summary.startDate !== summary.endDate
      ? `${summary.startDate} – ${summary.endDate}`
      : (summary.startDate ?? '');

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.cover}>
          {summary.coverPhotoId ? (
            <Image
              source={{ uri: publicImageUrl(summary.coverPhotoId, 'display') }}
              accessibilityLabel={t('cover')}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <View style={[StyleSheet.absoluteFill, styles.noCover]}>
              <Ionicons name="image-outline" size={40} color={colors.placeholder} />
            </View>
          )}
        </View>

        <View style={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>
            {summary.title}
          </Text>

          <View style={styles.authorRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('authorOpen', { name: summary.author.name })}
              onPress={() => router.push(routes.publicUser(summary.author.id))}
              style={styles.author}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{authorInitial}</Text>
              </View>
              <View style={styles.authorText}>
                <Text numberOfLines={1} style={styles.authorName}>
                  {summary.author.name}
                </Text>
                {dates ? (
                  <MonoText numberOfLines={1} style={styles.authorMeta}>
                    {dates}
                  </MonoText>
                ) : null}
              </View>
            </Pressable>
            {viewer.isAuthor ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: viewer.following }}
                accessibilityLabel={t(viewer.following ? 'unfollowLabel' : 'followLabel', {
                  name: summary.author.name,
                })}
                onPress={() => void toggleFollow()}
                style={[styles.follow, viewer.following && styles.followOn]}
              >
                <Text style={[styles.followText, viewer.following && styles.followTextOn]}>
                  {t(viewer.following ? 'following' : 'follow')}
                </Text>
              </Pressable>
            )}
          </View>

          <View accessibilityLabel={t('stats.label')} style={styles.stats}>
            <Stat value={tCount(t, 'stats.days', facts.days)} label={t('stats.trip')} wide />
            <Stat value={facts.kilometers ?? '–'} label={t('stats.km')} />
            <Stat value={formatNumber(facts.stops)} label={t('stats.stops')} />
            <Stat value={formatNumber(facts.photos)} label={t('stats.photos')} />
          </View>

          {summary.stops.length > 0 ? (
            <View style={styles.figure}>
              <RouteDrawing
                stops={summary.stops}
                label={t('route.label', { names: summary.stops.map((s) => s.name).join(', ') })}
              />
              <Pressable
                accessibilityRole="button"
                onPress={copyRoute}
                style={({ pressed }) => [styles.copyOutline, pressed && { opacity: 0.8 }]}
              >
                <Ionicons name="git-branch-outline" size={18} color={colors.ink} />
                <Text style={styles.copyOutlineText}>{t('copyTrip')}</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={styles.muted}>{t('route.empty')}</Text>
          )}

          {summary.stops.length > 0 ? (
            <View>
              <Text accessibilityRole="header" style={styles.h2}>
                {t('facts.title')}
              </Text>
              <View>
                {facts.start ? (
                  <Fact
                    label={t('facts.start')}
                    value={[facts.start.name, facts.start.date].filter(Boolean).join(' · ')}
                  />
                ) : null}
                {facts.end ? (
                  <Fact
                    label={t('facts.end')}
                    value={[facts.end.name, facts.end.date].filter(Boolean).join(' · ')}
                  />
                ) : null}
                <Fact
                  label={t('facts.total')}
                  value={
                    facts.kilometers
                      ? tCount(t, 'facts.totalKm', facts.days, { km: facts.kilometers })
                      : tCount(t, 'facts.totalNoKm', facts.days)
                  }
                />
                {facts.onSiteStops > 0 ? (
                  <Fact
                    label={t('facts.onSite')}
                    value={t('facts.onSiteValue', { n: facts.onSiteStops, total: facts.stops })}
                    last
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          <View>
            <Text accessibilityRole="header" style={styles.h2}>
              {t('along')}
            </Text>
            {checked.ok && checked.doc.content.some((day) => day.content.length > 0) ? (
              <BlogDocView
                doc={checked.doc}
                photos={photos}
                stops={summary.stops}
                onOpenPhoto={(photoId) => router.push(routes.publicPhoto(photoId))}
                onOpenPlace={(place) =>
                  router.push(
                    routes.place({
                      provider: place.provider,
                      providerId: place.providerId,
                      lat: place.lat,
                      lng: place.lng,
                      name: place.name,
                    }),
                  )
                }
              />
            ) : (
              <Text style={styles.muted}>{t('emptyDoc')}</Text>
            )}
          </View>
        </View>
      </ScrollView>

      <View style={[styles.topRow, { top: insets.top + 8 }]}>
        <CircleButton icon="chevron-back" label={t('back')} onPress={goBack} />
        {shareUrl ? <CircleButton icon="share-outline" label={t('share')} onPress={share} /> : null}
      </View>

      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        <BarButton
          icon={viewer.favorited ? 'bookmark' : 'bookmark-outline'}
          count={summary.favoriteCount}
          label={t(viewer.favorited ? 'bar.unfavorite' : 'bar.favorite', {
            n: summary.favoriteCount,
          })}
          pressed={viewer.favorited}
          onPress={() => void toggleFavorite()}
        />
        <BarButton
          icon="chatbubble-outline"
          count={summary.commentCount}
          label={t('bar.comments', { n: summary.commentCount })}
          onPress={() => setCommentsOpen(true)}
        />
        <Pressable
          accessibilityRole="button"
          onPress={copyRoute}
          style={({ pressed }) => [styles.copy, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.copyText}>{t('bar.copy')}</Text>
        </Pressable>
      </View>

      <CommentsSheet
        blogId={id}
        visible={commentsOpen}
        total={summary.commentCount}
        onClose={closeComments}
        onCount={setCommentCount}
      />
    </View>
  );
}

function Stat({ value, label, wide }: { value: string; label: string; wide?: boolean }) {
  return (
    <View style={[styles.stat, wide && styles.statWide]}>
      <MonoText medium numberOfLines={1} style={styles.statValue}>
        {value}
      </MonoText>
      <Text numberOfLines={1} style={styles.statLabel}>
        {label}
      </Text>
    </View>
  );
}

function Fact({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.fact, last && { borderBottomWidth: 0 }]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

function BarButton({
  icon,
  count,
  label,
  pressed,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  count: number;
  label: string;
  pressed?: boolean;
  onPress: () => void;
}): ReactNode {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: pressed }}
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.barButton}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
      <MonoText style={styles.barCount}>{formatNumber(count)}</MonoText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.card },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 },
  centerTitle: { fontSize: 17, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  centerText: { fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: 'center' },
  errorBox: { alignSelf: 'stretch' },
  topRow: {
    position: 'absolute',
    left: spacing.gutter,
    right: spacing.gutter,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: { height: COVER_HEIGHT, backgroundColor: colors.surface2 },
  noCover: { alignItems: 'center', justifyContent: 'center' },
  content: { gap: 16, paddingHorizontal: spacing.gutter, paddingTop: 18 },
  title: { fontSize: 22, lineHeight: 31, fontWeight: '700', color: colors.ink },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  author: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: AVATAR_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  authorText: { flex: 1, minWidth: 0, gap: 1 },
  authorName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  authorMeta: { fontSize: 12, color: colors.muted },
  follow: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.ink,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followOn: { backgroundColor: colors.card, borderColor: colors.border },
  followText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  followTextOn: { color: colors.ink },
  stats: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.ground,
  },
  stat: { flex: 1, minWidth: 0, gap: 2 },
  statWide: { flex: 1.3 },
  statValue: { fontSize: 17 },
  statLabel: { fontSize: 11, color: colors.muted },
  figure: { gap: 10 },
  copyOutline: {
    height: 48,
    borderRadius: radii.tile,
    borderWidth: 1.5,
    borderColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  copyOutlineText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 13, lineHeight: 20, color: colors.muted },
  h2: { fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 8 },
  fact: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  factLabel: { width: 76, fontSize: 14, color: colors.muted },
  factValue: { flex: 1, fontSize: 14, lineHeight: 21, color: colors.ink },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.gutter,
    paddingTop: 10,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.tabBorder,
  },
  barButton: {
    height: 48,
    paddingHorizontal: 12,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barCount: { fontSize: 13 },
  copy: {
    flex: 1,
    height: 48,
    borderRadius: radii.tile,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyText: { fontSize: 15, fontWeight: '700', color: colors.onInk },
});

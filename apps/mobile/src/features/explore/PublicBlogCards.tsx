import Ionicons from '@expo/vector-icons/Ionicons';
import { formatKilometers, projectRoute, type PublicBlogSummaryDto } from '@hereandthen/core';
import { Image } from 'expo-image';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';

import { tCount } from '@/i18n/count';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

import { publicImageUrl } from './public-api-client';

export const ROUTE_CARD_WIDTH = 196;
export const BLOG_CARD_WIDTH = 236;
export const BLOG_CARD_GAP = 10;

const ROUTE_THUMB_HEIGHT = 76;

/** `@name · 14.2 km · 5 stops`: the second line of a route card. */
function useRouteMeta(blog: PublicBlogSummaryDto): string {
  const { t } = useTranslation('explore');
  const km = formatKilometers(blog.distanceM);
  return [
    blog.author.name,
    km ? t('card.km', { km }) : null,
    tCount(t, 'card.stops', blog.stops.length),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The route of a public blog in the 路线 tab (prototype 11): its stops drawn small, then title and meta. */
export const PublicRouteCard = memo(function PublicRouteCard({
  blog,
  selected,
  onPress,
}: {
  blog: PublicBlogSummaryDto;
  selected: boolean;
  onPress: (blog: PublicBlogSummaryDto) => void;
}) {
  const { t } = useTranslation('explore');
  const meta = useRouteMeta(blog);
  const points = useMemo(
    () => projectRoute(blog.stops, ROUTE_CARD_WIDTH, ROUTE_THUMB_HEIGHT, 12),
    [blog.stops],
  );
  const line = points.map((p) => `${p.x},${p.y}`).join(' ');
  const start = points[0];
  const end = points[points.length - 1];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={t('card.routeLabel', {
        title: blog.title,
        author: blog.author.name,
        meta,
      })}
      onPress={() => onPress(blog)}
      style={styles.routeCard}
    >
      <View style={[styles.routeThumb, selected && styles.selected]}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${ROUTE_CARD_WIDTH} ${ROUTE_THUMB_HEIGHT}`}>
          {points.length > 1 ? (
            <Polyline
              points={line}
              fill="none"
              stroke={colors.ink}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {start ? <Circle cx={start.x} cy={start.y} r={4} fill={colors.ink} /> : null}
          {end && points.length > 1 ? (
            <Circle
              cx={end.x}
              cy={end.y}
              r={4}
              fill={colors.card}
              stroke={colors.ink}
              strokeWidth={2}
            />
          ) : null}
        </Svg>
      </View>
      <Text numberOfLines={1} style={styles.routeTitle}>
        {blog.title}
      </Text>
      <Text numberOfLines={1} style={styles.routeMeta}>
        {meta}
      </Text>
    </Pressable>
  );
});

/** A public blog in the 游记 tab: cover, title, author and the length of the trip. */
export const PublicBlogCard = memo(function PublicBlogCard({
  blog,
  selected,
  onPress,
}: {
  blog: PublicBlogSummaryDto;
  selected: boolean;
  onPress: (blog: PublicBlogSummaryDto) => void;
}) {
  const { t } = useTranslation('explore');
  const meta = [
    tCount(t, 'card.days', blog.dayCount),
    blog.stops.length > 0 ? tCount(t, 'card.stops', blog.stops.length) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={t('card.blogLabel', {
        title: blog.title,
        author: blog.author.name,
        meta,
      })}
      onPress={() => onPress(blog)}
      style={[styles.blogCard, selected && styles.selected]}
    >
      <View style={styles.cover}>
        {blog.coverPhotoId ? (
          <Image
            source={{ uri: publicImageUrl(blog.coverPhotoId, 'thumb') }}
            recyclingKey={blog.coverPhotoId}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={100}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={styles.noCover}>
            <Ionicons name="image-outline" size={22} color={colors.placeholder} />
          </View>
        )}
      </View>
      <View style={styles.blogText}>
        <Text numberOfLines={3} style={styles.blogTitle}>
          {blog.title}
        </Text>
        <Text numberOfLines={1} style={styles.routeMeta}>
          {blog.author.name}
        </Text>
        <MonoText numberOfLines={1} style={styles.blogMeta}>
          {meta}
        </MonoText>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  routeCard: { width: ROUTE_CARD_WIDTH, gap: 6 },
  routeThumb: {
    height: ROUTE_THUMB_HEIGHT,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  selected: { borderColor: colors.accent },
  routeTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  routeMeta: { fontSize: 11, color: colors.muted },
  blogCard: {
    width: BLOG_CARD_WIDTH,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    padding: 8,
    borderRadius: radii.tile,
    backgroundColor: colors.ground,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cover: {
    width: 72,
    height: 88,
    borderRadius: radii.chip,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  noCover: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  blogText: { flex: 1, minWidth: 0, gap: 4 },
  blogTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.ink },
  blogMeta: { fontSize: 11, color: colors.inkSoft },
});

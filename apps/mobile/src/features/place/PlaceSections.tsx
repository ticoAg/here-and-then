import Ionicons from '@expo/vector-icons/Ionicons';
import {
  formatPlaceDistance,
  pickPlaceName,
  type Language,
  type PublicNearbyPlaceDto,
  type PublicRouteRefDto,
} from '@hereandthen/core';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { publicImageUrl } from '@/features/explore';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, text } from '@/ui/theme';

const ROUTE_CARD_WIDTH = 220;

/** `850 m` / `1.2 km` in the words of the interface language. */
export function useDistanceText() {
  const { t } = useTranslation('place');
  return (distanceM: number) => {
    const d = formatPlaceDistance(distanceM);
    return t(`distance.${d.unit}`, { value: d.value });
  };
}

/** 经过这里的路线: the public blogs whose route has a stop here. Each opens the blog (22). */
export function RouteCards({ items }: { items: readonly PublicRouteRefDto[] }) {
  const { t } = useTranslation('place');
  const distanceText = useDistanceText();
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {t('routes.title')}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {items.map((item) => {
          const meta = [
            item.author.name,
            item.distanceM !== null ? distanceText(item.distanceM) : null,
            item.stopCount > 0 ? tCount(t, 'routes.stops', item.stopCount) : null,
          ].filter((part): part is string => part !== null);
          return (
            <Pressable
              key={item.blogId}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${meta.join(', ')}`}
              onPress={() => router.push(routes.publicBlog(item.blogId))}
              style={styles.routeCard}
            >
              <View style={styles.cover}>
                {item.coverPhotoId ? (
                  <Image
                    source={{ uri: publicImageUrl(item.coverPhotoId, 'thumb') }}
                    recyclingKey={item.coverPhotoId}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    style={StyleSheet.absoluteFill}
                  />
                ) : (
                  <Ionicons name="trail-sign-outline" size={22} color={colors.faint} />
                )}
              </View>
              <Text numberOfLines={1} style={styles.routeTitle}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={text.caption}>
                {meta.join(' · ')}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** 附近: places around with their on-site photo counts. Each opens that place's page. */
export function NearbyList({
  items,
  language,
}: {
  items: readonly PublicNearbyPlaceDto[];
  language: Language;
}) {
  const { t } = useTranslation('place');
  const distanceText = useDistanceText();
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {t('nearby.title')}
      </Text>
      <View style={styles.list}>
        {items.map((item, i) => {
          const name = pickPlaceName(item.names, language, item.name) || t('unnamed');
          return (
            <Pressable
              key={`${item.provider}:${item.providerId}`}
              accessibilityRole="button"
              accessibilityLabel={t('nearby.label', {
                name,
                n: formatNumber(item.photoCount),
                distance: distanceText(item.distanceM),
              })}
              onPress={() =>
                router.push(
                  routes.place({
                    provider: item.provider,
                    providerId: item.providerId,
                    lat: item.lat,
                    lng: item.lng,
                    name,
                  }),
                )
              }
              style={[styles.nearbyRow, i < items.length - 1 && styles.nearbyDivider]}
            >
              <Text numberOfLines={1} style={styles.nearbyName}>
                {name}
              </Text>
              <Text style={text.caption}>
                {t('nearby.photos')}{' '}
                <MonoText style={styles.mono}>{formatNumber(item.photoCount)}</MonoText>
              </Text>
              <MonoText style={styles.distance}>{distanceText(item.distanceM)}</MonoText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8, marginTop: 4 },
  heading: { fontSize: 15, fontWeight: '700', color: colors.ink },
  row: { gap: 8 },
  routeCard: {
    width: ROUTE_CARD_WIDTH,
    gap: 6,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  cover: {
    height: 64,
    borderRadius: radii.chip,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  list: { paddingHorizontal: 14, borderRadius: radii.card, backgroundColor: colors.card },
  nearbyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 52 },
  nearbyDivider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  nearbyName: { flex: 1, fontSize: 15, color: colors.ink },
  mono: { fontSize: 12 },
  distance: { width: 56, textAlign: 'right', fontSize: 12, color: colors.inkSoft },
});

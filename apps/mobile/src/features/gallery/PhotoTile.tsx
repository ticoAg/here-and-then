import { hasPosition } from '@hereandthen/core';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { routes } from '@/navigation/routes';
import { colors } from '@/ui/theme';

import { useThumbnail } from './thumbnails';
import type { PhotoRow } from './usePhotos';

type Props = {
  photo: PhotoRow;
  size: number;
  radius?: number;
  /** Heading badge. The timeline shows heading per group instead. */
  showHeading?: boolean;
  /** "+12" over the tile; pressing it replaces opening the photo. */
  more?: { label: string; accessibilityLabel: string; onPress: () => void };
};

/**
 * One square cell of the gallery or timeline: the thumbnail, with badges at the bottom left for
 * no location (press to add one), heading, and an original that is not available.
 */
export const PhotoTile = memo(function PhotoTile({
  photo,
  size,
  radius = 0,
  showHeading = true,
  more,
}: Props) {
  const { t } = useTranslation('gallery');
  const thumb = useThumbnail(photo);
  const located = hasPosition(photo);
  const status = photo.sourceStatus;
  const unavailable = status !== 'available';

  const label = [
    !located
      ? t('tile.noLocation')
      : showHeading && photo.headingDeg != null
        ? t('tile.heading', { deg: Math.round(photo.headingDeg) })
        : showHeading
          ? t('tile.headingUnknown')
          : t('tile.photo'),
    unavailable ? t(`tile.status.${status}`) : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      onPress={() => router.push(routes.photo(photo.id))}
      style={[styles.tile, { width: size, height: size, borderRadius: radius }]}
    >
      {thumb.status === 'ready' ? (
        <Image
          source={{ uri: thumb.uri }}
          recyclingKey={photo.id}
          contentFit="cover"
          transition={100}
          style={[StyleSheet.absoluteFill, unavailable && styles.dim]}
        />
      ) : thumb.status === 'failed' ? (
        <View style={styles.center}>
          <Ionicons name="image-outline" size={Math.round(size / 3)} color={colors.placeholder} />
        </View>
      ) : null}

      <View style={styles.badges} pointerEvents="box-none">
        {!located ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('tile.fix')}
            hitSlop={8}
            onPress={() => router.push(routes.fix([photo.id]))}
            style={styles.badge}
          >
            <MaterialIcons name="location-off" size={13} color={colors.ink} />
          </Pressable>
        ) : null}
        {showHeading && photo.headingDeg != null ? (
          <View style={styles.badge}>
            <MaterialIcons
              name="navigation"
              size={14}
              color={colors.accent}
              style={{ transform: [{ rotate: `${photo.headingDeg}deg` }] }}
            />
          </View>
        ) : null}
        {unavailable ? (
          <View style={styles.badge}>
            {status === 'cloudOnly' ? (
              <Ionicons name="cloud-outline" size={13} color={colors.ink} />
            ) : status === 'noAccess' ? (
              <MaterialIcons name="lock-outline" size={13} color={colors.ink} />
            ) : (
              <MaterialIcons name="broken-image" size={13} color={colors.ink} />
            )}
          </View>
        ) : null}
      </View>

      {more ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={more.accessibilityLabel}
          onPress={more.onPress}
          style={styles.more}
        >
          <Text style={styles.moreText}>{more.label}</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: { backgroundColor: colors.surface2, overflow: 'hidden' },
  dim: { opacity: 0.55 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  badges: { position: 'absolute', left: 4, bottom: 4, flexDirection: 'row', gap: 3 },
  badge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  more: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(19, 23, 20, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { color: colors.onInk, fontSize: 14, fontWeight: '500' },
});

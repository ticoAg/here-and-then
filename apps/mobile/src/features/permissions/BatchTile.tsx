import Ionicons from '@expo/vector-icons/Ionicons';
import type { batchPhotosQuery } from '@hereandthen/db';
import { Image } from 'expo-image';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { useThumbnail } from '@/features/gallery/thumbnails';
import { colors } from '@/ui/theme';

import { STORAGE_ICON, ZONE_ICON } from './storage-ui';

/** One row of the batch list: a photo with its storage and Cloud copy state. */
export type BatchRow = Awaited<ReturnType<typeof batchPhotosQuery>>[number];

type Props = {
  photo: BatchRow;
  size: number;
  selected: boolean;
  /** The photo lies inside a privacy zone: it is never made public. */
  inZone: boolean;
  onToggle: (id: string) => void;
};

/**
 * A square tile of the batch screen (13): the thumbnail, a check circle at the top right, and at
 * the bottom left a badge for the storage state and one for the privacy zone. Pressing toggles
 * the selection; it never opens the photo.
 */
export const BatchTile = memo(function BatchTile({
  photo,
  size,
  selected,
  inZone,
  onToggle,
}: Props) {
  const { t } = useTranslation('permissions');
  const thumb = useThumbnail(photo);

  const label =
    t('batchScreen.tile.photo', { state: t(`batchScreen.legend.${photo.storageState}`) }) +
    (inZone ? t('batchScreen.tile.zone') : '') +
    (selected ? t('batchScreen.tile.selected') : '');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={() => onToggle(photo.id)}
      style={[styles.tile, { width: size, height: size }]}
    >
      {thumb.status === 'ready' ? (
        <Image
          source={{ uri: thumb.uri }}
          recyclingKey={photo.id}
          contentFit="cover"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
      ) : thumb.status === 'failed' ? (
        <View style={styles.center}>
          <Ionicons name="image-outline" size={Math.round(size / 3)} color={colors.placeholder} />
        </View>
      ) : null}

      {selected ? (
        <>
          <View style={styles.selectedOverlay} pointerEvents="none" />
          <View style={[styles.check, styles.checkOn]}>
            <Ionicons name="checkmark" size={13} color={colors.onInk} />
          </View>
        </>
      ) : (
        <View style={[styles.check, styles.checkOff]} />
      )}

      <View style={styles.badges} pointerEvents="none">
        <View style={styles.badge}>
          <Ionicons name={STORAGE_ICON[photo.storageState]} size={12} color={colors.ink} />
        </View>
        {inZone ? (
          <View style={styles.badge}>
            <Ionicons name={ZONE_ICON.home} size={12} color={colors.ink} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: { backgroundColor: colors.surface2, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  selectedOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 3,
    borderColor: colors.ink,
  },
  check: {
    position: 'absolute',
    right: 6,
    top: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.ink },
  checkOff: { backgroundColor: 'rgba(19, 23, 20, 0.2)' },
  badges: { position: 'absolute', left: 5, bottom: 5, flexDirection: 'row', gap: 3 },
  badge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

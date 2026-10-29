import Ionicons from '@expo/vector-icons/Ionicons';
import type { PublicPhotoDto } from '@hereandthen/core';
import { Image } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, Text, View, Pressable } from 'react-native';

import { publicImageUrl } from '@/features/explore';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

export const TILE_GAP = 4;

/**
 * One on-site photo of the place grid (prototype 21): the thumbnail with the 实地 pill and a
 * `10-27 · 252°` label (date, and the heading when the photo shows one). Tapping opens the photo.
 */
export const PlacePhotoTile = memo(function PlacePhotoTile({
  photo,
  size,
  label,
  pill,
  accessibilityLabel,
  onPress,
}: {
  photo: PublicPhotoDto;
  size: number;
  label: string;
  /** The text of the pill, 实地. */
  pill: string;
  accessibilityLabel: string;
  onPress: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => onPress(photo.id)}
      style={[styles.tile, { width: size, height: size }]}
    >
      <Image
        source={{ uri: publicImageUrl(photo.id, 'thumb') }}
        recyclingKey={photo.id}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={100}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.pill}>
        <Ionicons name="checkmark" size={10} color={colors.ink} />
        <Text style={styles.pillText}>{pill}</Text>
      </View>
      {label ? (
        <View style={styles.label}>
          <MonoText style={styles.labelText}>{label}</MonoText>
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    borderRadius: radii.chip,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  pill: {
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
  pillText: { fontSize: 10, color: colors.ink },
  label: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  labelText: { fontSize: 10, color: colors.onInk },
});

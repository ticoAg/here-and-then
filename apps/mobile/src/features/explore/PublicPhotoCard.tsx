import Ionicons from '@expo/vector-icons/Ionicons';
import { formatPublicTaken, publicHeadingSector, type PublicPhotoDto } from '@hereandthen/core';
import { Image } from 'expo-image';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

import { publicImageUrl } from './public-api-client';

export const CARD_WIDTH = 132;
export const CARD_GAP = 10;

/** Text of a card's heading badge and its spoken form: `西南 252°`, or 方向未知. */
export function useHeadingText(photo: Pick<PublicPhotoDto, 'headingDeg'>): string {
  const { t } = useTranslation('explore');
  const sector = publicHeadingSector(photo);
  if (!sector || photo.headingDeg == null) return t('card.unknownHeading');
  return `${t(`heading:sectors.${sector}`)} ${Math.round(photo.headingDeg)}°`;
}

/**
 * One public photo in the panel (prototype 11): thumbnail with its heading, the photographer and
 * the date. Tapping selects it (the map centres on it); the corner button opens it larger.
 */
export const PublicPhotoCard = memo(function PublicPhotoCard({
  photo,
  selected,
  onPress,
  onOpen,
}: {
  photo: PublicPhotoDto;
  selected: boolean;
  onPress: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation('explore');
  const heading = useHeadingText(photo);
  const date = formatPublicTaken(photo) ?? t('card.unknownDate');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={t('card.label', { name: photo.photographer.name, date, heading })}
      onPress={() => onPress(photo.id)}
      style={styles.card}
    >
      <View style={[styles.thumb, selected && styles.thumbSelected]}>
        <Image
          source={{ uri: publicImageUrl(photo.id, 'thumb') }}
          recyclingKey={photo.id}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.badge}>
          <MonoText style={styles.badgeText}>{heading}</MonoText>
        </View>
        {photo.approx ? (
          <View accessibilityLabel={t('card.approxLabel')} style={styles.approx}>
            <MonoText style={styles.badgeText}>{t('card.approx')}</MonoText>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('card.open')}
          onPress={() => onOpen(photo.id)}
          hitSlop={6}
          style={styles.open}
        >
          <Ionicons name="expand-outline" size={14} color={colors.onInk} />
        </Pressable>
      </View>
      <View style={styles.meta}>
        <Text numberOfLines={1} style={styles.name}>
          {photo.photographer.name}
        </Text>
        <MonoText style={styles.date}>{date}</MonoText>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, gap: 6 },
  thumb: {
    height: 80,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbSelected: { borderColor: colors.accent },
  badge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  approx: {
    position: 'absolute',
    left: 4,
    top: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  badgeText: { fontSize: 10, color: colors.onInk },
  open: {
    position: 'absolute',
    right: 4,
    top: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  meta: { gap: 2 },
  name: { fontSize: 12, fontWeight: '500', color: colors.ink },
  date: { fontSize: 11, color: colors.muted },
});

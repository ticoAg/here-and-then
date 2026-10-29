import Ionicons from '@expo/vector-icons/Ionicons';
import type { PublicPhotoDto } from '@hereandthen/core';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { PhotoMap } from '@/platform/photo-map';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

/**
 * Radius of the circle drawn for an approximate position. The published point is the centre of a
 * ~500 m cell, so the real position is at most about 360 m from it (`approximateLocation`).
 */
const APPROX_RADIUS_M = 360;
const EXACT_ZOOM = 16;
const APPROX_ZOOM = 14.5;
const HEIGHT = 160;

/**
 * 拍摄位置 (prototype 23): a small map that cannot be moved, so it never fights the page scroll.
 * An exact position is a dot with the shooting direction as a fan; an approximate one is a circle
 * with the label 约 500 m and no dot or fan (the photo is somewhere inside it). The chip says
 * which of the two the photographer chose. The circle is solid: the map component draws no
 * dashed outline.
 */
export function LocationMiniMap({ photo }: { photo: PublicPhotoDto }) {
  const { t } = useTranslation('publicPhoto');
  const { lat, lng, approx, headingDeg, id } = photo;
  const photos = useMemo(
    () => (approx ? [] : [{ id, lat, lng, headingDeg }]),
    [approx, id, lat, lng, headingDeg],
  );
  const circle = useMemo(
    () => (approx ? { center: { lat, lng }, radiusM: APPROX_RADIUS_M } : undefined),
    [approx, lat, lng],
  );

  return (
    <View style={styles.box} accessibilityLabel={t('photo.location.mapLabel')}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <PhotoMap
          photos={photos}
          circle={circle}
          initialViewport={{ center: { lat, lng }, zoom: approx ? APPROX_ZOOM : EXACT_ZOOM }}
        />
      </View>
      {approx ? (
        <View pointerEvents="none" style={styles.approxLabelWrap}>
          <View style={styles.approxLabel}>
            <MonoText medium style={styles.approxLabelText}>
              {t('photo.location.approxCircle')}
            </MonoText>
          </View>
        </View>
      ) : null}
      <View style={styles.chip}>
        <Ionicons name="location-outline" size={14} color={colors.ink} />
        <Text style={styles.chipText}>
          {approx ? t('photo.location.approx') : t('photo.location.exact')}
        </Text>
      </View>
      <View style={styles.north} importantForAccessibility="no-hide-descendants">
        <MonoText medium style={styles.northText}>
          N
        </MonoText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    height: HEIGHT,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  chip: {
    position: 'absolute',
    left: 10,
    top: 10,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipText: { fontSize: 12, color: colors.ink },
  north: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  northText: { fontSize: 12 },
  approxLabelWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approxLabel: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  approxLabelText: { fontSize: 12, color: colors.onInk },
});

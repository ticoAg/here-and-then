import Ionicons from '@expo/vector-icons/Ionicons';
import { isValidLatLng, type LatLng } from '@hereandthen/core';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PhotoMap, type MapViewport } from '@/platform/photo-map';
import { colors, radii, text } from '@/ui/theme';

const MAP_HEIGHT = 260;
const CONE_SIZE = 150;
/** Moving the map by less than this (degrees) is not a new position. About 1 m. */
const SAME_SPOT_DEG = 0.00001;

export type LocationPickerProps = {
  /** Where the map opens. Changing `viewportKey` re-opens it at `viewport` (a suggestion, typed coordinates). */
  viewport: MapViewport | undefined;
  viewportKey: number;
  /** The position the user placed, if any. */
  placed: LatLng | null;
  /** True when the photo already has a position, so the pin is solid even before placing. */
  hasCurrent: boolean;
  /** The heading to draw as a fan; null for none. */
  headingDeg: number | null;
  onPlace: (position: LatLng) => void;
  /** The map is being touched: the screen's scroll view must let go. */
  onTouching: (touching: boolean) => void;
};

/**
 * The map of 08. The pin is fixed at the center of the map: the user drags the map under it and
 * taps "place here". Coordinates can also be typed. `PhotoMap` reports the center only after
 * a move, so the map's own opening position is tracked here as the first center.
 */
export function LocationPicker({
  viewport,
  viewportKey,
  placed,
  hasCurrent,
  headingDeg,
  onPlace,
  onTouching,
}: LocationPickerProps) {
  const { t } = useTranslation('fix');
  const readyKey = useRef<number | null>(null);
  // The last center the map reported, tagged with the map instance that reported it: a
  // re-opened map (new `viewportKey`) starts from its own opening position again.
  const [reported, setReported] = useState<{ key: number; center: LatLng } | null>(null);
  const center = reported?.key === viewportKey ? reported.center : (viewport?.center ?? null);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [invalid, setInvalid] = useState(false);

  const moved =
    center != null &&
    (placed == null ||
      Math.abs(center.lat - placed.lat) > SAME_SPOT_DEG ||
      Math.abs(center.lng - placed.lng) > SAME_SPOT_DEG);

  const applyTyped = () => {
    const la = Number(lat.trim());
    const lo = Number(lng.trim());
    if (lat.trim() === '' || lng.trim() === '' || !isValidLatLng(la, lo)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onPlace({ lat: la, lng: lo });
  };

  const solid = placed != null || hasCurrent;
  return (
    <View style={styles.wrap}>
      <View
        style={styles.map}
        onTouchStart={() => onTouching(true)}
        onTouchEnd={() => onTouching(false)}
        onTouchCancel={() => onTouching(false)}
      >
        <PhotoMap
          key={viewportKey}
          photos={[]}
          initialViewport={viewport}
          onReady={() => {
            readyKey.current = viewportKey;
          }}
          onViewportChange={(v) => {
            // Ignore what the map reports while it is still opening.
            if (readyKey.current === viewportKey)
              setReported({ key: viewportKey, center: v.center });
          }}
        />
        <View pointerEvents="none" style={styles.overlay}>
          {headingDeg != null ? (
            <View style={[styles.cone, { transform: [{ rotate: `${headingDeg}deg` }] }]}>
              <View style={styles.coneWedge} />
            </View>
          ) : null}
          <Ionicons
            name={solid ? 'location' : 'location-outline'}
            size={40}
            color={solid ? colors.ink : colors.inkSoft}
            style={styles.pin}
          />
        </View>
        {!solid ? (
          <View pointerEvents="none" style={styles.hint}>
            <Text style={styles.hintText}>{t('map.hint')}</Text>
          </View>
        ) : null}
        {moved || placed == null ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => center && onPlace(center)}
            disabled={!center}
            style={[styles.place, !center && styles.placeDisabled]}
          >
            <Text style={styles.placeText}>
              {placed == null ? t('map.placeHere') : t('map.moveHere')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.coords}>
        <CoordField label={t('coords.lat')} value={lat} onChangeText={setLat} />
        <CoordField label={t('coords.lng')} value={lng} onChangeText={setLng} />
        <Pressable accessibilityRole="button" onPress={applyTyped} style={styles.apply}>
          <Text style={styles.applyText}>{t('coords.apply')}</Text>
        </Pressable>
      </View>
      {invalid ? <Text style={styles.invalid}>{t('coords.invalid')}</Text> : null}
    </View>
  );
}

function CoordField({
  label,
  value,
  onChangeText,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={text.caption}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        keyboardType="numeric"
        placeholder="0.00000"
        placeholderTextColor={colors.placeholder}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  map: {
    height: MAP_HEIGHT,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // The pin's tip is at the center of the map: lift the icon by half its height.
  pin: { marginTop: -40 },
  cone: {
    position: 'absolute',
    width: CONE_SIZE,
    height: CONE_SIZE,
    alignItems: 'center',
  },
  // A triangle with its tip at the center of the cone box (bottom of the wedge), opening toward north.
  coneWedge: {
    width: 0,
    height: 0,
    borderTopWidth: CONE_SIZE / 2,
    borderLeftWidth: CONE_SIZE / 5,
    borderRightWidth: CONE_SIZE / 5,
    borderTopColor: 'rgba(234, 88, 12, 0.5)',
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  hint: {
    position: 'absolute',
    left: 10,
    right: 10,
    top: 10,
    minHeight: 28,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.chip + 6,
    backgroundColor: 'rgba(19, 23, 20, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintText: { fontSize: 12, color: colors.onInk, textAlign: 'center' },
  place: {
    position: 'absolute',
    right: 10,
    bottom: 26,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  placeDisabled: { opacity: 0.5 },
  placeText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  coords: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  field: { flex: 1, gap: 2 },
  input: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: 14,
    color: colors.ink,
  },
  apply: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  applyText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  invalid: { fontSize: 12, color: colors.error },
});

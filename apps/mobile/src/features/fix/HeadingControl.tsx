import { compass8, normalizeHeading } from '@hereandthen/core';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MonoText } from '@/ui/MonoText';
import { colors, radii, text } from '@/ui/theme';

const STEP = 15;
const THUMB = 24;

export type HeadingControlProps = {
  /** The heading to show, degrees; null when unknown. */
  value: number | null;
  /** The user picked a heading. */
  onChange: (deg: number) => void;
  /** The user wants the heading left unknown, or the original's back (see `hasOriginalHeading`). */
  onUnknown: () => void;
  /** True when the original records a heading: the third button then restores it. */
  hasOriginalHeading: boolean;
  /** The user chose "keep unknown" / "restore": the button is shown as selected. */
  unknownChosen: boolean;
  /** The slider is being touched: the screen's scroll view must let go. */
  onTouching?: (touching: boolean) => void;
};

/**
 * Heading card of 08: a slider over 0 to 359 degrees, 15 degree steps either way, and the
 * explicit "keep unknown" choice that confirms a photo as having no heading.
 */
export function HeadingControl({
  value,
  onChange,
  onUnknown,
  hasOriginalHeading,
  unknownChosen,
  onTouching,
}: HeadingControlProps) {
  const { t } = useTranslation('fix');
  const { t: tPhoto } = useTranslation('photo');
  const rotate = (delta: number) => onChange(normalizeHeading(Math.round((value ?? 0) + delta)));

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>{t('heading.title')}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.value}>
          {value != null ? (
            <>
              <MonoText medium style={styles.valueMono}>
                {`${Math.round(value)}°`}
              </MonoText>
              {` · ${tPhoto(`compass.${compass8(value)}`)}`}
            </>
          ) : (
            t('heading.unknown')
          )}
        </Text>
      </View>

      <HeadingSlider
        value={value}
        onChange={onChange}
        onTouching={onTouching}
        label={t('heading.slider')}
      />

      <View style={styles.buttons}>
        <StepButton label={t('heading.ccw')} icon="refresh" flip onPress={() => rotate(-STEP)} />
        <StepButton label={t('heading.cw')} icon="refresh" onPress={() => rotate(STEP)} />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: unknownChosen }}
          onPress={onUnknown}
          style={[styles.button, unknownChosen && styles.buttonSelected]}
        >
          <Text style={[styles.unknownText, unknownChosen && styles.unknownTextSelected]}>
            {hasOriginalHeading ? t('heading.restore') : t('heading.keepUnknown')}
          </Text>
        </Pressable>
      </View>
      <Text style={text.caption}>
        {hasOriginalHeading ? t('heading.restoreNote') : t('heading.keepUnknownNote')}
      </Text>
    </View>
  );
}

function StepButton({
  label,
  icon,
  flip,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  flip?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.button}
    >
      <Ionicons
        name={icon}
        size={16}
        color={colors.ink}
        style={flip ? { transform: [{ scaleX: -1 }] } : undefined}
      />
      <MonoText style={styles.stepText}>{`${STEP}°`}</MonoText>
    </Pressable>
  );
}

/** A horizontal slider over [0, 360). Drag or tap the track; screen readers can step it. */
function HeadingSlider({
  value,
  onChange,
  onTouching,
  label,
}: {
  value: number | null;
  onChange: (deg: number) => void;
  onTouching?: (touching: boolean) => void;
  label: string;
}) {
  const [width, setWidth] = useState(0);
  // The track's children ignore touches, so `locationX` is always relative to the track.
  const setFromTouch = (x: number) => {
    if (width <= 0) return;
    onChange(Math.min(359, Math.round(Math.min(1, Math.max(0, x / width)) * 360)));
  };

  const ratio = value != null ? Math.min(1, value / 360) : 0;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={value != null ? { min: 0, max: 359, now: Math.round(value) } : undefined}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const delta = e.nativeEvent.actionName === 'increment' ? STEP : -STEP;
        onChange(normalizeHeading(Math.round((value ?? 0) + delta)));
      }}
      style={styles.sliderHit}
      onTouchStart={(e) => {
        onTouching?.(true);
        setFromTouch(e.nativeEvent.locationX);
      }}
      onTouchMove={(e) => setFromTouch(e.nativeEvent.locationX)}
      onTouchEnd={() => onTouching?.(false)}
      onTouchCancel={() => onTouching?.(false)}
    >
      <View style={styles.sliderTrack} pointerEvents="none" />
      {value != null ? (
        <>
          <View style={[styles.sliderFill, { width: ratio * width }]} pointerEvents="none" />
          <View
            pointerEvents="none"
            style={[styles.sliderThumb, { left: Math.max(0, ratio * (width - THUMB)) }]}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
    padding: 12,
    borderRadius: radii.control,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
  },
  title: { fontSize: 14, fontWeight: '500', color: colors.ink },
  value: { fontSize: 14, fontWeight: '500', color: colors.ink },
  valueMono: { fontSize: 14 },
  sliderHit: { height: 44, justifyContent: 'center' },
  sliderTrack: { height: 4, borderRadius: 2, backgroundColor: colors.borderSoft },
  sliderFill: {
    position: 'absolute',
    left: 0,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  sliderThumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: colors.accent,
    borderWidth: 3,
    borderColor: colors.card,
  },
  buttons: { flexDirection: 'row', gap: 8 },
  button: {
    flex: 1,
    height: 44,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
  },
  buttonSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  stepText: { fontSize: 14 },
  unknownText: { fontSize: 13, color: colors.ink, textAlign: 'center' },
  unknownTextSelected: { color: colors.onInk },
});

import { Image } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';

import { publicImageUrl } from '@/features/explore';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

export const COMPARE_HEIGHT = 300;
const KNOB = 36;
const STEP = 0.1;

type Side = { photoId: string; label: string };

/**
 * 滑动: the other photo is drawn over this one and cut off at a divider that follows the finger
 * (a tap puts it there; a vertical swipe still scrolls the page). Both images fill the same frame
 * with `cover`, so the same spot lines up. The divider is also an `adjustable` element for
 * screen readers (swipe up or down moves it by a tenth).
 */
export function SlideCompare({ base, other }: { base: Side; other: Side }) {
  const { t } = useTranslation('publicPhoto');
  const [width, setWidth] = useState(0);
  const frame = useSharedValue(0);
  const pos = useSharedValue(0.5);

  const onLayout = (e: LayoutChangeEvent) => {
    frame.value = e.nativeEvent.layout.width;
    setWidth(e.nativeEvent.layout.width);
  };

  const pan = Gesture.Pan()
    .activeOffsetX([-8, 8])
    .failOffsetY([-14, 14])
    .onBegin((e) => {
      if (frame.value > 0) pos.value = Math.min(1, Math.max(0, e.x / frame.value));
    })
    .onUpdate((e) => {
      if (frame.value > 0) pos.value = Math.min(1, Math.max(0, e.x / frame.value));
    });
  const tap = Gesture.Tap().onEnd((e) => {
    if (frame.value > 0) pos.value = withTiming(Math.min(1, Math.max(0, e.x / frame.value)));
  });

  const clip = useAnimatedStyle(() => ({ width: pos.value * frame.value }));
  const divider = useAnimatedStyle(() => ({ left: pos.value * frame.value - 1 }));
  const knob = useAnimatedStyle(() => ({ left: pos.value * frame.value - KNOB / 2 }));

  return (
    <GestureDetector gesture={Gesture.Race(pan, tap)}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('same.compare.drag')}
        accessibilityHint={t('same.compare.dragHint')}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const delta = e.nativeEvent.actionName === 'increment' ? STEP : -STEP;
          pos.value = withTiming(Math.min(1, Math.max(0, pos.value + delta)));
        }}
        onLayout={onLayout}
        style={styles.frame}
      >
        <Image
          source={{ uri: publicImageUrl(base.photoId, 'display') }}
          contentFit="cover"
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFill}
        />
        <Animated.View style={[styles.clip, clip]}>
          {width > 0 ? (
            <Image
              source={{ uri: publicImageUrl(other.photoId, 'display') }}
              contentFit="cover"
              cachePolicy="memory-disk"
              style={{ width, height: COMPARE_HEIGHT }}
            />
          ) : null}
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.divider, divider]} />
        <Animated.View pointerEvents="none" style={[styles.knob, knob]}>
          <Ionicons name="swap-horizontal" size={20} color={colors.ink} />
        </Animated.View>
        <View pointerEvents="none" style={[styles.badge, styles.badgeLeft]}>
          <MonoText style={styles.badgeText} numberOfLines={1}>
            {other.label}
          </MonoText>
        </View>
        <View pointerEvents="none" style={[styles.badge, styles.badgeRight]}>
          <Text style={styles.badgeText} numberOfLines={1}>
            {base.label}
          </Text>
        </View>
      </View>
    </GestureDetector>
  );
}

/** 并排: the other photo on the left, this one on the right, each with its date. */
export function SideBySide({ base, other }: { base: Side; other: Side }) {
  return (
    <View style={styles.sideRow}>
      {[other, base].map((side) => (
        <View key={side.photoId} style={styles.sidePane}>
          <Image
            source={{ uri: publicImageUrl(side.photoId, 'display') }}
            contentFit="cover"
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.sideBadge}>
            <Text style={styles.badgeText} numberOfLines={1}>
              {side.label}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const BADGE_BG = 'rgba(19, 23, 20, 0.72)';

const styles = StyleSheet.create({
  frame: {
    height: COMPARE_HEIGHT,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  clip: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden' },
  divider: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: colors.card,
  },
  knob: {
    position: 'absolute',
    top: COMPARE_HEIGHT / 2 - KNOB / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  badge: {
    position: 'absolute',
    top: 10,
    height: 24,
    maxWidth: 150,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: BADGE_BG,
    justifyContent: 'center',
  },
  badgeLeft: { left: 10 },
  badgeRight: { right: 10 },
  badgeText: { fontSize: 11, color: colors.onInk },
  sideRow: { flexDirection: 'row', gap: 4 },
  sidePane: {
    flex: 1,
    height: COMPARE_HEIGHT,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  sideBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: BADGE_BG,
  },
});

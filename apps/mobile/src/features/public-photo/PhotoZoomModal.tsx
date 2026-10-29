import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { publicImageUrl } from '@/features/explore';
import { colors } from '@/ui/theme';

const MAX_SCALE = 5;

/**
 * The photo full screen on black: pinch to zoom, drag to move once zoomed, double tap to reset.
 * It shows the `display` image the public gets (never more than the photographer published).
 */
export function PhotoZoomModal({
  photoId,
  label,
  visible,
  onClose,
}: {
  photoId: string;
  label: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        {visible ? <Zoomable photoId={photoId} label={label} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('photo.hero.close')}
          onPress={onClose}
          hitSlop={10}
          style={[styles.close, { top: insets.top + 8 }]}
        >
          <Ionicons name="close" size={22} color={colors.onInk} />
        </Pressable>
      </GestureHandlerRootView>
    </Modal>
  );
}

function Zoomable({ photoId, label }: { photoId: string; label: string }) {
  const { width, height } = useWindowDimensions();
  const [loaded, setLoaded] = useState(false);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(MAX_SCALE, Math.max(1, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1) {
        x.value = withTiming(0);
        y.value = withTiming(0);
        savedX.value = 0;
        savedY.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value <= 1) return;
      const maxX = ((scale.value - 1) * width) / 2;
      const maxY = ((scale.value - 1) * height) / 2;
      x.value = Math.min(maxX, Math.max(-maxX, savedX.value + e.translationX));
      y.value = Math.min(maxY, Math.max(-maxY, savedY.value + e.translationY));
    })
    .onEnd(() => {
      savedX.value = x.value;
      savedY.value = y.value;
    });

  const reset = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withTiming(1);
      x.value = withTiming(0);
      y.value = withTiming(0);
      savedScale.value = 1;
      savedX.value = 0;
      savedY.value = 0;
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, reset)}>
      <Animated.View style={[styles.fill, style]}>
        <Image
          source={{ uri: publicImageUrl(photoId, 'display') }}
          contentFit="contain"
          cachePolicy="memory-disk"
          accessibilityLabel={label}
          onLoad={() => setLoaded(true)}
          style={styles.fill}
        />
        {loaded ? null : (
          <View pointerEvents="none" style={styles.spinner}>
            <ActivityIndicator color={colors.onInk} />
          </View>
        )}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ink },
  fill: { ...StyleSheet.absoluteFill },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  close: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(19, 23, 20, 0.6)',
  },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useThumbnail } from '@/features/gallery/thumbnails';
import type { PhotoRef } from '@/platform/media-index';
import { colors } from '@/ui/theme';

/**
 * A photo thumbnail that fills its parent's box, or `style`. Tap and long-press are optional;
 * children are drawn over the picture (for a "+12" overlay).
 */
export function Thumb({
  photo,
  style,
  onPress,
  onLongPress,
  label,
  children,
}: {
  photo: PhotoRef;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onLongPress?: () => void;
  label?: string;
  children?: ReactNode;
}) {
  const thumb = useThumbnail(photo);
  const content = (
    <>
      {thumb.status === 'ready' ? (
        <Image
          source={{ uri: thumb.uri }}
          recyclingKey={`${photo.sourceKind}|${photo.sourceId}`}
          contentFit="cover"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
      ) : thumb.status === 'failed' ? (
        <View style={styles.center}>
          <Ionicons name="image-outline" size={20} color={colors.placeholder} />
        </View>
      ) : null}
      {children}
    </>
  );
  if (!onPress && !onLongPress) return <View style={[styles.box, style]}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.box, style]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surface2, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

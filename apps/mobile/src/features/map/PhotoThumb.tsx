import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useThumbnail } from '@/features/gallery/thumbnails';
import type { PhotoRef } from '@/platform/media-index';
import { colors } from '@/ui/theme';

/**
 * A photo's thumbnail filling its box (the caller sets the size and corner radius through
 * `style`). Shows a grey tile while the thumbnail loads, and stays grey when the original has no
 * thumbnail. `children` draw on top. Thumbnails come from the gallery's paced, cached loader.
 */
export function PhotoThumb({
  photo,
  style,
  children,
}: {
  /** Null for photos without an original (the synthetic benchmark data): a plain tile. */
  photo: PhotoRef | null;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <View style={[styles.box, style]}>
      {photo ? <Loaded photo={photo} /> : null}
      {children}
    </View>
  );
}

function Loaded({ photo }: { photo: PhotoRef }) {
  const thumb = useThumbnail(photo);
  return thumb.status === 'ready' ? (
    <Image
      source={{ uri: thumb.uri }}
      recyclingKey={`${photo.sourceKind}|${photo.sourceId}`}
      contentFit="cover"
      transition={100}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surface2, overflow: 'hidden' },
});

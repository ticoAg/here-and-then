import { useEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { PhotoRef } from '@/platform/media-index';
import { thumbnailUri } from '@/platform/thumbnails';
import { colors } from '@/ui/theme';

/**
 * A photo's thumbnail filling its box (the caller sets the size and corner radius through
 * `style`). Shows a grey tile while the thumbnail loads, and stays grey when the original has no
 * thumbnail (deleted, unreadable, or no photo module in this build). `children` draw on top.
 */
export function PhotoThumb({
  photo,
  requestPx = 256,
  style,
  children,
}: {
  photo: PhotoRef | null;
  requestPx?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const kind = photo?.sourceKind;
  const id = photo?.sourceId;
  useEffect(() => {
    let live = true;
    setUri(null);
    if (kind && id) {
      void thumbnailUri({ sourceKind: kind, sourceId: id }, requestPx).then(
        (u) => live && setUri(u),
      );
    }
    return () => {
      live = false;
    };
  }, [kind, id, requestPx]);

  return (
    <View style={[styles.box, style]}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surface2, overflow: 'hidden' },
});

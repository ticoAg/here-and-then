import Ionicons from '@expo/vector-icons/Ionicons';
import { formatPublicTaken, type PublicPhotoDto } from '@hereandthen/core';
import { Image } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MonoText } from '@/ui/MonoText';
import { colors, text } from '@/ui/theme';

import { useHeadingText } from './PublicPhotoCard';
import { publicImageUrl } from './public-api-client';

/**
 * A minimal full-screen view of a public photo's `display` image with who took it, when and in
 * which direction. The photo detail page for public photos is not in the prototype; this is the
 * smallest way to look at the picture.
 */
export function PublicPhotoViewer({
  photo,
  onClose,
}: {
  /** The photo to show; null keeps the viewer closed. */
  photo: PublicPhotoDto | null;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={photo !== null}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {photo ? <Viewer key={photo.id} photo={photo} onClose={onClose} /> : null}
    </Modal>
  );
}

function Viewer({ photo, onClose }: { photo: PublicPhotoDto; onClose: () => void }) {
  const { t } = useTranslation('explore');
  const insets = useSafeAreaInsets();
  const heading = useHeadingText(photo);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const date = formatPublicTaken(photo) ?? t('card.unknownDate');

  return (
    <View style={styles.root}>
      <Image
        source={{ uri: publicImageUrl(photo.id, 'display') }}
        contentFit="contain"
        cachePolicy="memory-disk"
        onLoad={() => setState('ready')}
        onError={() => setState('failed')}
        style={StyleSheet.absoluteFill}
      />
      {state === 'loading' ? (
        <View pointerEvents="none" style={styles.center}>
          <ActivityIndicator color={colors.onInk} />
        </View>
      ) : null}
      {state === 'failed' ? (
        <View pointerEvents="none" style={styles.center}>
          <Text style={[text.small, { color: colors.onInk }]}>{t('viewer.failed')}</Text>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('viewer.close')}
        onPress={onClose}
        hitSlop={10}
        style={[styles.close, { top: insets.top + 8 }]}
      >
        <Ionicons name="close" size={22} color={colors.onInk} />
      </Pressable>
      <View style={[styles.caption, { paddingBottom: insets.bottom + 16 }]}>
        <Text style={styles.name}>{photo.photographer.name}</Text>
        <MonoText style={styles.meta}>{`${date} · ${heading}`}</MonoText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ink },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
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
  caption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 2,
    backgroundColor: 'rgba(19, 23, 20, 0.6)',
  },
  name: { fontSize: 15, fontWeight: '700', color: colors.onInk },
  meta: { fontSize: 12, color: colors.onInk },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import { formatClock } from '@hereandthen/core';
import { Image } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { mediaFiles } from '@/platform/media-files';
import { VideoPlayerView } from '@/platform/video';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

/**
 * A video of a note: its thumbnail with a play button and the length. Pressing it swaps in the
 * player with the system controls. `mediaRef` and `thumbRef` are paths relative to the document
 * directory.
 */
export function VideoPreview({
  mediaRef,
  thumbRef,
  durationMs,
  height = 200,
}: {
  mediaRef: string;
  thumbRef: string | null;
  durationMs: number | null;
  height?: number;
}) {
  const { t } = useTranslation('notes');
  const [playing, setPlaying] = useState(false);
  const label = t('video.preview', { duration: durationMs != null ? formatClock(durationMs) : '' });

  if (playing) {
    return (
      <View style={[styles.box, { height }]}>
        <VideoPlayerView uri={mediaFiles.uriOf(mediaRef)} style={StyleSheet.absoluteFill} />
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => setPlaying(true)}
      style={[styles.box, { height }]}
    >
      {thumbRef ? (
        <Image
          source={{ uri: mediaFiles.uriOf(thumbRef) }}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View style={styles.play}>
        <Ionicons name="play" size={22} color={colors.ink} />
      </View>
      {durationMs != null ? (
        <View style={styles.duration}>
          <MonoText style={styles.durationText}>{formatClock(durationMs)}</MonoText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#2D3548',
    alignItems: 'center',
    justifyContent: 'center',
  },
  play: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  duration: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  durationText: { color: colors.onInk, fontSize: 12 },
});

export const videoPreviewRadius = radii.card;

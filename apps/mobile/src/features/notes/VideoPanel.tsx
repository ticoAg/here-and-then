import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, text } from '@/ui/theme';

import { VideoPreview } from './VideoPreview';

export type StagedVideo = {
  /** Relative to the document directory. */
  mediaRef: string;
  thumbRef: string | null;
  durationMs: number | null;
};

/** The 视频 tab: record or choose a clip, preview it, retake. */
export function VideoPanel({
  video,
  busy,
  error,
  onRecord,
  onChoose,
}: {
  video: StagedVideo | null;
  /** Moving the clip into the app and making its thumbnail. */
  busy: boolean;
  error: string | null;
  onRecord: () => void;
  onChoose: () => void;
}) {
  const { t } = useTranslation('notes');
  return (
    <View style={styles.panel}>
      {video ? (
        <VideoPreview
          key={video.mediaRef}
          mediaRef={video.mediaRef}
          thumbRef={video.thumbRef}
          durationMs={video.durationMs}
        />
      ) : (
        <View style={styles.empty}>
          {busy ? <ActivityIndicator color={colors.ink} /> : null}
          <Text style={text.body}>{busy ? t('video.preparing') : t('video.empty')}</Text>
        </View>
      )}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onRecord}
          style={styles.button}
        >
          <Text style={styles.buttonText}>{video ? t('video.retake') : t('video.record')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onChoose}
          style={styles.button}
        >
          <Text style={styles.buttonText}>{t('video.choose')}</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 10 },
  empty: {
    height: 200,
    borderRadius: 16,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  buttons: { flexDirection: 'row', gap: 8 },
  button: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, color: colors.ink },
  error: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.error,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.errorBg,
  },
});

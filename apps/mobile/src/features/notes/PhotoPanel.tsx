import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { memo } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

import { useThumbnail } from '@/features/gallery/thumbnails';
import type { PhotoRef } from '@/platform/media-index';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

/** A photo offered for a note: the reference to draw it with, and its capture time and GPS. */
export type PhotoChoice = PhotoRef & {
  id: string;
  takenAt: number | null;
  /** GPS read from the original. */
  lat: number | null;
  lng: number | null;
};

const COLUMNS = 4;
const GAP = 4;

/** A square thumbnail with a round selection mark at the top right. */
export const NotePhotoThumb = memo(function NotePhotoThumb({
  photo,
  size,
  selected,
  onPress,
}: {
  photo: PhotoRef & { id: string };
  size: number;
  selected?: boolean;
  onPress?: () => void;
}) {
  const { t } = useTranslation('notes');
  const thumb = useThumbnail(photo);
  return (
    <Pressable
      accessibilityRole={onPress ? 'checkbox' : 'image'}
      accessibilityLabel={t('photos.photo')}
      accessibilityState={onPress ? { checked: !!selected } : undefined}
      onPress={onPress}
      style={[styles.thumb, { width: size, height: size }]}
    >
      {thumb.status === 'ready' ? (
        <Image
          source={{ uri: thumb.uri }}
          recyclingKey={photo.id}
          contentFit="cover"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
      ) : thumb.status === 'failed' ? (
        <View style={styles.thumbCenter}>
          <Ionicons name="image-outline" size={Math.round(size / 3)} color={colors.placeholder} />
        </View>
      ) : null}
      {onPress ? (
        <View style={[styles.dot, selected && styles.dotOn]}>
          {selected ? <Ionicons name="checkmark" size={12} color={colors.onInk} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
});

export type PhotoPanelProps = {
  /** Newest first: the strip of recent photos, then the ones picked from the library. */
  choices: readonly PhotoChoice[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  onPickFromLibrary: () => void;
  /** Matching picked photos to the index (this can include a scan). */
  resolving: boolean;
  /** Photos the user picked that could not be attached because they are not in the index. */
  notIndexed: number;
  /** The most photos a note takes. */
  max: number;
  caption: string;
  onCaptionChange: (value: string) => void;
};

/** The 图文 tab: recent photos to pick from, a button for the library, and the caption. */
export function PhotoPanel(props: PhotoPanelProps) {
  const { t } = useTranslation('notes');
  const { width } = useWindowDimensions();
  const size = Math.floor((width - spacing.gutter * 2 - GAP * (COLUMNS - 1)) / COLUMNS);
  const full = props.selected.length >= props.max;

  return (
    <View style={styles.panel}>
      <View style={styles.headRow}>
        <Text style={styles.head}>
          <Trans
            t={t}
            i18nKey="photos.header"
            values={{ n: formatNumber(props.selected.length) }}
            components={{ num: <MonoText style={styles.head} /> }}
          />
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={props.onPickFromLibrary}
          disabled={props.resolving || full}
          style={[styles.pick, (props.resolving || full) && styles.pickDisabled]}
        >
          {props.resolving ? (
            <ActivityIndicator size="small" color={colors.ink} />
          ) : (
            <Ionicons name="images-outline" size={16} color={colors.ink} />
          )}
          <Text style={styles.pickText}>{t('photos.pick')}</Text>
        </Pressable>
      </View>

      {props.choices.length > 0 ? (
        <View style={styles.grid}>
          {props.choices.map((photo) => (
            <NotePhotoThumb
              key={photo.id}
              photo={photo}
              size={size}
              selected={props.selected.includes(photo.id)}
              onPress={() => props.onToggle(photo.id)}
            />
          ))}
        </View>
      ) : (
        <Text style={text.caption}>{t('photos.empty')}</Text>
      )}
      {full ? <Text style={text.caption}>{t('photos.limit', { n: props.max })}</Text> : null}
      {props.resolving ? <Text style={text.caption}>{t('photos.indexing')}</Text> : null}
      {props.notIndexed > 0 ? (
        <Text style={styles.warn}>{t('photos.notIndexed', { n: props.notIndexed })}</Text>
      ) : null}

      <TextInput
        accessibilityLabel={t('photos.captionLabel')}
        value={props.caption}
        onChangeText={props.onCaptionChange}
        placeholder={t('photos.captionPlaceholder')}
        placeholderTextColor={colors.muted}
        multiline
        style={styles.caption}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  head: { fontSize: 13, color: colors.muted, flexShrink: 1 },
  pick: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pickDisabled: { opacity: 0.5 },
  pickText: { fontSize: 13, color: colors.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  thumb: { borderRadius: 8, overflow: 'hidden', backgroundColor: colors.surface2 },
  thumbCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute',
    right: 5,
    top: 5,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.card,
    backgroundColor: 'rgba(19, 23, 20, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotOn: { backgroundColor: colors.ink },
  warn: { fontSize: 12, lineHeight: 18, color: colors.warn },
  caption: {
    minHeight: 72,
    paddingVertical: 4,
    fontSize: 16,
    lineHeight: 26,
    color: colors.ink,
    textAlignVertical: 'top',
  },
});

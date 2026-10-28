import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { TripNoteKind } from '@hereandthen/core';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { PhotoRef } from '@/platform/media-index';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

import { Thumb } from './Thumb';

export type ThumbModel = { id: string; ref: PhotoRef };

export type EventCardModel = {
  id: string;
  number: number;
  /** Start time on the rail, `08:10`. */
  time: string;
  title: string;
  /** Time range and place detail. */
  meta: string;
  onSite: boolean;
  current: boolean;
  selected: boolean;
  thumbs: ThumbModel[];
  photoCount: number;
  stats: string;
  excerpt: string | null;
  canAddNote: boolean;
};

/**
 * One event of the events view (prototype 17): the rail with the start time and the number that
 * matches the map marker, and the card with place, check-in mark, thumbnails, counts and one
 * note excerpt.
 */
export const EventCardView = memo(function EventCardView({
  model,
  onSelect,
  onOpenPhoto,
  onRemovePhoto,
  onAddNote,
}: {
  model: EventCardModel;
  onSelect: (id: string) => void;
  onOpenPhoto: (photoId: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onAddNote: (id: string) => void;
}) {
  const { t } = useTranslation('trip');
  const hot = model.current || model.selected;
  return (
    <View style={styles.eventRow}>
      <View style={styles.rail}>
        <MonoText style={styles.railTime}>{model.time}</MonoText>
        <View style={[styles.dot, { backgroundColor: model.current ? colors.accent : colors.ink }]}>
          <MonoText medium style={styles.dotText}>
            {model.number}
          </MonoText>
        </View>
        <View style={styles.railLine} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${model.number} ${model.title}`}
        accessibilityState={{ selected: model.selected }}
        onPress={() => onSelect(model.id)}
        style={[styles.card, hot && model.selected && styles.cardSelected]}
      >
        <View style={styles.cardTop}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={2} style={styles.cardTitle}>
              {model.title}
            </Text>
            <Text style={styles.meta}>{model.meta}</Text>
          </View>
          {model.onSite ? (
            <View style={styles.onSite}>
              <MaterialIcons name="where-to-vote" size={12} color={colors.onInk} />
              <Text style={styles.onSiteText}>{t('event.onSite')}</Text>
            </View>
          ) : null}
          {model.current ? (
            <View style={styles.currentChip}>
              <Text style={styles.currentText}>{t('event.current')}</Text>
            </View>
          ) : null}
        </View>
        {model.thumbs.length > 0 ? (
          <View style={styles.thumbs}>
            {model.thumbs.map((th, i) => (
              <Thumb
                key={th.id}
                photo={th.ref}
                label={t('event.openPhoto')}
                onPress={() => onOpenPhoto(th.id)}
                onLongPress={() => onRemovePhoto(th.id)}
                style={styles.thumb}
              >
                {i === 3 && model.photoCount > 4 ? (
                  <View style={styles.more}>
                    <MonoText medium style={styles.moreText}>
                      +{model.photoCount - 3}
                    </MonoText>
                  </View>
                ) : null}
              </Thumb>
            ))}
          </View>
        ) : null}
        {model.stats ? <MonoText style={styles.stats}>{model.stats}</MonoText> : null}
        {model.excerpt ? (
          <View style={styles.excerpt}>
            <Ionicons
              name="document-text-outline"
              size={14}
              color={colors.inkSoft}
              style={{ marginTop: 3 }}
            />
            <Text numberOfLines={3} style={styles.excerptText}>
              “{model.excerpt}”
            </Text>
          </View>
        ) : null}
        {model.canAddNote ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={8}
            onPress={() => onAddNote(model.id)}
            style={styles.addNote}
          >
            <Ionicons name="add" size={14} color={colors.link} />
            <Text style={styles.addNoteText}>{t('event.addNote')}</Text>
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
});

export type TimelineRowModel = {
  key: string;
  time: string;
  kind: 'photos' | TripNoteKind | 'checkIn';
  text: string;
  place: string | null;
  onPress?: () => void;
  /** Thumbnails of a photo row. */
  thumbs?: ThumbModel[];
  moreCount?: number;
  onLongPress?: () => void;
};

const KIND_ICON = {
  photos: 'camera-outline',
  text: 'document-text-outline',
  photoText: 'images-outline',
  voice: 'mic-outline',
  video: 'videocam-outline',
  checkIn: 'location-outline',
} as const;

/** One row of the timeline view: time, kind icon, text and place; photo rows add a thumbnail strip. */
export const TimelineRowView = memo(function TimelineRowView({
  model,
  onOpenPhoto,
  onRemovePhoto,
}: {
  model: TimelineRowModel;
  onOpenPhoto: (photoId: string) => void;
  onRemovePhoto: (photoId: string) => void;
}) {
  const { t } = useTranslation('trip');
  return (
    <View style={styles.lineBlock}>
      <Pressable
        accessibilityRole={model.onPress ? 'button' : undefined}
        disabled={!model.onPress}
        onPress={model.onPress}
        onLongPress={model.onLongPress}
        style={styles.line}
      >
        <MonoText style={styles.lineTime}>{model.time}</MonoText>
        <View style={styles.lineIcon}>
          <Ionicons name={KIND_ICON[model.kind]} size={15} color={colors.ink} />
        </View>
        <View style={{ flex: 1, gap: 1, paddingVertical: 6 }}>
          <Text numberOfLines={2} style={styles.lineText}>
            {model.text}
          </Text>
          {model.place ? <Text style={styles.meta}>{model.place}</Text> : null}
        </View>
      </Pressable>
      {model.thumbs && model.thumbs.length > 0 ? (
        <View style={styles.lineThumbs}>
          {model.thumbs.map((th) => (
            <Thumb
              key={th.id}
              photo={th.ref}
              label={t('event.openPhoto')}
              onPress={() => onOpenPhoto(th.id)}
              onLongPress={() => onRemovePhoto(th.id)}
              style={styles.lineThumb}
            />
          ))}
          {model.moreCount ? (
            <View style={[styles.lineThumb, styles.lineMore]}>
              <MonoText style={styles.lineMoreText}>
                {t('line.more', { n: model.moreCount })}
              </MonoText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  eventRow: { flexDirection: 'row', columnGap: 8, paddingBottom: 12 },
  rail: { width: 40, alignItems: 'center', gap: 4 },
  railTime: { fontSize: 11, color: colors.muted },
  dot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dotText: { fontSize: 11, color: colors.onInk },
  railLine: { flex: 1, width: 1, backgroundColor: colors.borderSoft },
  card: {
    flex: 1,
    minWidth: 0,
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.ground,
    borderWidth: 1.5,
    borderColor: colors.ground,
  },
  cardSelected: { borderColor: colors.accent },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  onSite: {
    height: 22,
    paddingLeft: 6,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  onSiteText: { fontSize: 11, color: colors.onInk },
  currentChip: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: radii.pill,
    backgroundColor: '#FDF0E7',
    justifyContent: 'center',
  },
  currentText: { fontSize: 11, color: '#9A3412' },
  thumbs: { flexDirection: 'row', gap: 4 },
  thumb: { flex: 1, height: 56, borderRadius: radii.chip },
  more: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(19, 23, 20, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { fontSize: 13, color: colors.onInk },
  stats: { fontSize: 12, color: colors.inkSoft },
  excerpt: { flexDirection: 'row', gap: 6 },
  excerptText: { flex: 1, fontSize: 13, lineHeight: 20, color: colors.inkSoft },
  addNote: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' },
  addNoteText: { fontSize: 12, color: colors.link },
  lineBlock: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  line: { minHeight: 48, flexDirection: 'row', alignItems: 'center', columnGap: 8 },
  lineTime: { width: 44, fontSize: 12, color: colors.muted },
  lineIcon: {
    width: 24,
    height: 24,
    borderRadius: 8,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineText: { fontSize: 14, color: colors.ink },
  lineThumbs: { flexDirection: 'row', gap: 4, paddingLeft: 76, paddingBottom: 8 },
  lineThumb: { width: 40, height: 40, borderRadius: 6 },
  lineMore: { backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  lineMoreText: { fontSize: 11, color: colors.inkSoft },
});

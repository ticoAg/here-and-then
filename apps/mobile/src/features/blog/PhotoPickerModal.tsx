import { tripPhotosQuery } from '@hereandthen/db';
import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { Thumb } from '@/features/trips/Thumb';
import { tCount } from '@/i18n/count';
import type { SourceKind } from '@/platform/media-index';
import { colors, spacing } from '@/ui/theme';

const COLUMNS = 4;
const GAP = 2;
/** A photo grid shows at most this many photos in the document (blog-schema `maxGridPhotos`). */
const MAX_PICK = 9;

/**
 * The photos of a trip to put in the blog: several for 照片 (up to nine, one grid), one for
 * 更换封面. Resolves with the chosen ids; `onClose` without a choice.
 */
export function PhotoPickerModal({
  tripId,
  mode,
  onDone,
  onClose,
}: {
  tripId: string;
  mode: 'many' | 'one';
  onDone: (ids: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('blog');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const items = useMemo(
    () =>
      tripPhotosQuery(db, tripId)
        .all()
        .map((r) => ({
          id: r.id,
          sourceKind: r.sourceKind as SourceKind,
          sourceId: r.sourceId,
        })),
    [tripId],
  );
  const size = (width - GAP * (COLUMNS - 1)) / COLUMNS;

  const toggle = (id: string) => {
    if (mode === 'one') {
      onDone([id]);
      return;
    }
    setSelected((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= MAX_PICK
          ? prev
          : [...prev, id],
    );
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.side}>
            <Text style={styles.headerText}>{t('common:cancel')}</Text>
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            {t(mode === 'many' ? 'pick.photosTitle' : 'pick.coverTitle')}
          </Text>
          {mode === 'many' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: selected.length === 0 }}
              disabled={selected.length === 0}
              onPress={() => onDone([...selected])}
              style={[styles.side, { alignItems: 'flex-end' }]}
            >
              <Text
                style={[styles.headerText, selected.length === 0 && { color: colors.placeholder }]}
              >
                {selected.length === 0
                  ? t('pick.add')
                  : tCount(t, 'pick.addCount', selected.length)}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.side} />
          )}
        </View>
        {mode === 'many' ? (
          <Text style={styles.hint}>{t('pick.photosHint', { max: MAX_PICK })}</Text>
        ) : null}
        <FlashList
          data={items}
          numColumns={COLUMNS}
          keyExtractor={(item) => item.id}
          extraData={selected}
          ListEmptyComponent={<Text style={styles.empty}>{t('pick.photosEmpty')}</Text>}
          contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
          renderItem={({ item, index }) => {
            const order = selected.indexOf(item.id);
            const on = order >= 0;
            return (
              <View style={{ marginLeft: index % COLUMNS === 0 ? 0 : GAP, marginBottom: GAP }}>
                <Thumb
                  photo={item}
                  label={t(on ? 'pick.selected' : 'pick.select')}
                  onPress={() => toggle(item.id)}
                  style={{ width: size, height: size }}
                >
                  {on ? <View style={styles.selectedWash} /> : null}
                  {mode === 'many' ? (
                    <View style={[styles.check, on && styles.checkOn]}>
                      {on ? <Text style={styles.checkText}>{order + 1}</Text> : null}
                    </View>
                  ) : null}
                </Thumb>
              </View>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.card },
  header: {
    height: 52,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  side: { minWidth: 72, height: 44, justifyContent: 'center' },
  headerText: { fontSize: 15, color: colors.ink },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  hint: { paddingHorizontal: spacing.gutter, paddingBottom: 8, fontSize: 12, color: colors.muted },
  empty: { textAlign: 'center', padding: 32, fontSize: 14, color: colors.muted },
  selectedWash: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(19, 23, 20, 0.35)' },
  check: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.onInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkText: { fontSize: 12, fontWeight: '700', color: colors.onInk },
});

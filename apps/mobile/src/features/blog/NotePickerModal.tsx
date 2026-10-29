import Ionicons from '@expo/vector-icons/Ionicons';
import { noteText } from '@hereandthen/core';
import { tripNotesQuery } from '@hereandthen/db';
import { FlashList } from '@shopify/flash-list';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { deviceOffsetMin, formatClock, formatShortDate } from '@/features/trips/format';
import { i18n } from '@/i18n';
import { colors, radii, spacing } from '@/ui/theme';

type Row = {
  id: string;
  voice: boolean;
  text: string;
  createdAt: number;
};

/**
 * The quick notes of a trip that have text (voice notes: the transcript), to quote in the blog.
 * `onPick` gets the id of the chosen note.
 */
export function NotePickerModal({
  tripId,
  onPick,
  onClose,
}: {
  tripId: string;
  onPick: (noteId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('blog');
  const insets = useSafeAreaInsets();
  const rows = useMemo<Row[]>(
    () =>
      tripNotesQuery(db, tripId)
        .all()
        .flatMap((n) => {
          const text = noteText(n);
          return text === null
            ? []
            : [{ id: n.id, voice: n.kind === 'voice', text, createdAt: n.createdAt }];
        }),
    [tripId],
  );
  const tTrips = i18n.getFixedT(null, 'trips');

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.side}>
            <Text style={styles.headerText}>{t('common:cancel')}</Text>
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            {t('pick.notesTitle')}
          </Text>
          <View style={styles.side} />
        </View>
        <FlashList
          data={rows}
          keyExtractor={(row) => row.id}
          ListEmptyComponent={<Text style={styles.empty}>{t('pick.notesEmpty')}</Text>}
          contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => onPick(item.id)}
              style={styles.row}
            >
              <Ionicons
                name={item.voice ? 'mic-outline' : 'document-text-outline'}
                size={20}
                color={colors.ink}
              />
              <View style={styles.rowText}>
                <Text numberOfLines={3} style={styles.body}>
                  {item.text}
                </Text>
                <Text style={styles.caption}>
                  {formatShortDate(tTrips, item.createdAt)} ·{' '}
                  {formatClock(item.createdAt, deviceOffsetMin(item.createdAt))}
                  {item.voice ? ` · ${t('pick.voice')}` : ''}
                </Text>
              </View>
            </Pressable>
          )}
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
  empty: { textAlign: 'center', padding: 32, fontSize: 14, color: colors.muted },
  row: {
    flexDirection: 'row',
    gap: 12,
    marginHorizontal: spacing.gutter,
    marginBottom: 8,
    padding: 12,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
  },
  rowText: { flex: 1, gap: 4 },
  body: { fontSize: 15, lineHeight: 22, color: colors.ink },
  caption: { fontSize: 12, color: colors.muted },
});

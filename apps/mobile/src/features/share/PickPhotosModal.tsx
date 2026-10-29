import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useThumbnail } from '@/features/gallery/thumbnails';
import type { PhotoRow } from '@/features/gallery/usePhotos';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, spacing } from '@/ui/theme';

import { tCount } from '@/i18n/count';

const COLUMNS = 4;
const GAP = 3;

/** A photo's thumbnail filling its parent, or a placeholder while it loads or when it failed. */
export function ThumbFill({ photo }: { photo: Pick<PhotoRow, 'id' | 'sourceKind' | 'sourceId'> }) {
  const thumb = useThumbnail(photo);
  if (thumb.status === 'ready') {
    return (
      <Image
        source={{ uri: thumb.uri }}
        recyclingKey={photo.id}
        contentFit="cover"
        transition={100}
        style={StyleSheet.absoluteFill}
      />
    );
  }
  if (thumb.status === 'failed') {
    return (
      <View style={styles.center}>
        <Ionicons name="image-outline" size={20} color={colors.placeholder} />
      </View>
    );
  }
  return null;
}

const Tile = memo(function Tile({
  photo,
  size,
  selected,
  readable,
  onToggle,
}: {
  photo: PhotoRow;
  size: number;
  selected: boolean;
  readable: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: !readable }}
      disabled={!readable}
      onPress={() => onToggle(photo.id)}
      style={[styles.tile, { width: size, height: size }, !readable && styles.dim]}
    >
      <ThumbFill photo={photo} />
      {selected ? (
        <>
          <View style={styles.selectedOverlay} pointerEvents="none" />
          <View style={[styles.check, styles.checkOn]}>
            <Ionicons name="checkmark" size={13} color={colors.onInk} />
          </View>
        </>
      ) : readable ? (
        <View style={[styles.check, styles.checkOff]} />
      ) : null}
    </Pressable>
  );
});

/**
 * A grid of the library to pick the photos of a manual share from (the 继续选择 of screen 10).
 * Photos whose original cannot be read now are dimmed and cannot be picked. 完成 hands back the
 * picked ids; 取消 leaves the share as it was.
 */
export function PickPhotosModal({
  rows,
  readable,
  initial,
  onDone,
  onCancel,
}: {
  rows: readonly PhotoRow[];
  /** Ids of photos that can be shared now. */
  readable: ReadonlySet<string>;
  initial: readonly string[];
  onDone: (ids: string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const size = Math.floor((width - 2 * spacing.gutter - GAP * (COLUMNS - 1)) / COLUMNS);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(initial));

  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const selectableIds = useMemo(
    () => rows.filter((r) => readable.has(r.id)).map((r) => r.id),
    [rows, readable],
  );
  const allOn = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

  return (
    <Modal animationType="slide" onRequestClose={onCancel}>
      <View style={styles.screen}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={styles.side}>
            <Text style={styles.cancel}>{t('common:cancel')}</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            {tCount(t, 'pick.selected', selected.size, { n: formatNumber(selected.size) })}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => onDone([...selected])}
            style={[styles.side, { alignItems: 'flex-end' }]}
          >
            <Text style={styles.done}>{t('pick.done')}</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => setSelected(allOn ? new Set() : new Set(selectableIds))}
          disabled={selectableIds.length === 0}
          style={styles.allRow}
        >
          <Text style={styles.link}>{allOn ? t('pick.selectNone') : t('pick.selectAll')}</Text>
          <MonoText style={styles.count}>{formatNumber(selectableIds.length)}</MonoText>
        </Pressable>
        <FlashList
          data={rows as PhotoRow[]}
          extraData={selected}
          numColumns={COLUMNS}
          keyExtractor={(r) => r.id}
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <Tile
                photo={item}
                size={size}
                selected={selected.has(item.id)}
                readable={readable.has(item.id)}
                onToggle={toggle}
              />
            </View>
          )}
          ListEmptyComponent={<Text style={styles.empty}>{t('pick.empty')}</Text>}
          contentContainerStyle={{
            paddingHorizontal: spacing.gutter,
            paddingBottom: insets.bottom + 16,
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.gutter,
    height: 64,
  },
  side: { minWidth: 72, height: 44, justifyContent: 'center' },
  cancel: { fontSize: 15, color: colors.ink },
  done: { fontSize: 15, fontWeight: '700', color: colors.link },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  allRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.gutter,
    height: 40,
  },
  link: { fontSize: 13, fontWeight: '500', color: colors.link },
  count: { fontSize: 12, color: colors.muted },
  cell: { paddingBottom: GAP, alignItems: 'center' },
  tile: { backgroundColor: colors.surface2, overflow: 'hidden' },
  dim: { opacity: 0.35 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  selectedOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 3,
    borderColor: colors.ink,
  },
  check: {
    position: 'absolute',
    right: 6,
    top: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.ink },
  checkOff: { backgroundColor: 'rgba(19, 23, 20, 0.2)' },
  empty: { fontSize: 15, color: colors.muted, textAlign: 'center', marginVertical: 24 },
});

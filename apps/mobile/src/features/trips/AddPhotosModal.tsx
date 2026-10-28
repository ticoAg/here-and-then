import Ionicons from '@expo/vector-icons/Ionicons';
import { tripCandidatePhotosQuery, type Trip } from '@hereandthen/db';
import { FlashList } from '@shopify/flash-list';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import type { SourceKind } from '@/platform/media-index';
import { colors, radii, spacing } from '@/ui/theme';

import { addPhotosToTrip } from './membership';
import { Thumb } from './Thumb';

const DAY_MS = 86_400_000;
const COLUMNS = 4;
const GAP = 2;

type Scope = 'near' | 'all';
type Candidate = {
  id: string;
  sourceKind: SourceKind;
  sourceId: string;
  tripId: string | null;
};

/**
 * "加入过去的照片": a full-screen picker over photos that are not in the trip yet. By default it
 * lists the photos taken within three days around the trip; "全部照片" lists every photo. Photos
 * that belong to another trip are marked and can still be taken.
 */
export function AddPhotosModal({
  visible,
  trip,
  onClose,
}: {
  visible: boolean;
  trip: Pick<Trip, 'id' | 'startAt' | 'endAt'>;
  onClose: () => void;
}) {
  const { t } = useTranslation('trip');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [scope, setScope] = useState<Scope>('near');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [items, setItems] = useState<Candidate[]>([]);

  useEffect(() => {
    if (!visible) return;
    setSelected(new Set());
    const now = Date.now();
    const from = scope === 'all' || trip.startAt == null ? 0 : trip.startAt - 3 * DAY_MS;
    const to = scope === 'all' ? now + DAY_MS : (trip.endAt ?? now) + 3 * DAY_MS;
    const rows = tripCandidatePhotosQuery(db, { tripId: trip.id, fromMs: from, toMs: to }).all();
    setItems(
      rows.map((r) => ({
        id: r.id,
        sourceKind: r.sourceKind,
        sourceId: r.sourceId,
        tripId: r.tripId,
      })),
    );
  }, [visible, scope, trip.id, trip.startAt, trip.endAt]);

  const size = useMemo(() => (width - GAP * (COLUMNS - 1)) / COLUMNS, [width]);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirm = () => {
    addPhotosToTrip(trip.id, [...selected]);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.side}>
            <Text style={styles.headerText}>{t('common:cancel')}</Text>
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            {t('add.title')}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: selected.size === 0 }}
            disabled={selected.size === 0}
            onPress={confirm}
            style={[styles.side, { alignItems: 'flex-end' }]}
          >
            <Text style={[styles.headerText, selected.size === 0 && { color: colors.placeholder }]}>
              {selected.size === 0 ? t('add.confirm') : tCount(t, 'add.confirmCount', selected.size)}
            </Text>
          </Pressable>
        </View>
        <View style={styles.scopes}>
          {(['near', 'all'] as const).map((s) => (
            <Pressable
              key={s}
              accessibilityRole="button"
              accessibilityState={{ selected: scope === s }}
              onPress={() => setScope(s)}
              style={[styles.scope, scope === s && styles.scopeOn]}
            >
              <Text style={[styles.scopeText, scope === s && { color: colors.onInk }]}>
                {t(`add.${s}`)}
              </Text>
            </Pressable>
          ))}
        </View>
        <FlashList
          data={items}
          numColumns={COLUMNS}
          keyExtractor={(item) => item.id}
          extraData={selected}
          ListEmptyComponent={<Text style={styles.empty}>{t('add.empty')}</Text>}
          contentContainerStyle={{ paddingBottom: insets.bottom + 8 }}
          renderItem={({ item, index }) => {
            const on = selected.has(item.id);
            return (
              <View style={{ marginLeft: index % COLUMNS === 0 ? 0 : GAP, marginBottom: GAP }}>
                <Thumb
                  photo={item}
                  label={on ? t('add.selected') : t('add.select')}
                  onPress={() => toggle(item.id)}
                  style={{ width: size, height: size }}
                >
                  {on ? <View style={styles.selectedWash} /> : null}
                  <View style={[styles.check, on && styles.checkOn]}>
                    {on ? <Ionicons name="checkmark" size={14} color={colors.onInk} /> : null}
                  </View>
                  {item.tripId ? (
                    <View style={styles.other} accessibilityLabel={t('add.inOther')}>
                      <Ionicons name="git-branch-outline" size={12} color={colors.ink} />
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
  scopes: { flexDirection: 'row', gap: 8, paddingHorizontal: spacing.gutter, paddingBottom: 8 },
  scope: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  scopeOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  scopeText: { fontSize: 12, fontWeight: '500', color: colors.ink },
  empty: { textAlign: 'center', padding: 32, fontSize: 14, color: colors.muted },
  selectedWash: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(19, 23, 20, 0.35)' },
  check: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.onInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  other: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

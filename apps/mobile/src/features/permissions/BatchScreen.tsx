import Ionicons from '@expo/vector-icons/Ionicons';
import {
  allSelected,
  buildBatchItems,
  countSelectedInZones,
  EMPTY_SELECTION,
  groupTimeline,
  idsInPrivacyZones,
  pruneSelection,
  setIds,
  toggleAll,
  toggleId,
  UNKNOWN_TIME_KEY,
  type BatchItem,
  type Selection,
} from '@hereandthen/core';
import { batchPhotosQuery, listPrivacyZonesQuery, toPrivacyZone } from '@hereandthen/db';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { requestSignIn } from '@/features/account/account-store';
import { formatDayTitle, formatPlace } from '@/features/timeline/format';
import { dropSelection, peekSelection, putSelection } from '@/navigation/selection-handoff';
import { routes } from '@/navigation/routes';
import { appConfig } from '@/platform/app-config';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing } from '@/ui/theme';

import { BatchTile, type BatchRow } from './BatchTile';
import {
  applyStorage,
  confirm,
  ensureAccountForServerPhotos,
  replicasToDelete,
} from './change-storage';
import { leave } from './leave';
import { STORAGE_ICON, ZONE_ICON } from './storage-ui';
import { batchToastText } from './summary-text';
import { Toast, useToast } from './Toast';

const COLUMNS = 4;
const GAP = 3;
/** Above the bottom bar (hint line, buttons and padding). */
const TOAST_BOTTOM = 124;

/**
 * 13 批量设置: pick photos, then set them to 仅本地, Cloud 私人 or Cloud 公开. Photos are grouped by
 * day and place like the timeline. The selection is a `Set` of ids, so selecting thousands of
 * photos costs one pass over the ids and the list only draws the tiles on screen.
 *
 * - 仅本地 asks for confirmation when Cloud copies would be deleted (decision 5).
 * - Cloud 私人 asks for an account first, then applies at once and tells what happened.
 * - Cloud 公开 hands the selection to the publish screen, which applies the change after its
 *   confirmation; nothing is changed here.
 */
export function BatchScreen({ requestId }: { requestId: string }) {
  const { t } = useTranslation('permissions');
  const { t: tl } = useTranslation('timeline');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tile = Math.floor((width - 2 * spacing.gutter - GAP * (COLUMNS - 1)) / COLUMNS);

  const { data: photos, updatedAt: loadedAt } = useLiveQuery(batchPhotosQuery(db));
  const { data: zoneRows } = useLiveQuery(listPrivacyZonesQuery(db));

  // The photos handed over by the opener (gallery 选择 hands none, photo detail hands one). Peek
  // rather than take: a rebuilt screen must still find them; they are dropped once it is shown.
  const [preselected] = useState<readonly string[]>(() => peekSelection(requestId) ?? []);
  useEffect(() => () => dropSelection(requestId), [requestId]);
  const [selection, setSelection] = useState<Selection>(() => new Set(preselected));
  const [busy, setBusy] = useState(false);
  const { message: toastMessage, show: showToast, hide: hideToast } = useToast();

  const groups = useMemo(() => groupTimeline<BatchRow>(photos), [photos]);
  const items = useMemo(() => buildBatchItems(groups, COLUMNS), [groups]);
  const allIds = useMemo(() => photos.map((p) => p.id), [photos]);
  const zoneIds = useMemo(
    () => idsInPrivacyZones(photos, zoneRows.map(toPrivacyZone)),
    [photos, zoneRows],
  );

  // Photos that went away while the screen was open (a scan, a delete) are no longer selected.
  // Only once the first read has finished, or the preselection would be wiped.
  // (Adjusting state while rendering, as React recommends for state derived from other state.)
  const [prunedFor, setPrunedFor] = useState<readonly string[] | null>(null);
  if (loadedAt && prunedFor !== allIds) {
    setPrunedFor(allIds);
    const pruned = pruneSelection(selection, allIds);
    if (pruned.size !== selection.size) setSelection(pruned);
  }

  // Opened for one photo (from its detail): bring it into view.
  const listRef = useRef<FlashListRef<BatchItem<BatchRow>>>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    const first = preselected[0];
    if (scrolled.current || first === undefined || items.length === 0) return;
    scrolled.current = true;
    const index = items.findIndex((i) => i.type === 'row' && i.photos.some((p) => p.id === first));
    if (index > 0) void listRef.current?.scrollToIndex({ index, viewPosition: 0.4 });
  }, [items, preselected]);

  const toggle = useCallback(
    (id: string) => {
      hideToast();
      setSelection((prev) => toggleId(prev, id));
    },
    [hideToast],
  );

  const selectedCount = selection.size;
  const allOn = allSelected(selection, allIds);
  const zoneCount = useMemo(() => countSelectedInZones(selection, zoneIds), [selection, zoneIds]);
  const cloudAvailable = appConfig.features.cloud;

  const setLocalOnly = async () => {
    const ids = [...selection];
    const copies = replicasToDelete(ids);
    if (
      copies > 0 &&
      !(await confirm({
        title:
          copies === 1
            ? t('batchScreen.deleteCopies.titleOne', { n: copies })
            : t('batchScreen.deleteCopies.title', { n: copies }),
        message: t('batchScreen.deleteCopies.message'),
        confirmLabel: t('batchScreen.deleteCopies.confirm'),
        cancelLabel: t('batchScreen.cancel'),
      }))
    ) {
      return;
    }
    // The copies are deleted by the sync engine: signed out, that never happens.
    if (!(await ensureAccountForServerPhotos(ids))) return;
    finish(ids, 'localOnly');
  };

  const setCloudPrivate = async () => {
    const ids = [...selection];
    if (!(await requestSignIn('cloudStorage'))) return;
    finish(ids, 'cloudPrivate');
  };

  const finish = (ids: string[], target: 'localOnly' | 'cloudPrivate') => {
    try {
      const { plan, otherAccount } = applyStorage(ids, target);
      setSelection(EMPTY_SELECTION);
      showToast(batchToastText(t, target, plan.summary, otherAccount));
    } catch {
      Alert.alert(t('error.title'), t('batchScreen.error'));
    }
  };

  const guarded = (action: () => Promise<void>) => async () => {
    if (busy || selectedCount === 0) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const setPublic = () => {
    if (selectedCount === 0) return;
    router.push(routes.publish({ requestId: putSelection([...selection]) }));
  };

  const renderItem = useCallback(
    ({ item }: { item: BatchItem<BatchRow> }) => {
      if (item.type === 'row') {
        return (
          <View style={styles.row}>
            {item.photos.map((p) => (
              <BatchTile
                key={p.id}
                photo={p}
                size={tile}
                selected={selection.has(p.id)}
                inZone={zoneIds.has(p.id)}
                onToggle={toggle}
              />
            ))}
          </View>
        );
      }
      const { group, ids } = item;
      const place = formatPlace(tl, group.place);
      const day =
        group.date && group.key !== UNKNOWN_TIME_KEY
          ? formatDayTitle(tl, group.date)
          : tl('unknownTime');
      const title = place ? `${day} · ${place}` : day;
      const on = allSelected(selection, ids);
      return (
        <View style={styles.head}>
          <Text style={styles.headTitle} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(
              on ? 'batchScreen.group.clearLabel' : 'batchScreen.group.selectLabel',
              { title },
            )}
            hitSlop={{ top: 6, bottom: 6, left: 8, right: 0 }}
            onPress={() => {
              hideToast();
              setSelection((prev) => setIds(prev, ids, !on));
            }}
            style={styles.link}
          >
            <Text style={styles.linkText}>
              {on ? t('batchScreen.group.clear') : t('batchScreen.group.select')}
            </Text>
          </Pressable>
        </View>
      );
    },
    [selection, zoneIds, tile, toggle, tl, t, hideToast],
  );

  const legend = [
    { key: 'localOnly', icon: STORAGE_ICON.localOnly },
    { key: 'cloudPrivate', icon: STORAGE_ICON.cloudPrivate },
    { key: 'cloudPublic', icon: STORAGE_ICON.cloudPublic },
    { key: 'zone', icon: ZONE_ICON.home },
  ] as const;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.titleRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => leave(routes.permissions)}
            style={[styles.headerSide, { alignItems: 'flex-start' }]}
          >
            <Text style={styles.cancel}>{t('batchScreen.cancel')}</Text>
          </Pressable>
          <Text
            style={styles.title}
            accessibilityRole="header"
            accessibilityLabel={t('batchScreen.selectedLabel', { n: selectedCount })}
          >
            <Trans
              t={t}
              i18nKey="batchScreen.selected"
              values={{ n: formatNumber(selectedCount) }}
              components={{ num: <MonoText style={styles.title} /> }}
            />
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              hideToast();
              setSelection(toggleAll(selection, allIds));
            }}
            disabled={allIds.length === 0}
            style={[styles.headerSide, { alignItems: 'flex-end' }]}
          >
            <Text style={[styles.linkText, styles.headerLink]}>
              {allOn ? t('batchScreen.selectNone') : t('batchScreen.selectAll')}
            </Text>
          </Pressable>
        </View>
        <View accessibilityLabel={t('batchScreen.legend.label')} style={styles.legend}>
          {legend.map((l) => (
            <View key={l.key} style={styles.legendItem}>
              <Ionicons name={l.icon} size={14} color={colors.ink} />
              <Text style={styles.legendText}>{t(`batchScreen.legend.${l.key}`)}</Text>
            </View>
          ))}
        </View>
      </View>

      <FlashList
        ref={listRef}
        data={items}
        extraData={selection}
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        ListEmptyComponent={<Text style={styles.empty}>{t('batchScreen.empty')}</Text>}
        contentContainerStyle={styles.list}
      />

      <Toast
        message={toastMessage}
        style={[styles.toast, { bottom: TOAST_BOTTOM + insets.bottom }]}
      />

      <View style={[styles.bar, { paddingBottom: 12 + insets.bottom }]}>
        {selectedCount === 0 ? (
          <Text style={styles.none}>{t('batchScreen.bar.none')}</Text>
        ) : (
          <>
            <Text style={styles.hint} accessibilityLiveRegion="polite">
              {!cloudAvailable
                ? t('batchScreen.bar.noCloud')
                : zoneCount > 0
                  ? zoneCount === 1
                    ? t('batchScreen.bar.zoneHintOne', { n: zoneCount })
                    : t('batchScreen.bar.zoneHint', { n: zoneCount })
                  : t('batchScreen.bar.set')}
            </Text>
            <View style={styles.actions}>
              <ActionButton
                icon={STORAGE_ICON.localOnly}
                label={t('batchScreen.bar.localOnly')}
                disabled={busy}
                onPress={guarded(setLocalOnly)}
              />
              <ActionButton
                icon={STORAGE_ICON.cloudPrivate}
                label={t('batchScreen.bar.cloudPrivate')}
                disabled={busy || !cloudAvailable}
                onPress={guarded(setCloudPrivate)}
              />
              <ActionButton
                icon={STORAGE_ICON.cloudPublic}
                label={t('batchScreen.bar.cloudPublic')}
                filled
                disabled={busy || !cloudAvailable}
                onPress={setPublic}
              />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

function ActionButton({
  icon,
  label,
  filled,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  filled?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const color = filled ? colors.onInk : colors.ink;
  const style: StyleProp<ViewStyle> = [
    styles.action,
    filled ? styles.actionFilled : styles.actionOutline,
    disabled && styles.actionDisabled,
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={style}
    >
      <Ionicons name={icon} size={16} color={color} />
      <Text
        style={[styles.actionText, { color }, filled && styles.actionTextFilled]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: { paddingHorizontal: spacing.gutter, paddingBottom: 8, gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', height: 44 },
  headerSide: { minWidth: 72, height: 44, justifyContent: 'center' },
  cancel: { fontSize: 15, color: colors.ink },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  headerLink: { fontSize: 15 },
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 10,
    rowGap: 2,
    minHeight: 22,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendText: { fontSize: 12, color: colors.inkSoft },
  list: { paddingHorizontal: spacing.gutter, paddingTop: 4, paddingBottom: 20 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 40,
    gap: 12,
    paddingTop: 8,
  },
  headTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.ink },
  link: { height: 32, justifyContent: 'center' },
  linkText: { fontSize: 13, fontWeight: '500', color: colors.link },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP },
  empty: { fontSize: 15, color: colors.muted, textAlign: 'center', marginVertical: 24 },
  toast: { position: 'absolute', left: spacing.gutter, right: spacing.gutter },
  bar: {
    paddingTop: 10,
    paddingHorizontal: spacing.gutter,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.tabBorder,
    gap: 8,
  },
  none: {
    height: 72,
    textAlignVertical: 'center',
    textAlign: 'center',
    fontSize: 14,
    color: colors.muted,
  },
  hint: { fontSize: 12, lineHeight: 16, color: colors.muted },
  actions: { flexDirection: 'row', gap: 8 },
  action: {
    flex: 1,
    height: 48,
    borderRadius: radii.tile,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
  actionOutline: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  actionFilled: { backgroundColor: colors.ink },
  actionDisabled: { opacity: 0.4 },
  actionText: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  actionTextFilled: { fontWeight: '700' },
});

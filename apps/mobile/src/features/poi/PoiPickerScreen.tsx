import Ionicons from '@expo/vector-icons/Ionicons';
import {
  classifyPoiCandidates,
  formatDistance,
  type LatLng,
  type PoiConfidence,
} from '@hereandthen/core';
import { poiByIdQuery, type Poi } from '@hereandthen/db';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { useDebounced } from '@/features/map/useDebounced';
import { tCount } from '@/i18n/count';
import { resolvePickerResult, type PoiPickResult } from '@/navigation/picker-result';
import { routes, type PoiPurpose } from '@/navigation/routes';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { poiTypeLabel } from './labels';
import {
  createCustomPlace,
  listNearbyLocal,
  listRecent,
  markUsed,
  mergeSearch,
  poiName,
  refreshNearby,
  searchLocal,
  searchRemote,
  type PoiItem,
  type RemoteState,
} from './poi-service';
import { useDevicePosition } from './useDevicePosition';

type Props = {
  /** Point to list places around; null uses the device position. */
  at: LatLng | null;
  purpose: PoiPurpose;
  /** Key of the answer in the picker-result store. */
  requestId: string;
  /** The place currently set (`pois.id`). */
  poiId: string | null;
};

/** The dark "auto-detected" card's icon tile (prototype 19). */
const TILE_DARK = '#2C332E';
const SEARCH_DEBOUNCE_MS = 300;

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace(routes.map);
}

/**
 * 19 选择地点, a modal. Without input it lists the places around the position (the `at` params or
 * the device) by distance; typing searches the cached and custom places at once (pinyin initials,
 * subsequence, kana, romaji) and the online service after a short pause. The chosen place is
 * written to `pois` first and its id is returned through the picker-result store; leaving without
 * choosing returns nothing.
 */
export function PoiPickerScreen({ at, purpose, requestId, poiId }: Props) {
  const { t } = useTranslation('poi');
  const insets = useSafeAreaInsets();
  const fromDevice = at === null;
  const { position, request } = useDevicePosition(fromDevice);
  const center: LatLng | null = at ?? (position.state === 'ok' ? position.at : null);
  const lat = center?.lat;
  const lng = center?.lng;
  const accuracyM = fromDevice && position.state === 'ok' ? position.accuracyM : null;
  const positionLoading = fromDevice && position.state === 'loading';

  const [q, setQ] = useState('');
  const query = q.trim();
  const debounced = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  const [browse, setBrowse] = useState<PoiItem[]>([]);
  // The answer of a search, with the query it belongs to: an older answer is never shown.
  const [found, setFound] = useState<{ query: string; items: PoiItem[] } | null>(null);
  const [onlineDone, setOnlineDone] = useState('');
  const [remote, setRemote] = useState<RemoteState | null>(null);
  const [current, setCurrent] = useState<Poi | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  // The place that is set now.
  useEffect(() => {
    if (!poiId) return;
    let cancelled = false;
    void Promise.resolve(poiByIdQuery(db, poiId)).then((rows) => {
      if (!cancelled) setCurrent(rows[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [poiId]);

  // Without input: places around the position, cached ones at once, then refreshed online.
  useEffect(() => {
    if (positionLoading) return;
    let cancelled = false;
    void (async () => {
      if (lat === undefined || lng === undefined) {
        const recent = await listRecent(null);
        if (!cancelled) setBrowse(recent);
        return;
      }
      const here = { lat, lng };
      const cached = await listNearbyLocal(here);
      if (cancelled) return;
      setBrowse(cached);
      const state = await refreshNearby(here);
      if (cancelled) return;
      setRemote(state);
      if (state === 'ok') {
        const fresh = await listNearbyLocal(here);
        if (!cancelled) setBrowse(fresh);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lat, lng, positionLoading]);

  // Typing: the local search answers on every keystroke.
  useEffect(() => {
    if (query === '') return;
    let cancelled = false;
    void searchLocal(query, lat === undefined || lng === undefined ? null : { lat, lng }).then(
      (items) => {
        if (!cancelled) setFound({ query, items });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [query, lat, lng]);

  // ... and the online search, after a pause. Its answer is cached, then ranked with the rest.
  useEffect(() => {
    if (debounced === '') return;
    let cancelled = false;
    const near = lat === undefined || lng === undefined ? null : { lat, lng };
    void (async () => {
      const online = await searchRemote(debounced, near);
      if (cancelled) return;
      setRemote(online.state);
      const local = await searchLocal(debounced, near);
      // A newer keystroke has its own local answer; this one would be about an older query.
      if (cancelled || debounced !== queryRef.current) return;
      setFound({ query: debounced, items: mergeSearch(local, online.places, near) });
      setOnlineDone(debounced);
    })();
    return () => {
      cancelled = true;
    };
  }, [debounced, lat, lng]);

  const results = found?.query === query ? found.items : [];
  const searching = query !== '' && onlineDone !== query;

  const auto = useMemo(() => {
    if (query !== '' || !center) return null;
    const located = browse.filter(
      (i): i is PoiItem & { distanceM: number } => i.distanceM !== null,
    );
    const verdict = classifyPoiCandidates(located, accuracyM);
    return verdict.best && verdict.confidence !== 'none'
      ? { item: verdict.best, confidence: verdict.confidence }
      : null;
  }, [query, center, browse, accuracyM]);

  const finish = async (work: () => Promise<PoiPickResult>) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      resolvePickerResult<PoiPickResult>(requestId, await work());
      leave();
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  };
  const choose = (poi: Poi) =>
    finish(async () => {
      await markUsed(poi.id);
      return { poiId: poi.id };
    });
  const clear = () => finish(() => Promise.resolve({ poiId: null }));
  const create = () =>
    finish(async () => {
      if (!center) throw new Error('no position');
      const poi = await createCustomPlace(query, center);
      return { poiId: poi.id };
    });

  const items = query === '' ? browse : results;
  const heading =
    query === ''
      ? center
        ? t('section.nearby')
        : t('section.recent')
      : items.length > 0
        ? tCount(t, 'section.found', items.length)
        : searching
          ? t('status.searching')
          : t('section.none', { q: query });
  const chips = [t('try.a'), t('try.b'), t('try.c')];

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.titleRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('back')}
            onPress={leave}
            style={styles.back}
          >
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            {t(`title.${purpose}`)}
          </Text>
          <View style={styles.back} />
        </View>
        <View style={styles.search}>
          <Ionicons name="search-outline" size={20} color={colors.inkSoft} />
          <TextInput
            accessibilityLabel={t('search.label')}
            value={q}
            onChangeText={setQ}
            placeholder={t('search.placeholder')}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={styles.input}
          />
          {q !== '' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('search.clear')}
              onPress={() => setQ('')}
              style={styles.clear}
            >
              <Ionicons name="close" size={16} color={colors.inkSoft} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        keyboardShouldPersistTaps="handled"
      >
        {failed ? <Notice tone="error">{t('create.failed')}</Notice> : null}

        {current ? (
          <View style={styles.currentCard}>
            <View style={styles.flex}>
              <Text style={text.caption}>{t('current.label')}</Text>
              <Text style={styles.currentName} numberOfLines={2}>
                {poiName(current)}
              </Text>
            </View>
            <Pressable accessibilityRole="button" onPress={clear} style={styles.clearPlace}>
              <Text style={styles.clearPlaceText}>{t('current.clear')}</Text>
            </Pressable>
          </View>
        ) : null}

        {fromDevice && position.state === 'denied' ? (
          <Notice
            tone="warn"
            action={
              position.canAsk
                ? { label: t('location.allow'), onPress: () => void request() }
                : undefined
            }
          >
            {position.canAsk ? t('location.none') : t('location.denied')}
          </Notice>
        ) : null}
        {fromDevice && position.state === 'none' ? (
          <Notice tone="warn">{t('location.none')}</Notice>
        ) : null}
        {positionLoading ? <Text style={text.caption}>{t('location.loading')}</Text> : null}

        {query === '' ? (
          <View style={styles.chips}>
            <Text style={styles.chipsLabel}>{t('try.label')}</Text>
            {chips.map((chip) => (
              <Pressable
                key={chip}
                accessibilityRole="button"
                onPress={() => setQ(chip)}
                style={styles.chip}
              >
                {/^[\x20-\x7e]+$/.test(chip) ? (
                  <MonoText style={styles.chipText}>{chip}</MonoText>
                ) : (
                  <Text style={styles.chipText}>{chip}</Text>
                )}
              </Pressable>
            ))}
          </View>
        ) : null}

        {auto && auto.item.poi.id !== current?.id ? (
          <AutoCard
            item={auto.item}
            confidence={auto.confidence}
            fromDevice={fromDevice}
            onUse={() => void choose(auto.item.poi)}
          />
        ) : null}

        <Text style={styles.heading} accessibilityRole="header">
          {heading}
        </Text>

        {items.length > 0 || query !== '' ? (
          <View style={styles.list}>
            {items.map((item, index) => (
              <PlaceRow
                key={item.poi.id}
                item={item}
                selected={item.poi.id === poiId}
                last={index === items.length - 1 && query === ''}
                onPress={() => void choose(item.poi)}
              />
            ))}
            {query !== '' ? (
              <CreateRow
                name={query}
                hasPosition={center !== null}
                fromDevice={fromDevice}
                onPress={() => void create()}
              />
            ) : null}
          </View>
        ) : null}

        {query === '' && items.length === 0 && !positionLoading ? (
          <Text style={text.caption}>{t('status.empty')}</Text>
        ) : null}
        {remote === 'failed' ? <Notice>{t('status.offline')}</Notice> : null}
        {remote === 'off' ? <Notice>{t('status.noServer')}</Notice> : null}
      </ScrollView>
    </View>
  );
}

function AutoCard({
  item,
  confidence,
  fromDevice,
  onUse,
}: {
  item: PoiItem;
  confidence: PoiConfidence;
  fromDevice: boolean;
  onUse: () => void;
}) {
  const { t } = useTranslation('poi');
  const kind = confidence === 'auto' ? 'auto' : 'suggest';
  const label = t(`${kind}.${fromDevice ? 'device' : 'at'}`);
  const sub = [poiTypeLabel(t, item.poi)].filter(Boolean).join(' · ');
  return (
    <View style={styles.autoCard} accessibilityRole="summary">
      <View style={styles.autoTile}>
        <Ionicons name="locate-outline" size={22} color="#FB923C" />
      </View>
      <View style={styles.autoText}>
        <Text style={styles.autoLabel}>{label}</Text>
        <Text style={styles.autoName} numberOfLines={2}>
          {poiName(item.poi)}
        </Text>
        <Text style={styles.autoLabel}>
          {sub ? `${sub} · ` : ''}
          <MonoText style={styles.autoDistance}>
            {item.distanceM !== null ? formatDistance(item.distanceM) : ''}
          </MonoText>
        </Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onUse} style={styles.autoUse}>
        <Text style={styles.autoUseText}>{t('auto.use')}</Text>
      </Pressable>
    </View>
  );
}

function PlaceRow({
  item,
  selected,
  last,
  onPress,
}: {
  item: PoiItem;
  selected: boolean;
  last: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('poi');
  const detail = [
    poiTypeLabel(t, item.poi),
    item.why ? t(`why.${item.why}`) : (item.poi.subtitle ?? ''),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.row, last && styles.rowLast]}
    >
      <Ionicons
        name={selected ? 'checkmark-circle' : 'location-outline'}
        size={selected ? 20 : 18}
        color={selected ? colors.accent : colors.inkSoft}
      />
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={2}>
          {poiName(item.poi)}
        </Text>
        {detail ? (
          <Text style={text.caption} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {item.distanceM !== null ? (
        <MonoText style={styles.rowDistance}>{formatDistance(item.distanceM)}</MonoText>
      ) : null}
    </Pressable>
  );
}

function CreateRow({
  name,
  hasPosition,
  fromDevice,
  onPress,
}: {
  name: string;
  hasPosition: boolean;
  fromDevice: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('poi');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !hasPosition }}
      disabled={!hasPosition}
      onPress={onPress}
      style={[styles.row, styles.rowLast, !hasPosition && styles.disabled]}
    >
      <Ionicons name="add" size={20} color={colors.ink} />
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={2}>
          {t('create.title', { name })}
        </Text>
        <Text style={text.caption}>
          {hasPosition
            ? t(fromDevice ? 'create.hintDevice' : 'create.hintAt')
            : t('create.noPosition')}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing.gutter, paddingBottom: 10, gap: 10 },
  titleRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  search: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 14,
    paddingRight: 8,
    borderRadius: radii.control,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderSoft,
  },
  input: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, padding: 0 },
  clear: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.tabBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 4, gap: spacing.md },
  currentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: 14,
    borderRadius: radii.card,
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  currentName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  clearPlace: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1.5,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearPlaceText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chipsLabel: { fontSize: 12, color: colors.muted },
  chip: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  chipText: { fontSize: 12, color: colors.ink },
  autoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: 14,
    borderRadius: radii.card,
    backgroundColor: colors.ink,
  },
  autoTile: {
    width: 40,
    height: 40,
    borderRadius: radii.tile,
    backgroundColor: TILE_DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoText: { flex: 1, gap: 2, minWidth: 0 },
  autoLabel: { fontSize: 12, color: colors.border },
  autoName: { fontSize: 16, fontWeight: '700', color: colors.onInk },
  autoDistance: { fontSize: 12, color: colors.border },
  autoUse: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radii.inset,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoUseText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  heading: { marginTop: 4, ...text.label },
  list: {
    paddingHorizontal: 14,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  rowLast: { borderBottomWidth: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 1, paddingVertical: 8 },
  rowName: { fontSize: 15, fontWeight: '500', color: colors.ink },
  rowDistance: { fontSize: 12, color: colors.inkSoft },
  disabled: { opacity: 0.5 },
});

import BottomSheet, { BottomSheetModalProvider, BottomSheetView } from '@gorhom/bottom-sheet';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  boxAround,
  photoMatchesQuery,
  summarizeInBox,
  type ViewportSummary,
} from '@hereandthen/core';
import type { HeadingFilter } from '@hereandthen/db';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { TravelModeBar } from '@/features/trips/TravelModeBar';
import { useActiveTrip } from '@/features/trips/active-trip';
import { routes } from '@/navigation/routes';
import {
  PhotoMap,
  type MapCameraTarget,
  type MapPhoto,
  type MapViewport,
} from '@/platform/photo-map';
import { formatNumber } from '@/ui/format';
import { colors, radii, text } from '@/ui/theme';

import { LayerMenu, type HeadingCounts } from './LayerMenu';
import { useLocatedPhotos, type LocatedPhoto } from './located-photos';
import { STRIP_SIZE, ViewportPanel } from './ViewportPanel';
import { syntheticPhotos } from './synthetic-photos';
import { useDebounced } from './useDebounced';

const SYNTHETIC_COUNT = 20_000;
/** Pixel heights of the bottom panel: handle and title only, and fully open. */
const PANEL_SNAPS = [96, 272] as const;
const SEARCH_DEBOUNCE_MS = 250;
const VIEWPORT_DEBOUNCE_MS = 150;

const EMPTY_SUMMARY: ViewportSummary<LocatedPhoto> = {
  count: 0,
  earliest: null,
  latest: null,
  strip: [],
};

const matchesHeading = (p: LocatedPhoto, filter: HeadingFilter) =>
  filter === 'any' || (filter === 'known' ? p.headingDeg != null : p.headingDeg == null);

/** JS-thread frames per second. It does not measure the native map renderer; see the S2 notes. */
function useJsFps(active: boolean) {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    if (!active) return;
    let frames = 0;
    let last = Date.now();
    let raf = requestAnimationFrame(function tick() {
      frames++;
      const now = Date.now();
      if (now - last >= 1000) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return fps;
}

/**
 * Map tab (03): the map is the main view. The top has only the search box and the 图层与筛选
 * menu; everything else is in the bottom panel (photos in view) and the buttons on the right.
 *
 * Long-pressing the menu button opens the S2 benchmark panel: a switch that replaces the index
 * with 20k synthetic points, and load time and JS frame rate readings.
 */
export function MapScreen() {
  const { t } = useTranslation('map');
  const insets = useSafeAreaInsets();
  const located = useLocatedPhotos();
  const travelling = useActiveTrip() !== null;

  const [headingFilter, setHeadingFilter] = useState<HeadingFilter>('any');
  const [query, setQuery] = useState('');
  const search = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const [bench, setBench] = useState(false);
  const [synthetic, setSynthetic] = useState(false);
  const [snapIndex, setSnapIndex] = useState<number>(PANEL_SNAPS.length - 1);
  const menu = useRef<BottomSheetModal>(null);

  const generated = useMemo(
    () => (synthetic ? syntheticPhotos(SYNTHETIC_COUNT) : null),
    [synthetic],
  );
  const source = generated ?? located;

  const counts = useMemo<HeadingCounts>(() => {
    let known = 0;
    for (const p of source) if (p.headingDeg != null) known++;
    return { all: source.length, known, unknown: source.length - known };
  }, [source]);

  /** What the map shows: the heading filter and the search applied to the located photos. */
  const shown = useMemo(
    () =>
      headingFilter === 'any' && !search.trim()
        ? source
        : source.filter((p) => matchesHeading(p, headingFilter) && photoMatchesQuery(p, search)),
    [source, headingFilter, search],
  );
  const mapPhotos = useMemo<MapPhoto[]>(
    () =>
      shown.map((p) => ({
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        headingDeg: p.headingDeg,
        source: p.source ?? undefined,
      })),
    [shown],
  );

  // --- camera: fit the library once it is known, and the results of a search -----------------
  // The map moves only when the target's key changes: the first time there are photos, and for
  // each new search text. Later scans that add photos do not pull the map away.
  const target = useMemo<MapCameraTarget | undefined>(() => {
    const found = search.trim() ? boxAround(shown) : null;
    if (found) return { key: `search:${search}`, bounds: found };
    const library = boxAround(located);
    return library ? { key: 'library', bounds: library } : undefined;
  }, [search, shown, located]);

  // --- bottom panel: follows the viewport -------------------------------------------------
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const settled = useDebounced(viewport, VIEWPORT_DEBOUNCE_MS);
  const summary = useMemo(
    () => (settled ? summarizeInBox(shown, settled.bounds, STRIP_SIZE) : EMPTY_SUMMARY),
    [shown, settled],
  );

  // --- S2 benchmark readings ---------------------------------------------------------------
  const fps = useJsFps(bench);
  const [startedAt] = useState(Date.now);
  const [loadMs, setLoadMs] = useState<number | null>(null);

  const topBar = insets.top + 8;
  // Room below the search box taken by the travel-mode bar (34 px + gap), when it shows.
  const belowBar = travelling ? 42 : 0;
  const panelHeight = PANEL_SNAPS[snapIndex] ?? PANEL_SNAPS[0];
  const filterActive = headingFilter !== 'any';
  const noMatch = search.trim() !== '' && shown.length === 0;

  return (
    <GestureHandlerRootView style={styles.root}>
      <BottomSheetModalProvider>
        <View style={styles.root}>
          <PhotoMap
            photos={mapPhotos}
            cameraTarget={target}
            bottomInset={panelHeight}
            onReady={() => setLoadMs(Date.now() - startedAt)}
            onViewportChange={setViewport}
            onSelectPhoto={(id) => router.push(routes.photo(id))}
          />

          <View style={[styles.topBar, { top: topBar }]}>
            <View style={[styles.search, styles.shadow]}>
              <Ionicons name="search-outline" size={20} color={colors.inkSoft} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                accessibilityLabel={t('search.placeholder')}
                placeholder={t('search.placeholder')}
                placeholderTextColor={colors.muted}
                returnKeyType="search"
                autoCorrect={false}
                style={styles.searchInput}
              />
              {query ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('search.clear')}
                  onPress={() => setQuery('')}
                  hitSlop={10}
                >
                  <Ionicons name="close-circle" size={18} color={colors.placeholder} />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('menu.button')}
              onPress={() => menu.current?.present()}
              onLongPress={() => setBench((b) => !b)}
              style={[styles.menuButton, styles.shadow]}
            >
              <Ionicons name="layers-outline" size={22} color={colors.ink} />
              {filterActive ? <View testID="filter-dot" style={styles.dot} /> : null}
            </Pressable>
          </View>

          <View pointerEvents="box-none" style={[styles.travelBar, { top: topBar + 56 }]}>
            <TravelModeBar />
          </View>

          {noMatch ? (
            <View style={[styles.hint, styles.shadow, { top: topBar + 56 + belowBar }]}>
              <Text style={text.small}>{t('search.noResults')}</Text>
            </View>
          ) : null}

          <View style={[styles.side, { top: topBar + 72 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('side.heading')}
              onPress={() => router.push(routes.heading(viewport?.bounds))}
              style={[styles.sideButton, styles.shadow]}
            >
              <Ionicons name="compass-outline" size={22} color={colors.ink} />
            </Pressable>
          </View>

          {bench ? (
            <View style={[styles.bench, { top: topBar + 72 + belowBar }]}>
              <View style={styles.benchRow}>
                <Text style={text.small}>
                  {t('bench.synthetic', { n: formatNumber(SYNTHETIC_COUNT) })}
                </Text>
                <Switch value={synthetic} onValueChange={setSynthetic} />
              </View>
              <Text style={text.caption}>
                {t(synthetic ? 'bench.points' : 'bench.pointsIndexed', {
                  n: formatNumber(source.length),
                })}
              </Text>
              <Text style={text.caption}>{t('bench.loaded', { ms: loadMs ?? '…', fps })}</Text>
            </View>
          ) : null}

          <Legend bottom={panelHeight + 28} />

          <BottomSheet
            index={PANEL_SNAPS.length - 1}
            snapPoints={PANEL_SNAPS as unknown as number[]}
            enableDynamicSizing={false}
            onChange={setSnapIndex}
            backgroundStyle={styles.sheet}
            handleIndicatorStyle={styles.handle}
          >
            <BottomSheetView>
              <ViewportPanel
                summary={summary}
                libraryEmpty={located.length === 0}
                filtered={shown.length < source.length}
                onOpenPhoto={(id) => router.push(routes.photo(id))}
                onOpenAll={() => router.push(routes.gallery())}
                onOpenHeading={() => router.push(routes.heading(viewport?.bounds))}
              />
            </BottomSheetView>
          </BottomSheet>

          <LayerMenu
            sheetRef={menu}
            heading={headingFilter}
            onHeadingChange={setHeadingFilter}
            counts={counts}
          />
        </View>
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}

/** Key to the two heading markers, above the bottom panel. */
function Legend({ bottom }: { bottom: number }) {
  const { t } = useTranslation('map');
  return (
    <View pointerEvents="none" style={[styles.legend, styles.shadow, { bottom }]}>
      <View style={styles.legendItem}>
        <Svg width={16} height={16} viewBox="0 0 24 24">
          <Path
            d="M12 12 L6.5 2.5 A11 11 0 0 1 17.5 2.5 Z"
            fill={colors.accent}
            fillOpacity={0.6}
          />
          <Circle cx={12} cy={13} r={5} fill="#FFFFFF" stroke={colors.ink} strokeWidth={1.75} />
        </Svg>
        <Text style={styles.legendText}>{t('legend.known')}</Text>
      </View>
      <View style={styles.legendItem}>
        <Svg width={16} height={16} viewBox="0 0 24 24">
          <Circle
            cx={12}
            cy={12}
            r={9.5}
            fill="none"
            stroke="#3E4641"
            strokeWidth={1.5}
            strokeDasharray="3 2.5"
          />
          <Circle cx={12} cy={12} r={5} fill="#FFFFFF" stroke={colors.ink} strokeWidth={1.75} />
        </Svg>
        <Text style={styles.legendText}>{t('legend.unknown')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  shadow: {
    shadowColor: colors.ink,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  topBar: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', gap: 8 },
  search: {
    flex: 1,
    minWidth: 0,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.card,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, padding: 0 },
  menuButton: {
    width: 48,
    height: 48,
    borderRadius: radii.control,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.link,
    borderWidth: 1.5,
    borderColor: colors.card,
  },
  // Leaves the right-hand buttons free.
  travelBar: { position: 'absolute', left: 16, right: 72 },
  hint: {
    position: 'absolute',
    left: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
  },
  side: { position: 'absolute', right: 16, gap: 8 },
  sideButton: {
    width: 44,
    height: 44,
    borderRadius: radii.tile,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bench: {
    position: 'absolute',
    left: 16,
    padding: 10,
    borderRadius: 8,
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  benchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  legend: {
    position: 'absolute',
    left: 16,
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontSize: 12, color: colors.inkSoft },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  handle: { backgroundColor: colors.border, width: 36, height: 4 },
});

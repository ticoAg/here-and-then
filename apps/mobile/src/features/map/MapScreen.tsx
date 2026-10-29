import BottomSheet, { BottomSheetModalProvider, BottomSheetView } from '@gorhom/bottom-sheet';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DEFAULT_PUBLIC_MAP_FILTERS,
  boxAround,
  boxContains,
  boxFromViewFractions,
  photoMatchesQuery,
  publicFiltersActive,
  roundBox,
  routesOf,
  stopsBox,
  summarizeInBox,
  type PublicBlogSummaryDto,
  type ViewportSummary,
} from '@hereandthen/core';
import type { HeadingFilter } from '@hereandthen/db';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import {
  ExplorePanel,
  PlaceResults,
  publicImageUrl,
  publicMapAvailable,
  useExplore,
  useExploreBlogs,
  usePlaceSearch,
  type PlaceHit,
} from '@/features/explore';
import { TravelModeBar } from '@/features/trips/TravelModeBar';
import { useActiveTrip } from '@/features/trips/active-trip';
import { routes } from '@/navigation/routes';
import {
  PhotoMap,
  type MapCameraTarget,
  type MapBounds,
  type MapEventMarker,
  type MapPhoto,
  type MapPublicPhoto,
  type MapRouteSegment,
  type MapViewport,
} from '@/platform/photo-map';
import { formatNumber } from '@/ui/format';
import { colors, radii, text } from '@/ui/theme';

import { BOX_BAR_HEIGHT, BOX_MARGIN, BoxBar, BoxFrame } from './BoxSelect';
import { LayerMenu, type HeadingCounts, type MapLayer } from './LayerMenu';
import { useLocatedPhotos, type LocatedPhoto } from './located-photos';
import { STRIP_SIZE, ViewportPanel } from './ViewportPanel';
import { syntheticPhotos } from './synthetic-photos';
import { useDebounced } from './useDebounced';

const SYNTHETIC_COUNT = 20_000;
/** Pixel heights of the bottom panel: handle and title only, and fully open. */
const PANEL_SNAPS = [96, 272] as const;
const SEARCH_DEBOUNCE_MS = 250;
const VIEWPORT_DEBOUNCE_MS = 150;

const NO_MINE_PHOTOS: readonly MapPhoto[] = [];
const NO_PUBLIC_PHOTOS: readonly MapPublicPhoto[] = [];
const NO_SEGMENTS: readonly MapRouteSegment[] = [];
const NO_MARKERS: readonly MapEventMarker[] = [];
/** Zoom of the map after picking a place from the search results. */
const PLACE_ZOOM = 13;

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
  const { t: tExplore } = useTranslation('explore');
  const insets = useSafeAreaInsets();
  const located = useLocatedPhotos();
  const travelling = useActiveTrip() !== null;

  const [layer, setLayer] = useState<MapLayer>('mine');
  const [headingFilter, setHeadingFilter] = useState<HeadingFilter>('any');
  const [publicFilters, setPublicFilters] = useState(DEFAULT_PUBLIC_MAP_FILTERS);
  const [query, setQuery] = useState('');
  /** The place name the search box shows after a place was picked: no results list for it. */
  const [pickedPlace, setPickedPlace] = useState<string | null>(null);
  const search = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const [bench, setBench] = useState(false);
  const [synthetic, setSynthetic] = useState(false);
  const [snapIndex, setSnapIndex] = useState<number>(PANEL_SNAPS.length - 1);
  // 框选: the box tool of the share entry. A dashed frame stays on the screen while the map
  // moves under it; the map has no way to draw a rectangle, so the frame is a view over it and
  // its corners are turned into a geographic box (`boxFromViewFractions`).
  const [selecting, setSelecting] = useState(false);
  const [mapSize, setMapSize] = useState<{ width: number; height: number } | null>(null);
  const menu = useRef<BottomSheetModal>(null);
  const sheet = useRef<BottomSheet>(null);

  const isPublic = layer === 'public';
  const cloud = publicMapAvailable();
  // The search box and the heading filter belong to the layer they were typed in.
  const mineSearch = isPublic ? '' : search;
  const mineHeading: HeadingFilter = isPublic ? 'any' : headingFilter;
  const changeLayer = (next: MapLayer) => {
    if (next === layer) return;
    setLayer(next);
    setSelecting(false);
    setQuery('');
    setPickedPlace(null);
  };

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
      mineHeading === 'any' && !mineSearch.trim()
        ? source
        : source.filter((p) => matchesHeading(p, mineHeading) && photoMatchesQuery(p, mineSearch)),
    [source, mineHeading, mineSearch],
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
    const found = mineSearch.trim() ? boxAround(shown) : null;
    if (found) return { key: `search:${mineSearch}`, bounds: found };
    const library = boxAround(located);
    return library ? { key: 'library', bounds: library } : undefined;
  }, [mineSearch, shown, located]);

  // --- bottom panel: follows the viewport -------------------------------------------------
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const settled = useDebounced(viewport, VIEWPORT_DEBOUNCE_MS);

  // --- public layer (11) -------------------------------------------------------------------
  const explore = useExplore({
    enabled: isPublic && cloud,
    filters: publicFilters,
    bounds: viewport?.bounds ?? null,
  });
  const publicResult = explore.state.result;
  const publicPhotos = useMemo<readonly MapPublicPhoto[] | undefined>(() => {
    if (!isPublic || !cloud) return undefined;
    if (!publicResult) return NO_PUBLIC_PHOTOS;
    return publicResult.photos.map((p) => ({
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      headingDeg: p.headingDeg,
      thumbUrl: publicImageUrl(p.id, 'thumb'),
    }));
  }, [isPublic, cloud, publicResult]);

  // The 路线 and 游记 tabs list the public blogs of the same view (docs/tech-stack.md 7.4). They
  // load when one of the tabs opens; the photos stay on the map either way.
  const blogTab = isPublic && cloud ? explore.state.tab : 'photos';
  const blogs = useExploreBlogs({
    enabled: blogTab !== 'photos',
    bounds: viewport?.bounds ?? null,
  });
  const blogResult = blogs.state.result;
  const selectedBlogId = blogs.state.selectedId;

  // 路线: every route as a line (the selected one stands out), the selected one with its
  // numbered stops and the start of the others as a dot to tap. 游记: only the selected blog's.
  const { routeSegments, routeMarkers } = useMemo(() => {
    if (blogTab === 'photos' || !blogResult) {
      return { routeSegments: NO_SEGMENTS, routeMarkers: NO_MARKERS };
    }
    const drawn =
      blogTab === 'routes'
        ? routesOf(blogResult.blogs)
        : routesOf(blogResult.blogs).filter((b) => b.id === selectedBlogId);
    const segments: MapRouteSegment[] = drawn.map((b) => ({
      id: b.id,
      points: b.stops,
      tone: b.id === selectedBlogId ? 'active' : selectedBlogId ? 'muted' : 'normal',
    }));
    const markers: MapEventMarker[] = drawn.flatMap((b) =>
      b.id === selectedBlogId
        ? b.stops.map((s) => ({
            id: `${b.id}:${s.ord}`,
            lat: s.lat,
            lng: s.lng,
            number: s.ord + 1,
          }))
        : b.stops[0]
          ? [
              {
                id: `${b.id}:${b.stops[0].ord}`,
                lat: b.stops[0].lat,
                lng: b.stops[0].lng,
                number: 1,
                tone: 'muted' as const,
              },
            ]
          : [],
    );
    return { routeSegments: segments, routeMarkers: markers };
  }, [blogTab, blogResult, selectedBlogId]);

  // Camera moves of the public layer: a picked place, or the photo of a tapped card. While the
  // public layer is on they replace the own-photo target; the own layer's target does not fire
  // again afterwards unless its key changes.
  const [focus, setFocus] = useState<MapCameraTarget | null>(null);
  const [mineKeyAtFocus, setMineKeyAtFocus] = useState<string | number | null>(null);
  const focusCount = useRef(0);
  const moveTo = (center: { lat: number; lng: number }, zoom: number, label: string) => {
    focusCount.current += 1;
    setMineKeyAtFocus(target?.key ?? 'library');
    setFocus({ key: `${label}:${focusCount.current}`, center, zoom });
  };
  const fitTo = (box: MapBounds, label: string) => {
    focusCount.current += 1;
    setMineKeyAtFocus(target?.key ?? 'library');
    setFocus({ key: `${label}:${focusCount.current}`, bounds: box });
  };
  const cameraTarget = isPublic
    ? (focus ?? undefined)
    : target?.key === mineKeyAtFocus
      ? undefined
      : target;

  const places = usePlaceSearch(query, isPublic, viewport?.center ?? null);
  const showPlaces = isPublic && query.trim() !== '' && query !== pickedPlace;
  const pickPlace = (hit: PlaceHit) => {
    Keyboard.dismiss();
    setQuery(hit.name);
    setPickedPlace(hit.name);
    moveTo({ lat: hit.lat, lng: hit.lng }, PLACE_ZOOM, `place:${hit.id}`);
  };
  // A photo card: the map centres on the photo, and the photo's page opens.
  const pressPublicPhoto = (id: string) => {
    explore.select(id);
    const photo = publicResult?.photos.find((p) => p.id === id);
    if (photo)
      moveTo({ lat: photo.lat, lng: photo.lng }, viewport?.zoom ?? PLACE_ZOOM, `photo:${id}`);
    router.push(routes.publicPhoto(id));
  };
  // A route or travel note card: its route is shown on the map (highlighted when you come back)
  // and screen 22 opens.
  const pressBlog = (blog: PublicBlogSummaryDto) => {
    blogs.select(blog.id);
    const box = stopsBox(blog.stops);
    if (box) {
      const point = box.north - box.south < 1e-4 && box.east - box.west < 1e-4;
      if (point) moveTo({ lat: box.south, lng: box.west }, PLACE_ZOOM, `blog:${blog.id}`);
      else fitTo(box, `blog:${blog.id}`);
    }
    router.push(routes.publicBlog(blog.id));
  };
  // A stop on the map: the blog of that route is selected and its card comes into view.
  const selectRouteMarker = (markerId: string) => {
    blogs.select(markerId.slice(0, markerId.lastIndexOf(':')));
    sheet.current?.snapToIndex(PANEL_SNAPS.length - 1);
  };
  const selectPublicMarker = (id: string) => {
    explore.select(id);
    // Make sure the card can be seen.
    sheet.current?.snapToIndex(PANEL_SNAPS.length - 1);
  };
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
  const insetBottom = selecting ? BOX_BAR_HEIGHT : panelHeight;
  const boxTop = topBar + 64;
  const boxBottom = BOX_BAR_HEIGHT + BOX_MARGIN.bottom;
  const drawnBox = useMemo(
    () =>
      selecting && viewport && mapSize
        ? roundBox(
            boxFromViewFractions(viewport.bounds, {
              left: BOX_MARGIN.left / mapSize.width,
              right: 1 - BOX_MARGIN.right / mapSize.width,
              top: boxTop / mapSize.height,
              bottom: 1 - boxBottom / mapSize.height,
            }),
          )
        : null,
    [selecting, viewport, mapSize, boxTop, boxBottom],
  );
  const boxCount = useMemo(
    () => (drawnBox ? shown.filter((p) => boxContains(drawnBox, p.lat, p.lng)).length : 0),
    [drawnBox, shown],
  );
  const confirmBox = () => {
    if (!drawnBox) return;
    setSelecting(false);
    router.push(routes.shareNew({ scope: 'area', bbox: drawnBox }));
  };
  const searchPlaceholder = t(isPublic ? 'search.placeholderPublic' : 'search.placeholder');
  const filterActive = isPublic ? publicFiltersActive(publicFilters) : headingFilter !== 'any';
  const noMatch = !isPublic && search.trim() !== '' && shown.length === 0;
  const moved = explore.state.moved || (blogTab !== 'photos' && blogs.state.moved);
  const showHere = isPublic && cloud && moved && !showPlaces;
  // The photos stay on the map under every tab, so a new search renews them and the blogs.
  const searchHere = () => {
    explore.searchHere();
    if (blogTab !== 'photos') blogs.searchHere();
  };

  return (
    <GestureHandlerRootView style={styles.root}>
      <BottomSheetModalProvider>
        <View style={styles.root} onLayout={(e) => setMapSize(e.nativeEvent.layout)}>
          <PhotoMap
            photos={isPublic && !publicFilters.overlayMine ? NO_MINE_PHOTOS : mapPhotos}
            publicPhotos={publicPhotos}
            selectedPublicId={explore.state.selectedId}
            onSelectPublicPhoto={selectPublicMarker}
            route={routeSegments}
            eventMarkers={routeMarkers}
            onSelectEvent={selectRouteMarker}
            cameraTarget={cameraTarget}
            bottomInset={insetBottom}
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
                accessibilityLabel={searchPlaceholder}
                placeholder={searchPlaceholder}
                placeholderTextColor={colors.muted}
                returnKeyType="search"
                autoCorrect={false}
                onSubmitEditing={() => {
                  const first = places.hits[0];
                  if (showPlaces && first) pickPlace(first);
                }}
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

          {showPlaces ? (
            <View style={[styles.places, { top: topBar + 54 }]}>
              <PlaceResults search={places} onPick={pickPlace} />
            </View>
          ) : null}

          {showHere ? (
            <View
              pointerEvents="box-none"
              style={[styles.searchHere, { top: topBar + 56 + belowBar }]}
            >
              <Pressable
                accessibilityRole="button"
                onPress={searchHere}
                style={({ pressed }) => [styles.searchHereButton, pressed && { opacity: 0.85 }]}
              >
                <Ionicons name="refresh" size={16} color={colors.onInk} />
                <Text style={styles.searchHereText}>{tExplore('searchHere')}</Text>
              </Pressable>
            </View>
          ) : null}

          {selecting ? null : (
            <View style={[styles.side, { top: topBar + 72 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('side.heading')}
                onPress={() => router.push(routes.heading(viewport?.bounds))}
                style={[styles.sideButton, styles.shadow]}
              >
                <Ionicons name="compass-outline" size={22} color={colors.ink} />
              </Pressable>
              {isPublic ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('side.box')}
                  onPress={() => setSelecting(true)}
                  style={[styles.sideButton, styles.shadow]}
                >
                  <Ionicons name="crop-outline" size={22} color={colors.ink} />
                </Pressable>
              )}
            </View>
          )}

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

          {isPublic ? (
            <PublicLegend bottom={insetBottom + 28} overlayMine={publicFilters.overlayMine} />
          ) : (
            <Legend bottom={insetBottom + 28} />
          )}

          {selecting ? (
            <>
              <BoxFrame top={boxTop} bottom={boxBottom} />
              <BoxBar
                count={boxCount}
                onCancel={() => setSelecting(false)}
                onConfirm={confirmBox}
              />
            </>
          ) : (
            <BottomSheet
              ref={sheet}
              index={PANEL_SNAPS.length - 1}
              snapPoints={PANEL_SNAPS as unknown as number[]}
              enableDynamicSizing={false}
              onChange={setSnapIndex}
              backgroundStyle={styles.sheet}
              handleIndicatorStyle={styles.handle}
            >
              <BottomSheetView>
                {isPublic ? (
                  <ExplorePanel
                    explore={explore}
                    blogs={blogs}
                    available={cloud}
                    onPressPhoto={pressPublicPhoto}
                    onPressBlog={pressBlog}
                  />
                ) : (
                  <ViewportPanel
                    summary={summary}
                    libraryEmpty={located.length === 0}
                    filtered={shown.length < source.length}
                    onOpenPhoto={(id) => router.push(routes.photo(id))}
                    onOpenAll={() => router.push(routes.gallery())}
                    onOpenHeading={() => router.push(routes.heading(viewport?.bounds))}
                    onShare={() =>
                      router.push(routes.shareNew({ scope: 'area', bbox: viewport?.bounds }))
                    }
                  />
                )}
              </BottomSheetView>
            </BottomSheet>
          )}

          <LayerMenu
            sheetRef={menu}
            layer={layer}
            onLayerChange={changeLayer}
            heading={headingFilter}
            onHeadingChange={setHeadingFilter}
            counts={counts}
            publicFilters={publicFilters}
            onPublicFiltersChange={setPublicFilters}
          />
        </View>
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}

/** Key to the markers of the public layer (prototype 11), above the bottom panel. */
function PublicLegend({ bottom, overlayMine }: { bottom: number; overlayMine: boolean }) {
  const { t } = useTranslation('explore');
  return (
    <View pointerEvents="none" style={[styles.legend, styles.shadow, { bottom }]}>
      {overlayMine ? (
        <View style={styles.legendItem}>
          <View style={styles.swatchMine} />
          <Text style={styles.legendText}>{t('legend.mine')}</Text>
        </View>
      ) : null}
      <View style={styles.legendItem}>
        <View style={styles.swatchPublic} />
        <Text style={styles.legendText}>{t('legend.public')}</Text>
      </View>
      <View style={styles.legendItem}>
        <Svg width={16} height={16} viewBox="0 0 24 24">
          <Path
            d="M12 12 L6.5 2.5 A11 11 0 0 1 17.5 2.5 Z"
            fill={colors.accent}
            fillOpacity={0.6}
          />
          <Circle cx={12} cy={13} r={5} fill={colors.ink} />
        </Svg>
        <Text style={styles.legendText}>{t('legend.heading')}</Text>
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
          <Circle cx={12} cy={12} r={5} fill={colors.ink} />
        </Svg>
        <Text style={styles.legendText}>{t('legend.unknown')}</Text>
      </View>
    </View>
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
  swatchMine: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.card,
    backgroundColor: '#B9CFD9',
    elevation: 1,
  },
  swatchPublic: {
    width: 12,
    height: 12,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: colors.card,
    backgroundColor: '#D9C49B',
    elevation: 1,
  },
  places: { position: 'absolute', left: 16, right: 72 },
  searchHere: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  searchHereButton: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    shadowColor: colors.ink,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  searchHereText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontSize: 12, color: colors.inkSoft },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  handle: { backgroundColor: colors.border, width: 36, height: 4 },
});

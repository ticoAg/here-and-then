import { circleRing } from '@hereandthen/core';
import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map as MapView,
  Marker,
  type CameraRef,
  type GeoJSONSourceRef,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { Image as RemoteImage } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { thumbnailUri } from '../thumbnails';
import type {
  MapBounds,
  MapCircle,
  MapEventMarker,
  MapPhoto,
  MapPublicPhoto,
  MapRouteSegment,
  PhotoMapProps,
} from './types';

// Public OpenFreeMap instance (OpenStreetMap data): free, no key, no availability promise.
// Fallback is a PMTiles style on R2; only this URL changes (docs/tech-stack.md, section 3.4).
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_CAMERA = { center: { lat: 35.68, lng: 139.76 }, zoom: 4 };

/** Photos in view that get a real thumbnail. Everything else is a dot. */
const MAX_THUMBNAILS = 80;
const THUMB_SIZE = 30;
/** Public photos in view that get a real thumbnail; the others stay grey squares. */
const MAX_PUBLIC_THUMBNAILS = 60;
/** Logical size of the public marker: 1 px dark outline, 2 px white border, 28 px picture. */
const PUBLIC_SIZE = 30;
const PUBLIC_SELECTED_SIZE = 38;
const THUMB_REQUEST_PX = 96;
const SETTLE_MS = 150;
const MIN_SPAN_DEG = 0.004;

// All images are @2x files, so MapLibre draws them at half their pixel size.
const ICONS = {
  fan: require('../../../assets/map/fan.png'),
  'unknown-ring': require('../../../assets/map/unknown-ring.png'),
  'cluster-1': require('../../../assets/map/cluster-1.png'),
  'cluster-2': require('../../../assets/map/cluster-2.png'),
  'cluster-3': require('../../../assets/map/cluster-3.png'),
  'cluster-4': require('../../../assets/map/cluster-4.png'),
  'public-square': require('../../../assets/map/public-square.png'),
  'public-cluster-1': require('../../../assets/map/public-cluster-1.png'),
  'public-cluster-2': require('../../../assets/map/public-cluster-2.png'),
  'public-cluster-3': require('../../../assets/map/public-cluster-3.png'),
  'public-cluster-4': require('../../../assets/map/public-cluster-4.png'),
};

const UNCLUSTERED: ['!', ['has', 'point_count']] = ['!', ['has', 'point_count']];

function toFeatureCollection(
  photos: readonly (MapPhoto | MapPublicPhoto)[],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: photos.map((p) => ({
      type: 'Feature',
      id: undefined,
      properties: {
        id: p.id,
        hasHeading: p.headingDeg != null ? 1 : 0,
        heading: p.headingDeg ?? 0,
      },
      geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
    })),
  };
}

function routeToFeatureCollection(
  route: readonly MapRouteSegment[],
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: 'FeatureCollection',
    features: route
      .filter((s) => s.points.length >= 2)
      .map((s) => ({
        type: 'Feature',
        id: undefined,
        properties: { id: s.id, tone: s.tone },
        geometry: { type: 'LineString', coordinates: s.points.map((p) => [p.lng, p.lat]) },
      })),
  };
}

function circleToFeatureCollection(circle: MapCircle): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: undefined,
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [circleRing(circle.center, circle.radiusM).map((p) => [p.lng, p.lat])],
        },
      },
    ],
  };
}

const EVENT_DOT = 24;
const EVENT_TONES = { normal: '#131714', current: '#EA580C', muted: '#9AA19B' } as const;

const toBounds = ([west, south, east, north]: [number, number, number, number]): MapBounds => ({
  south,
  west,
  north,
  east,
});

/**
 * The only map component features use. Marker rules (prototype 03):
 * - a circular thumbnail for each photo in view, up to `MAX_THUMBNAILS`; further photos and
 *   photos without a readable original are plain circles;
 * - an orange sector under photos with a known heading, pointing the shooting direction and
 *   rotating with the map; a dashed ring for photos with an unknown heading;
 * - dense areas are clustered natively into numbered capsules.
 *
 * Public photos (`publicPhotos`, prototype 11) follow the same rules with square thumbnails that
 * load from a URL, drawn under the user's own photos.
 *
 * Thumbnails are React views (`Marker`) because MapLibre cannot clip an image to a circle. Only
 * the few photos in view get one, found by querying the rendered dots after the view settles;
 * the 20k-point benchmark data stays on native layers. MapLibre is an implementation detail:
 * swapping the map provider means adding another implementation of this component
 * (docs/tech-stack.md, sections 3.4 and 5).
 */
export function PhotoMap({
  photos,
  onSelectPhoto,
  publicPhotos,
  selectedPublicId = null,
  onSelectPublicPhoto,
  initialViewport = DEFAULT_CAMERA,
  cameraTarget,
  onViewportChange,
  onReady,
  bottomInset = 0,
  route,
  eventMarkers,
  onSelectEvent,
  circle,
}: PhotoMapProps) {
  const data = useMemo(() => toFeatureCollection(photos), [photos]);
  const routeData = useMemo(() => (route ? routeToFeatureCollection(route) : null), [route]);
  const circleData = useMemo(() => (circle ? circleToFeatureCollection(circle) : null), [circle]);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const publicData = useMemo(
    () => (publicPhotos ? toFeatureCollection(publicPhotos) : null),
    [publicPhotos],
  );
  const publicById = useMemo(
    () => new Map((publicPhotos ?? []).map((p) => [p.id, p])),
    [publicPhotos],
  );
  const selectedPublic = selectedPublicId ? publicById.get(selectedPublicId) : undefined;
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const source = useRef<GeoJSONSourceRef>(null);
  const publicSource = useRef<GeoJSONSourceRef>(null);
  const [visible, setVisible] = useState<readonly MapPhoto[]>([]);
  const [visiblePublicIds, setVisiblePublicIds] = useState<readonly string[]>([]);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (settleTimer.current) clearTimeout(settleTimer.current);
    };
  }, []);

  /** Finds the unclustered photos currently drawn and keeps the first `MAX_THUMBNAILS`. */
  const refreshVisible = useCallback(async () => {
    try {
      const features = await map.current?.queryRenderedFeatures({ layers: ['photo-dots'] });
      if (!features || !mounted.current) return;
      const seen = new Set<string>();
      const next: MapPhoto[] = [];
      for (const f of features) {
        const id = f.properties?.id;
        const photo = typeof id === 'string' ? byId.get(id) : undefined;
        if (!photo?.source || seen.has(photo.id)) continue;
        seen.add(photo.id);
        next.push(photo);
        if (next.length >= MAX_THUMBNAILS) break;
      }
      setVisible((prev) =>
        prev.length === next.length && prev.every((p, i) => p.id === next[i]!.id) ? prev : next,
      );
    } catch {
      // The map may be gone or not ready; the dots stay.
    }
  }, [byId]);

  /** The same for the public squares: the first `MAX_PUBLIC_THUMBNAILS` drawn unclustered. */
  const refreshVisiblePublic = useCallback(async () => {
    if (!publicData) {
      setVisiblePublicIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    try {
      const features = await map.current?.queryRenderedFeatures({ layers: ['public-squares'] });
      if (!features || !mounted.current) return;
      const seen = new Set<string>();
      const next: string[] = [];
      for (const f of features) {
        const id = f.properties?.id;
        if (typeof id !== 'string' || seen.has(id) || !publicById.has(id)) continue;
        seen.add(id);
        next.push(id);
        if (next.length >= MAX_PUBLIC_THUMBNAILS) break;
      }
      setVisiblePublicIds((prev) =>
        prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next,
      );
    } catch {
      // The map may be gone or not ready; the squares stay.
    }
  }, [publicData, publicById]);

  const scheduleRefresh = useCallback(
    (delay = SETTLE_MS) => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => {
        void refreshVisible();
        void refreshVisiblePublic();
      }, delay);
    },
    [refreshVisible, refreshVisiblePublic],
  );

  // New or changed photos: the source needs a moment to re-tile before they can be queried.
  useEffect(() => {
    scheduleRefresh(500);
  }, [data, publicData, scheduleRefresh]);

  const [loaded, setLoaded] = useState(false);
  const lastTarget = useRef<string | number | null>(null);
  useEffect(() => {
    // The camera component throws when it is used before the map exists.
    if (!loaded || !cameraTarget || lastTarget.current === cameraTarget.key) return;
    lastTarget.current = cameraTarget.key;
    const { bounds, center, zoom } = cameraTarget;
    if (bounds) {
      // A box around one place has no size to fit; give it about a street's width.
      const grow = (lo: number, hi: number) =>
        hi - lo < MIN_SPAN_DEG ? [lo - MIN_SPAN_DEG / 2, hi + MIN_SPAN_DEG / 2] : [lo, hi];
      const [west, east] = grow(bounds.west, bounds.east);
      const [south, north] = grow(bounds.south, bounds.north);
      camera.current?.fitBounds([west!, south!, east!, north!], {
        padding: cameraTarget.padding ?? { top: 120, right: 48, bottom: 300, left: 48 },
        duration: 600,
      });
    } else if (center) {
      camera.current?.flyTo({ center: [center.lng, center.lat], zoom, duration: 600 });
    }
  }, [cameraTarget, loaded]);

  const emitViewport = useCallback(
    (v: { center: [number, number]; zoom: number; bounds: [number, number, number, number] }) => {
      onViewportChange?.({
        center: { lat: v.center[1], lng: v.center[0] },
        zoom: v.zoom,
        bounds: toBounds(v.bounds),
      });
    },
    [onViewportChange],
  );

  return (
    <View style={styles.container}>
      <MapView
        ref={map}
        style={styles.map}
        mapStyle={MAP_STYLE_URL}
        attribution={false}
        onDidFinishLoadingMap={() => {
          setLoaded(true);
          onReady?.();
          map.current
            ?.getViewState()
            .then((v) => mounted.current && emitViewport(v))
            .catch(() => {});
        }}
        onRegionDidChange={(e) => {
          emitViewport(e.nativeEvent);
          scheduleRefresh();
        }}
      >
        <Camera
          ref={camera}
          initialViewState={{
            center: [initialViewport.center.lng, initialViewport.center.lat],
            zoom: initialViewport.zoom,
          }}
        />
        <Images images={ICONS} />
        {circleData ? (
          // Under the route and the photos.
          <GeoJSONSource id="circle" data={circleData}>
            <Layer
              id="circle-fill"
              type="fill"
              paint={{ 'fill-color': '#EA580C', 'fill-opacity': 0.18 }}
            />
            <Layer
              id="circle-line"
              type="line"
              paint={{ 'line-color': '#EA580C', 'line-width': 2 }}
            />
          </GeoJSONSource>
        ) : null}
        {routeData && routeData.features.length > 0 ? (
          // Under the photos. `tone` picks color and width: the day in focus stands out.
          <GeoJSONSource id="route" data={routeData}>
            <Layer
              id="route-line"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': [
                  'match',
                  ['get', 'tone'],
                  'active',
                  '#EA580C',
                  'muted',
                  '#9AA19B',
                  '#3E4641',
                ],
                'line-width': ['match', ['get', 'tone'], 'active', 4, 'muted', 2.5, 3],
              }}
            />
          </GeoJSONSource>
        ) : null}
        {publicData ? (
          // The public layer: square thumbnails, under the user's own photos.
          <GeoJSONSource
            id="public-photos"
            ref={publicSource}
            data={publicData}
            cluster
            clusterRadius={50}
            clusterMaxZoom={14}
            onPress={async (e) => {
              const feature = e.nativeEvent.features[0];
              if (!feature) return;
              const props = feature.properties ?? {};
              if (props.cluster_id != null) {
                const zoom = await publicSource.current?.getClusterExpansionZoom(
                  props.cluster_id as number,
                );
                const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
                if (zoom != null && lng != null && lat != null) {
                  camera.current?.flyTo({ center: [lng, lat], zoom, duration: 400 });
                }
              } else if (typeof props.id === 'string') {
                onSelectPublicPhoto?.(props.id);
              }
            }}
          >
            <Layer
              id="public-heading"
              type="symbol"
              filter={['all', UNCLUSTERED, ['==', ['get', 'hasHeading'], 1]]}
              layout={{
                'icon-image': 'fan',
                'icon-rotate': ['get', 'heading'],
                'icon-rotation-alignment': 'map',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
            />
            <Layer
              id="public-heading-unknown"
              type="symbol"
              filter={['all', UNCLUSTERED, ['==', ['get', 'hasHeading'], 0]]}
              layout={{
                'icon-image': 'unknown-ring',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
            />
            <Layer
              id="public-squares"
              type="symbol"
              filter={UNCLUSTERED}
              layout={{
                'icon-image': 'public-square',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
            />
            <Layer
              id="public-clusters"
              type="symbol"
              filter={['has', 'point_count']}
              layout={{
                // Same capsules as the user's photos, with a square swatch.
                'icon-image': [
                  'match',
                  ['length', ['to-string', ['get', 'point_count_abbreviated']]],
                  1,
                  'public-cluster-1',
                  2,
                  'public-cluster-2',
                  3,
                  'public-cluster-3',
                  'public-cluster-4',
                ],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'text-field': ['get', 'point_count_abbreviated'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 13,
                'text-offset': [0.85, 0],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': '#FFFFFF' }}
            />
          </GeoJSONSource>
        ) : null}
        <GeoJSONSource
          id="photos"
          ref={source}
          data={data}
          cluster
          clusterRadius={50}
          clusterMaxZoom={14}
          onPress={async (e) => {
            const feature = e.nativeEvent.features[0];
            if (!feature) return;
            const props = feature.properties ?? {};
            if (props.cluster_id != null) {
              const zoom = await source.current?.getClusterExpansionZoom(
                props.cluster_id as number,
              );
              const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates;
              if (zoom != null && lng != null && lat != null) {
                camera.current?.flyTo({ center: [lng, lat], zoom, duration: 400 });
              }
            } else if (typeof props.id === 'string') {
              onSelectPhoto?.(props.id);
            }
          }}
        >
          <Layer
            id="photo-heading"
            type="symbol"
            filter={['all', UNCLUSTERED, ['==', ['get', 'hasHeading'], 1]]}
            layout={{
              'icon-image': 'fan',
              'icon-rotate': ['get', 'heading'],
              'icon-rotation-alignment': 'map',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            }}
          />
          <Layer
            id="photo-heading-unknown"
            type="symbol"
            filter={['all', UNCLUSTERED, ['==', ['get', 'hasHeading'], 0]]}
            layout={{
              'icon-image': 'unknown-ring',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            }}
          />
          <Layer
            id="photo-dots"
            type="circle"
            filter={UNCLUSTERED}
            paint={{
              'circle-radius': THUMB_SIZE / 2,
              'circle-color': '#D8D3C8',
              'circle-stroke-width': 2.5,
              'circle-stroke-color': '#FFFFFF',
            }}
          />
          <Layer
            id="photo-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              // The capsule image is as wide as the count has characters.
              'icon-image': [
                'match',
                ['length', ['to-string', ['get', 'point_count_abbreviated']]],
                1,
                'cluster-1',
                2,
                'cluster-2',
                3,
                'cluster-3',
                'cluster-4',
              ],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['get', 'point_count_abbreviated'],
              'text-font': ['Noto Sans Regular'],
              'text-size': 13,
              // The photo circle takes the left of the capsule, so the number sits right of center.
              'text-offset': [0.85, 0],
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{ 'text-color': '#FFFFFF' }}
          />
        </GeoJSONSource>
        {visible.map((photo) => (
          <Marker
            key={photo.id}
            id={`thumb-${photo.id}`}
            lngLat={[photo.lng, photo.lat]}
            onPress={() => onSelectPhoto?.(photo.id)}
          >
            <MarkerThumb photo={photo} />
          </Marker>
        ))}
        {visiblePublicIds.map((id) => {
          const photo = publicById.get(id);
          // The highlighted one is drawn separately, above the rest.
          return photo && id !== selectedPublicId ? (
            <Marker
              key={`public-${id}`}
              id={`public-thumb-${id}`}
              lngLat={[photo.lng, photo.lat]}
              onPress={() => onSelectPublicPhoto?.(id)}
            >
              <PublicThumb uri={photo.thumbUrl} />
            </Marker>
          ) : null;
        })}
        {selectedPublic ? (
          <Marker
            key="public-selected"
            id="public-thumb-selected"
            lngLat={[selectedPublic.lng, selectedPublic.lat]}
            onPress={() => onSelectPublicPhoto?.(selectedPublic.id)}
          >
            <PublicThumb uri={selectedPublic.thumbUrl} selected />
          </Marker>
        ) : null}
        {eventMarkers?.map((m) => (
          <Marker
            key={m.id}
            id={`event-${m.id}`}
            lngLat={[m.lng, m.lat]}
            onPress={() => onSelectEvent?.(m.id)}
          >
            <EventDot marker={m} />
          </Marker>
        ))}
      </MapView>
      {/* Always visible: the ODbL requires OpenStreetMap attribution on the map itself. */}
      <View pointerEvents="none" style={[styles.attribution, { bottom: 4 + bottomInset }]}>
        <Text style={styles.attributionText}>
          © OpenStreetMap contributors · OpenFreeMap © OpenMapTiles · MapLibre
        </Text>
      </View>
    </View>
  );
}

function EventDot({ marker }: { marker: MapEventMarker }) {
  const color = EVENT_TONES[marker.tone ?? 'normal'];
  return (
    <View
      style={[
        styles.eventDot,
        { backgroundColor: color },
        marker.selected && { borderColor: '#EA580C', borderWidth: 3 },
      ]}
    >
      <Text style={styles.eventDotText}>{marker.number}</Text>
    </View>
  );
}

/** A public photo: a square with a thin dark outline, a white border and the remote thumbnail. */
function PublicThumb({ uri, selected = false }: { uri: string; selected?: boolean }) {
  return (
    <View style={[styles.publicOuter, selected && styles.publicOuterSelected]}>
      <View style={[styles.publicInner, selected && styles.publicInnerSelected]}>
        <RemoteImage
          source={{ uri }}
          recyclingKey={uri}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
      </View>
    </View>
  );
}

function MarkerThumb({ photo }: { photo: MapPhoto }) {
  const [uri, setUri] = useState<string | null>(null);
  const source = photo.source;
  useEffect(() => {
    let live = true;
    if (source) {
      void thumbnailUri(source, THUMB_REQUEST_PX).then((u) => live && setUri(u));
    }
    return () => {
      live = false;
    };
  }, [source]);
  return (
    <View style={styles.thumb}>
      {uri ? <Image source={{ uri }} style={styles.thumbImage} fadeDuration={0} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    backgroundColor: '#D8D3C8',
    overflow: 'hidden',
    elevation: 3,
  },
  thumbImage: { width: '100%', height: '100%' },
  publicOuter: {
    width: PUBLIC_SIZE,
    height: PUBLIC_SIZE,
    borderRadius: 8,
    padding: 1,
    backgroundColor: '#131714',
    elevation: 3,
  },
  publicInner: {
    flex: 1,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: '#D8D3C8',
    overflow: 'hidden',
  },
  publicOuterSelected: {
    width: PUBLIC_SELECTED_SIZE,
    height: PUBLIC_SELECTED_SIZE,
    borderRadius: 11,
    padding: 2,
    backgroundColor: '#EA580C',
  },
  publicInnerSelected: { borderRadius: 9 },
  eventDot: {
    width: EVENT_DOT,
    height: EVENT_DOT,
    borderRadius: EVENT_DOT / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  eventDotText: { fontFamily: 'IBMPlexMono-Medium', fontSize: 11, color: '#FFFFFF' },
  attribution: {
    position: 'absolute',
    left: 8,
    backgroundColor: 'rgba(255,255,255,0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  attributionText: { fontSize: 10, color: '#333' },
});

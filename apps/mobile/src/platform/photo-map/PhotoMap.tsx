import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  type CameraRef,
  type GeoJSONSourceRef,
} from '@maplibre/maplibre-react-native';
import { useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { MapPhoto, PhotoMapProps } from './types';

// Public OpenFreeMap instance (OpenStreetMap data): free, no key, no availability promise.
// Fallback is a PMTiles style on R2; only this URL changes (docs/tech-stack.md, section 3.4).
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_VIEWPORT = { center: { lat: 35.68, lng: 139.76 }, zoom: 4 };

const ICONS = {
  'heading-fan': require('../../../assets/map/heading.png'),
  'heading-unknown': require('../../../assets/map/unknown-heading.png'),
};

function toFeatureCollection(
  photos: readonly MapPhoto[],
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

/**
 * The only map component features use. Photos with a heading are drawn as a fan that rotates
 * with the map; photos without one as a dashed circle. Dense areas are clustered natively.
 * MapLibre is an implementation detail: swapping the map provider means adding another
 * implementation of this component (docs/tech-stack.md, sections 3.4 and 5).
 */
export function PhotoMap({
  photos,
  onSelectPhoto,
  initialViewport = DEFAULT_VIEWPORT,
  onViewportChange,
  onReady,
}: PhotoMapProps) {
  const data = useMemo(() => toFeatureCollection(photos), [photos]);
  const camera = useRef<CameraRef>(null);
  const source = useRef<GeoJSONSourceRef>(null);

  return (
    <View style={styles.container}>
      <Map
        style={styles.map}
        mapStyle={MAP_STYLE_URL}
        attribution
        onDidFinishLoadingMap={() => onReady?.()}
        onRegionDidChange={(e) => {
          const { center, zoom } = e.nativeEvent;
          onViewportChange?.({ center: { lat: center[1], lng: center[0] }, zoom });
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
            id="photo-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': [
                'step',
                ['get', 'point_count'],
                '#51a2ff',
                100,
                '#1d6fe0',
                1000,
                '#0b3d91',
              ],
              'circle-radius': ['step', ['get', 'point_count'], 16, 100, 22, 1000, 30],
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
            }}
          />
          <Layer
            id="photo-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-font': ['Noto Sans Regular'],
              'text-size': 12,
              'text-allow-overlap': true,
            }}
            paint={{ 'text-color': '#ffffff' }}
          />
          <Layer
            id="photo-heading"
            type="symbol"
            filter={['all', ['!', ['has', 'point_count']], ['==', ['get', 'hasHeading'], 1]]}
            layout={{
              'icon-image': 'heading-fan',
              'icon-rotate': ['get', 'heading'],
              'icon-rotation-alignment': 'map',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'icon-size': 0.6,
            }}
          />
          <Layer
            id="photo-heading-unknown"
            type="symbol"
            filter={['all', ['!', ['has', 'point_count']], ['==', ['get', 'hasHeading'], 0]]}
            layout={{
              'icon-image': 'heading-unknown',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'icon-size': 0.4,
            }}
          />
        </GeoJSONSource>
      </Map>
      {/* Always visible: the ODbL requires OpenStreetMap attribution on the map itself. */}
      <View pointerEvents="none" style={styles.attribution}>
        <Text style={styles.attributionText}>
          © OpenStreetMap contributors · OpenFreeMap · MapLibre
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  attribution: {
    position: 'absolute',
    left: 8,
    bottom: 4,
    backgroundColor: 'rgba(255,255,255,0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  attributionText: { fontSize: 10, color: '#333' },
});

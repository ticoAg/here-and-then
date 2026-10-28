import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { PhotoMap } from '@/platform/photo-map';

import { syntheticPhotos } from './synthetic-photos';
import { useIndexedPhotos } from './useIndexedPhotos';

const SYNTHETIC_COUNT = 20_000;

/** JS-thread frames per second. It does not measure the native map renderer; see the S2 notes. */
function useJsFps() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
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
  }, []);
  return fps;
}

/** Map tab. The switch swaps the indexed photos for 20k synthetic points (S2 benchmark). */
export function MapScreen() {
  const indexed = useIndexedPhotos();
  const [synthetic, setSynthetic] = useState(false);
  const generated = useMemo(
    () => (synthetic ? syntheticPhotos(SYNTHETIC_COUNT) : null),
    [synthetic],
  );
  const photos = generated ?? indexed;
  const fps = useJsFps();
  const [startedAt] = useState(Date.now);
  const [loadMs, setLoadMs] = useState<number | null>(null);

  return (
    <View style={styles.container}>
      <PhotoMap
        photos={photos}
        onReady={() => setLoadMs(Date.now() - startedAt)}
        onSelectPhoto={() => {}}
      />
      <View style={styles.panel}>
        <View style={styles.row}>
          <Text>{`Synthetic ${SYNTHETIC_COUNT.toLocaleString()}`}</Text>
          <Switch value={synthetic} onValueChange={setSynthetic} />
        </View>
        <Text style={styles.stat}>
          {`${photos.length.toLocaleString()} points${synthetic ? '' : ' (indexed, with GPS)'}`}
        </Text>
        <Text
          style={styles.stat}
        >{`Style loaded: ${loadMs == null ? '...' : `${loadMs} ms`} · JS ${fps} fps`}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  panel: {
    position: 'absolute',
    top: 48,
    left: 12,
    backgroundColor: 'rgba(255,255,255,0.9)',
    padding: 10,
    borderRadius: 8,
    gap: 4,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  stat: { fontSize: 12, color: '#333' },
});

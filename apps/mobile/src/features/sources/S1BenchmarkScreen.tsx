import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { db } from '@/db';
import { mediaIndex, type PermissionStatus } from '@/platform/media-index';
import { newId } from '@/platform/ids';

import { startLagMonitor } from './lag-monitor';
import { getLibraryStats, type LibraryStats } from './library-stats';
import { listRecentSourceIds, resetIndex, runScan, type ScanReport } from './scan';

type Result = {
  report: ScanReport;
  stats: LibraryStats;
  lag: { maxLagMs: number; stalls: number };
};

const fmt = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

/** S1 benchmark (docs/tech-stack.md, section 9): full and incremental scan of the real gallery. */
export function S1BenchmarkScreen() {
  const supported = mediaIndex.isSupported();
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [stats, setStats] = useState<LibraryStats>(() => getLibraryStats(db));
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [thumbs, setThumbs] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (supported) mediaIndex.getPermission().then(setPermission, (e) => setError(String(e)));
  }, [supported]);

  const guarded = useCallback(async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, []);

  const scan = (kind: 'full' | 'incremental') =>
    guarded(`${kind} scan`, async () => {
      const monitor = startLagMonitor();
      let report: ScanReport;
      try {
        report = await runScan({ kind, mediaIndex, db, newId });
      } catch (e) {
        monitor.stop();
        throw e;
      }
      const lag = monitor.stop();
      const next = getLibraryStats(db);
      setStats(next);
      setResult({ report, stats: next, lag });
    });

  const thumbnailProbe = () =>
    guarded('thumbnail probe', async () => {
      const ids = listRecentSourceIds(db, 200);
      const t0 = Date.now();
      for (const ref of ids) await mediaIndex.getThumbnailUri(ref, 256);
      const cold = Date.now() - t0;
      const t1 = Date.now();
      for (const ref of ids) await mediaIndex.getThumbnailUri(ref, 256);
      const warm = Date.now() - t1;
      setThumbs(
        `${ids.length} thumbnails (256 px): first pass ${fmt(cold)}, cached pass ${fmt(warm)}`,
      );
    });

  const reset = () =>
    Alert.alert(
      'Reset index',
      'Delete all indexed photo records and the scan cursor? Photos are not touched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            resetIndex(db);
            setStats(getLibraryStats(db));
            setResult(null);
            setThumbs(null);
          },
        },
      ],
    );

  if (!supported) {
    return (
      <View style={styles.center}>
        <Text>The media-index native module is not available in this build.</Text>
      </View>
    );
  }

  const disabled = busy !== null;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.h}>Permission</Text>
      <Text>
        {permission
          ? `${permission.state} (media location: ${permission.canReadLocation ? 'yes' : 'no'})`
          : '...'}
      </Text>
      <Button
        label="Request permission"
        disabled={disabled}
        onPress={() =>
          guarded('permission', async () => setPermission(await mediaIndex.requestPermission()))
        }
      />

      <Text style={styles.h}>Scan</Text>
      <Button label="Full scan" disabled={disabled} onPress={() => scan('full')} />
      <Button label="Incremental scan" disabled={disabled} onPress={() => scan('incremental')} />
      <Button label="Thumbnail probe (200)" disabled={disabled} onPress={thumbnailProbe} />
      <Button label="Reset index" disabled={disabled} onPress={reset} />
      {busy ? <Text style={styles.busy}>Running: {busy}...</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Text style={styles.h}>Index</Text>
      <Row k="Total" v={stats.total} />
      <Row k="With GPS" v={stats.withGps} />
      <Row k="With heading" v={stats.withHeading} />
      <Row k="Without GPS" v={stats.withoutGps} />

      {result ? (
        <>
          <Text style={styles.h}>Last scan ({result.report.kind})</Text>
          <Row k="Photos delivered" v={result.report.photos} />
          <Row k="Batches" v={result.report.batches} />
          <Row k="Total time" v={fmt(result.report.totalMs)} />
          <Row k="Native scan time" v={fmt(result.report.nativeMs)} />
          <Row k="SQLite write time" v={fmt(result.report.dbMs)} />
          <Row k="Max JS stall" v={`${result.lag.maxLagMs} ms`} />
          <Row k="JS stalls > 100 ms" v={result.lag.stalls} />
        </>
      ) : null}
      {thumbs ? <Text style={styles.busy}>{thumbs}</Text> : null}
      <Text style={styles.note}>
        Native and SQLite times overlap: batches are written while the native scan continues. S1
        targets: full scan of 20k photos at most 90 s, no-change incremental at most 2 s, no UI
        stalls.
      </Text>
    </ScrollView>
  );
}

function Button({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function Row({ k, v }: { k: string; v: string | number }) {
  return (
    <View style={styles.row}>
      <Text>{k}</Text>
      <Text style={styles.value}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  h: { fontSize: 16, fontWeight: '600', marginTop: 16 },
  button: { backgroundColor: '#1d6fe0', padding: 12, borderRadius: 8, alignItems: 'center' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: 'white', fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  value: { fontVariant: ['tabular-nums'], fontWeight: '600' },
  busy: { marginTop: 8 },
  error: { color: '#b00020', marginTop: 8 },
  note: { marginTop: 16, color: '#666', fontSize: 12 },
});

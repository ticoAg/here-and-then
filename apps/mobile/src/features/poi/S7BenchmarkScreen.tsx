import { buildSearchColumns, normalizeSearchText, type Language } from '@hereandthen/core';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import {
  locationDiagnostics,
  locationProvider,
  type LocationPermission,
  type LocationProbe,
  type LocationProbeProvider,
} from '@/platform/location';
import { appConfig } from '@/platform/app-config';
import { poiProvider, type PoiResult } from '@/platform/poi-provider';

// S7 spike tool (issue #8, docs/tech-stack.md section 9): is the POI service (App -> Worker ->
// Photon) good enough in five places, and do location and the local features work on a phone
// without Google services? Nothing here decides pass or fail: it runs the real adapter, shows the
// top 10 results with timings and marks whether the expected place is among them, so a person
// can judge. Pass criteria: the expected place is in the top 10 of the nearby list for each place;
// Chinese, Japanese and English name searches each find the target; on a Chinese-ROM phone every
// local-mode feature works, including a position fix without Google Play services.

type Query = { lang: Language; text: string };

type Place = {
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  /** Names (any language) that count as the target place. Compared case-insensitively. */
  expected: string[];
  queries: Query[];
};

const PLACES: Place[] = [
  {
    name: 'Los Angeles',
    lat: 34.1184,
    lng: -118.3004,
    radiusM: 1000,
    expected: ['griffith observatory', '格里菲斯天文台', 'グリフィス天文台'],
    queries: [
      { lang: 'zh-Hans', text: '格里菲斯天文台' },
      { lang: 'ja', text: 'グリフィス天文台' },
      { lang: 'en', text: 'Griffith Observatory' },
    ],
  },
  {
    name: 'Tokyo',
    lat: 35.6586,
    lng: 139.7454,
    radiusM: 1000,
    expected: ['東京タワー', 'tokyo tower', '东京塔'],
    queries: [
      { lang: 'zh-Hans', text: '东京塔' },
      { lang: 'ja', text: '東京タワー' },
      { lang: 'en', text: 'Tokyo Tower' },
    ],
  },
  {
    name: 'Paris',
    lat: 48.8584,
    lng: 2.2945,
    radiusM: 1000,
    expected: ['tour eiffel', 'eiffel tower', '埃菲尔铁塔', 'エッフェル塔'],
    queries: [
      { lang: 'zh-Hans', text: '埃菲尔铁塔' },
      { lang: 'ja', text: 'エッフェル塔' },
      { lang: 'en', text: 'Eiffel Tower' },
    ],
  },
  {
    name: 'Sydney',
    lat: -33.8568,
    lng: 151.2153,
    radiusM: 1000,
    expected: ['sydney opera house', '悉尼歌剧院', 'シドニー・オペラハウス', 'オペラハウス'],
    queries: [
      { lang: 'zh-Hans', text: '悉尼歌剧院' },
      { lang: 'ja', text: 'シドニー・オペラハウス' },
      { lang: 'en', text: 'Sydney Opera House' },
    ],
  },
  {
    name: '稻城亚丁 (scenic area, China)',
    lat: 28.3949,
    lng: 100.3508,
    radiusM: 5000,
    expected: [
      '牛奶海',
      'milk lake',
      '五色海',
      'five color lake',
      '洛绒牛场',
      '仙乃日',
      'xiannairi',
    ],
    queries: [
      { lang: 'zh-Hans', text: '牛奶海' },
      { lang: 'ja', text: '牛奶海' },
      { lang: 'en', text: 'Milk Lake' },
    ],
  },
];

type Run = {
  ms: number;
  error: string | null;
  results: PoiResult[];
  /** The expected place is in the top 10: its 1-based rank, or null when it is not. */
  rank: number | null;
};

type PlaceRuns = { nearby?: Run; zh?: Run; ja?: Run; en?: Run };
const SEARCH_KEY = { 'zh-Hans': 'zh', ja: 'ja', en: 'en' } as const;

const TOP = 10;

function rankOf(results: PoiResult[], expected: string[]): number | null {
  const wanted = expected.map(normalizeSearchText);
  const index = results.slice(0, TOP).findIndex((r) =>
    Object.values(r.names).some((n) => {
      const name = normalizeSearchText(n);
      return wanted.some((w) => name.includes(w));
    }),
  );
  return index < 0 ? null : index + 1;
}

async function timed(call: () => Promise<PoiResult[]>, expected: string[]): Promise<Run> {
  const started = Date.now();
  try {
    const results = await call();
    return { ms: Date.now() - started, error: null, results, rank: rankOf(results, expected) };
  } catch (e) {
    return {
      ms: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
      results: [],
      rank: null,
    };
  }
}

const probeLabel: Record<LocationProbeProvider, string> = {
  default: 'Default chain (Play services, then framework)',
  gms: 'Google Play services only',
  framework: 'Android framework LocationManager only',
};

export function S7BenchmarkScreen() {
  const [runs, setRuns] = useState<Record<string, PlaceRuns>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  const [servicesOn, setServicesOn] = useState<boolean | null>(null);
  const [probes, setProbes] = useState<Partial<Record<LocationProbeProvider, LocationProbe>>>({});
  const [columns, setColumns] = useState<string | null>(null);

  const runPlace = useCallback(async (place: Place) => {
    const here = { lat: place.lat, lng: place.lng };
    const set = (patch: PlaceRuns) =>
      setRuns((prev) => ({ ...prev, [place.name]: { ...prev[place.name], ...patch } }));
    setBusy(`${place.name}: nearby`);
    set({
      nearby: await timed(
        () => poiProvider.nearby(here.lat, here.lng, place.radiusM, 'en'),
        place.expected,
      ),
    });
    for (const query of place.queries) {
      setBusy(`${place.name}: ${query.lang} search`);
      set({
        [SEARCH_KEY[query.lang]]: await timed(
          () => poiProvider.search(query.text, here, query.lang),
          place.expected,
        ),
      });
    }
  }, []);

  const runAll = async () => {
    for (const place of PLACES) await runPlace(place);
    setBusy(null);
  };
  const runOne = async (place: Place) => {
    await runPlace(place);
    setBusy(null);
  };

  const refreshLocation = async () => {
    setPermission(await locationProvider.getPermission());
    setServicesOn(await locationProvider.hasServicesEnabled());
  };
  const askPermission = async () => {
    setPermission(await locationProvider.requestPermission());
    setServicesOn(await locationProvider.hasServicesEnabled());
  };
  const probe = async (provider: LocationProbeProvider) => {
    setBusy(`position: ${provider}`);
    const result = await locationDiagnostics.probe(provider, 20_000);
    setProbes((prev) => ({ ...prev, [provider]: result }));
    setBusy(null);
  };
  const probeAll = async () => {
    for (const provider of ['default', 'gms', 'framework'] as const) await probe(provider);
  };

  const measureColumns = () => {
    const names = Array.from({ length: 500 }, (_, i) => ({
      'zh-Hans': `洛绒牛场${i}`,
      en: `Luorong Pasture ${i}`,
      ja: `とうきょうタワー${i}`,
    }));
    const started = Date.now();
    for (const n of names) buildSearchColumns(n);
    const ms = Date.now() - started;
    let normalize = 'missing';
    try {
      normalize = 'ａ'.normalize('NFKC') === 'a' ? 'works' : 'wrong result';
    } catch (e) {
      normalize = `throws: ${String(e)}`;
    }
    setColumns(`500 places (3 names each): ${ms} ms. String.normalize: ${normalize}.`);
  };

  const share = () => {
    const lines = [
      `S7 report - api ${appConfig.apiBaseUrl || '(none)'}, env ${appConfig.environment}`,
      `Location: permission ${permission?.state ?? '?'}, services ${String(servicesOn)}, provider ${locationDiagnostics.selectedProviderName() ?? '?'}`,
      ...(['default', 'gms', 'framework'] as const).map((p) => {
        const r = probes[p];
        return `  ${p}: ${r ? (r.ok ? `ok ${r.ms} ms, accuracy ${r.fix?.accuracyM ?? '?'} m` : `FAILED ${r.error}`) : 'not run'}`;
      }),
      ...PLACES.flatMap((place) => {
        const r = runs[place.name];
        const cell = (label: string, run?: Run) =>
          `${label} ${run ? (run.error ? `ERROR ${run.error}` : `${run.rank ? `#${run.rank}` : 'MISS'} ${run.ms} ms`) : '-'}`;
        return [
          `${place.name}: ${cell('nearby', r?.nearby)}, ${cell('zh', r?.zh)}, ${cell('ja', r?.ja)}, ${cell('en', r?.en)}`,
        ];
      }),
    ];
    void Share.share({ message: lines.join('\n') });
  };

  const disabled = busy !== null;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.h}>Service</Text>
      <Row k="API base URL" v={appConfig.apiBaseUrl || '(none)'} />
      <Row k="Remote POI enabled" v={String(appConfig.features.remotePoi)} />
      <Row k="Environment" v={appConfig.environment} />
      <Row k="Framework-only location flag" v={String(appConfig.features.locationFrameworkOnly)} />
      {!poiProvider.isSupported() ? (
        <Text style={styles.error}>
          No API URL is configured, so the POI service tests cannot run. Set
          EXPO_PUBLIC_API_BASE_URL in the build.
        </Text>
      ) : null}

      <Text style={styles.h}>POI service (5 places)</Text>
      <Text style={styles.note}>
        Nearby uses the position and radius of each place below; each name search is biased to the
        same position. A repeated run measures the KV cache of the Worker. Pass: the expected place
        is in the top 10 of the nearby list and of every zh, ja and en search.
      </Text>
      <Button
        label="Run all places"
        disabled={disabled || !poiProvider.isSupported()}
        onPress={runAll}
      />
      {busy ? <Text style={styles.busy}>Running: {busy}…</Text> : null}
      {PLACES.map((place) => (
        <PlaceCard
          key={place.name}
          place={place}
          runs={runs[place.name]}
          disabled={disabled || !poiProvider.isSupported()}
          onRun={() => void runOne(place)}
        />
      ))}

      <Text style={styles.h}>Location (phones without Google services)</Text>
      <Text style={styles.note}>
        Run on a phone with no Google Play services. Pass: the framework-only fix works and so does
        the default chain; the probe for Google Play services only is expected to fail there.
      </Text>
      <Row k="Native module present" v={String(locationDiagnostics.isSupported())} />
      <Row
        k="Permission"
        v={
          permission ? `${permission.state}${permission.approximate ? ' (approximate)' : ''}` : '?'
        }
      />
      <Row k="Location switch on" v={servicesOn === null ? '?' : String(servicesOn)} />
      <Row k="Selected provider" v={locationDiagnostics.selectedProviderName() ?? '?'} />
      <Button
        label="Check permission and switch"
        disabled={disabled}
        onPress={() => void refreshLocation()}
      />
      <Button label="Request permission" disabled={disabled} onPress={() => void askPermission()} />
      <Button
        label="Probe all three providers"
        disabled={disabled}
        onPress={() => void probeAll()}
      />
      {(['default', 'gms', 'framework'] as const).map((p) => (
        <View key={p} style={styles.card}>
          <Text style={styles.cardTitle}>{probeLabel[p]}</Text>
          <ProbeLine probe={probes[p]} />
          <Button label="Probe" disabled={disabled} onPress={() => void probe(p)} />
        </View>
      ))}
      <Text style={styles.verdict}>
        Google Play services present:{' '}
        {probes.gms
          ? probes.gms.ok
            ? 'yes (fix received)'
            : `no or unusable (${probes.gms.error})`
          : 'not probed yet'}
      </Text>

      <Text style={styles.h}>Local search cost</Text>
      <Button
        label="Build search columns for 500 places"
        disabled={disabled}
        onPress={measureColumns}
      />
      {columns ? <Text style={styles.busy}>{columns}</Text> : null}

      <Text style={styles.h}>Report</Text>
      <Button label="Share results as text" disabled={disabled} onPress={share} />
      <Text style={styles.note}>
        Numbers only; whether S7 passes is for the person who ran it to decide.
      </Text>
    </ScrollView>
  );
}

function PlaceCard({
  place,
  runs,
  disabled,
  onRun,
}: {
  place: Place;
  runs?: PlaceRuns;
  disabled: boolean;
  onRun: () => void;
}) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{place.name}</Text>
      <Text style={styles.note}>
        {place.lat}, {place.lng} · radius {place.radiusM} m · expected: {place.expected.join(' / ')}
      </Text>
      <Button label="Run this place" disabled={disabled} onPress={onRun} />
      <RunView label="Nearby" run={runs?.nearby} />
      {place.queries.map((q) => (
        <RunView
          key={q.lang}
          label={`Search ${q.lang}: ${q.text}`}
          run={runs?.[SEARCH_KEY[q.lang]]}
        />
      ))}
    </View>
  );
}

function RunView({ label, run }: { label: string; run?: Run }) {
  if (!run) {
    return <Text style={styles.runHead}>{label}: not run</Text>;
  }
  const verdict = run.error
    ? `ERROR ${run.error}`
    : run.rank
      ? `FOUND at #${run.rank}`
      : `NOT in top ${TOP}`;
  return (
    <View style={styles.run}>
      <Text style={[styles.runHead, run.error || !run.rank ? styles.bad : styles.good]}>
        {label} · {verdict} · {run.ms} ms · {run.results.length} results
      </Text>
      {run.results.slice(0, TOP).map((r, i) => (
        <Text key={r.providerId} style={styles.result} numberOfLines={2}>
          {i + 1}.{' '}
          {Object.entries(r.names)
            .map(([lang, n]) => `${n} (${lang})`)
            .join(' | ')}
          {' · '}
          {r.type ?? '?'}
          {r.distanceM != null ? ` · ${r.distanceM} m` : ''}
          {r.subtitle ? ` · ${r.subtitle}` : ''}
        </Text>
      ))}
    </View>
  );
}

function ProbeLine({ probe }: { probe?: LocationProbe }) {
  if (!probe) return <Text style={styles.note}>not run</Text>;
  return (
    <Text style={[styles.runHead, probe.ok ? styles.good : styles.bad]}>
      {probe.ok
        ? `OK in ${probe.ms} ms, accuracy ${probe.fix?.accuracyM != null ? `${Math.round(probe.fix.accuracyM)} m` : '?'}, mocked ${String(probe.fix?.mocked)}`
        : `FAILED after ${probe.ms} ms: ${probe.error}`}
    </Text>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.key}>{k}</Text>
      <Text style={styles.value}>{v}</Text>
    </View>
  );
}

function Button({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  h: { fontSize: 18, fontWeight: '700', marginTop: 16 },
  note: { fontSize: 12, color: '#555' },
  busy: { fontSize: 13, color: '#444' },
  error: { color: '#b00020' },
  verdict: { fontSize: 13, fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  key: { fontSize: 13, color: '#444' },
  value: { fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  card: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 10, gap: 6 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  run: { gap: 2 },
  runHead: { fontSize: 12, fontWeight: '600' },
  good: { color: '#0a7a2f' },
  bad: { color: '#b00020' },
  result: { fontSize: 11, color: '#333' },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: '#222',
    alignItems: 'center',
  },
  buttonDisabled: { backgroundColor: '#aaa' },
  buttonText: { color: '#fff', fontWeight: '600' },
});

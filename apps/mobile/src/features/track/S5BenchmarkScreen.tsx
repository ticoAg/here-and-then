import {
  applyBattery,
  applyPointTimes,
  BENCHMARK_TRIP_PREFIX,
  finishBenchmark,
  isBenchmarkTripId,
  newBenchmarkSession,
  summarizeBenchmark,
  type BenchmarkSession,
} from '@hereandthen/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppState,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { i18n } from '@/i18n';
import { routes } from '@/navigation/routes';
import {
  trackRecorder,
  type TrackPoint,
  type TrackRecorderStatus,
} from '@/platform/track-recorder';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { openBatterySettings, useBatteryOptimization } from './battery';
import { startTripRecording } from './recording';
import { clearBenchmark, loadBenchmark, saveBenchmark } from './s5-store';

const INTERVALS_S = [5, 10, 30, 60] as const;
const GAP_THRESHOLDS_MIN = [10, 15, 30] as const;
const STATUS_POLL_MS = 5_000;
const BATTERY_POLL_MS = 60_000;

const IDLE_STATUS: TrackRecorderStatus = {
  state: 'idle',
  tripId: null,
  startedAt: null,
  pointCount: 0,
  lastPointAt: null,
  interrupted: false,
  restartCount: 0,
};

/**
 * S5 benchmark (docs/tech-stack.md section 9): records a route in the foreground service for
 * hours, without a trip, and shows the numbers the spike asks for: elapsed time, points, gaps
 * (signs of the service being killed), restarts by the system and battery use. The run is kept
 * in the database, so it carries on when the app is killed and reopened. Nothing is written to
 * `track_points`.
 */
export function S5BenchmarkScreen() {
  const { t } = useTranslation('track');
  const insets = useSafeAreaInsets();
  const supported = trackRecorder.isSupported();
  const optimization = useBatteryOptimization();

  const [session, setSession] = useState<BenchmarkSession | null>(loadBenchmark);
  const sessionRef = useRef(session);
  const [status, setStatus] = useState<TrackRecorderStatus>(IDLE_STATUS);
  const [intervalS, setIntervalS] = useState<number>(10);
  const [gapMin, setGapMin] = useState<number>(10);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [notificationsAllowed, setNotificationsAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const commit = useCallback((next: BenchmarkSession | null) => {
    sessionRef.current = next;
    setSession(next);
    if (next) saveBenchmark(next);
    else clearBenchmark();
  }, []);

  const handlePoints = useCallback(
    async (tripId: string, points: readonly TrackPoint[]) => {
      if (!isBenchmarkTripId(tripId) || points.length === 0) return;
      const current = sessionRef.current;
      const times = points.map((p) => p.t);
      if (current && current.tripId === tripId) commit(applyPointTimes(current, times));
      // Points of an older run (no session any more) are dropped the same way.
      await trackRecorder.acknowledgePoints(tripId, Math.max(...times));
    },
    [commit],
  );

  const drain = useCallback(async () => {
    for (const { tripId, points } of await trackRecorder.drainPoints()) {
      await handlePoints(tripId, points);
    }
  }, [handlePoints]);

  const sampleBattery = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    commit(applyBattery(current, Date.now(), await trackRecorder.getBattery()));
  }, [commit]);

  const refreshStatus = useCallback(() => trackRecorder.getStatus().then(setStatus), []);

  // Live points, and the points buffered while the app was closed.
  useEffect(() => {
    if (!supported) return;
    void drain().catch(() => {});
    void refreshStatus().catch(() => {});
    const unsubscribe = trackRecorder.onPoints((tripId, points) => {
      void handlePoints(tripId, points).catch(() => {});
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void drain().catch(() => {});
      void refreshStatus().catch(() => {});
    });
    return () => {
      unsubscribe();
      appState.remove();
    };
  }, [supported, drain, handlePoints, refreshStatus]);

  const running = session !== null && session.endedAt === null;

  // Clock, status and battery sampling while a run is open.
  useEffect(() => {
    if (!running) return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => void refreshStatus().catch(() => {}), STATUS_POLL_MS);
    const battery = setInterval(() => void sampleBattery().catch(() => {}), BATTERY_POLL_MS);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
      clearInterval(battery);
    };
  }, [running, refreshStatus, sampleBattery]);

  const startRun = async (existing?: BenchmarkSession) => {
    setBusy(true);
    setWarnings([]);
    try {
      const tripId = existing?.tripId ?? `${BENCHMARK_TRIP_PREFIX}${Date.now()}`;
      const result = await startTripRecording(tripId, { minIntervalMs: intervalS * 1000 });
      if (!result.ok) {
        const message =
          result.reason === 'locationDenied'
            ? t('s5.warn.denied')
            : t('s5.warn.failed', {
                message:
                  result.error instanceof Error ? result.error.message : String(result.reason),
              });
        setWarnings([message]);
        return;
      }
      setNotificationsAllowed(result.notificationsAllowed);
      const next: string[] = [];
      if (!result.notificationsAllowed) next.push(t('s5.warn.notifications'));
      if (!result.locationServicesOn) next.push(t('s5.warn.locationOff'));
      setWarnings(next);
      if (!existing) {
        const battery = await trackRecorder.getBattery();
        commit(
          newBenchmarkSession({
            tripId,
            startedAt: Date.now(),
            intervalMs: intervalS * 1000,
            battery,
          }),
        );
      }
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  };

  const stopRun = async () => {
    setBusy(true);
    try {
      await trackRecorder.stop();
      await drain();
      await sampleBattery();
      const current = sessionRef.current;
      if (current) commit(finishBenchmark(current, Date.now()));
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    if (!session) return;
    const info = await trackRecorder.getDeviceInfo();
    await Share.share({ message: exportText(session, now, gapMin, info) });
  };

  const exportText = (
    run: BenchmarkSession,
    at: number,
    thresholdMin: number,
    info: { manufacturer: string | null; model: string | null; apiLevel: number },
  ) => {
    const sum = summarizeBenchmark(run, at, thresholdMin * 60_000);
    const hours = sum.elapsedMs / 3_600_000;
    const lines = [
      t('s5.export.title'),
      `${t('s5.export.device')}: ${[info.manufacturer, info.model].filter(Boolean).join(' ')}, Android API ${info.apiLevel}`,
      `${t('s5.row.started')}: ${dateTime(run.startedAt)}`,
      run.endedAt ? `${t('s5.export.end')}: ${dateTime(run.endedAt)}` : null,
      t('s5.export.interval', { value: t('s5.seconds', { n: run.intervalMs / 1000 }) }),
      `${t('s5.row.elapsed')}: ${duration(sum.elapsedMs)}`,
      `${t('s5.row.points')}: ${sum.pointCount}${hours > 0 ? ` (${(sum.pointCount / hours).toFixed(1)} / h)` : ''}`,
      `${t('s5.row.firstFix')}: ${sum.firstPointDelayMs === null ? t('s5.value.none') : duration(sum.firstPointDelayMs)}`,
      `${t('s5.row.maxGap')}: ${duration(sum.maxGapMs)}`,
      `${t('s5.row.gapCount', { n: thresholdMin })}: ${sum.gaps.length}`,
      ...sum.gaps.map((g) => `  ${gapText(g.fromT, g.toT)}`),
      `${t('s5.row.restarts')}: ${status.restartCount}`,
      `${t('s5.row.batteryStart')}: ${percent(sum.batteryStartPercent)}`,
      `${t('s5.row.batteryNow')}: ${percent(sum.batteryLatestPercent)}`,
      `${t('s5.row.drain')}: ${drain1(sum.drainPercentPerHour)}`,
      sum.everCharging ? t('s5.warn.charging') : null,
      `${t('s5.row.optimization')}: ${optimizationLabel()}`,
    ];
    return lines.filter((l): l is string => l !== null).join('\n');
  };

  const dateTime = (ms: number) => new Date(ms).toLocaleString(i18n.language || 'en');
  const clock = (ms: number) => new Date(ms).toLocaleTimeString(i18n.language || 'en');
  const percent = (v: number | null) =>
    v === null ? t('s5.value.unknown') : t('s5.value.percent', { value: v });
  const drain1 = (v: number | null) =>
    v === null ? t('s5.value.unknown') : t('s5.value.perHour', { value: v.toFixed(1) });
  const gapText = (from: number, to: number) =>
    t('s5.value.gapEntry', { from: clock(from), to: clock(to), duration: duration(to - from) });
  const optimizationLabel = () =>
    optimization?.status === 'exempt'
      ? t('s5.value.exempt')
      : optimization?.status === 'optimized'
        ? t('s5.value.optimized')
        : t('s5.value.unknown');

  if (!supported) {
    return (
      <View style={styles.center}>
        <Text style={text.body}>{t('s5.unsupported')}</Text>
      </View>
    );
  }

  const summary = session ? summarizeBenchmark(session, now, gapMin * 60_000) : null;
  const interrupted = running && status.interrupted;
  const recording = status.state === 'recording';
  const silent = running && summary !== null && !interrupted && summary.silenceMs > gapMin * 60_000;
  const hours = summary ? summary.elapsedMs / 3_600_000 : 0;
  const stateLabel = interrupted
    ? t('s5.state.interrupted')
    : recording
      ? t('s5.state.recording')
      : t('s5.state.idle');

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}
    >
      <Text style={text.body}>{t('s5.intro')}</Text>

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t('s5.section.setup')}</Text>
        <Choice
          label={t('s5.interval')}
          options={INTERVALS_S.map((n) => ({ value: n, label: t('s5.seconds', { n }) }))}
          value={intervalS}
          onChange={setIntervalS}
          disabled={running}
        />
        <Choice
          label={t('s5.gapThreshold')}
          options={GAP_THRESHOLDS_MIN.map((n) => ({ value: n, label: t('s5.minutes', { n }) }))}
          value={gapMin}
          onChange={setGapMin}
        />
        <Row
          label={t('s5.row.optimization')}
          value={optimizationLabel()}
          valueStyle={optimization?.status === 'optimized' ? styles.warnValue : undefined}
        />
        {optimization?.status === 'optimized' ? (
          <Notice tone="warn">{t('s5.warn.optimized')}</Notice>
        ) : null}
        <View style={styles.buttons}>
          <OutlineButton
            label={t('s5.openBattery')}
            onPress={openBatterySettings}
            style={styles.flex}
          />
          <OutlineButton
            label={t('s5.openGuide')}
            onPress={() => router.push(routes.batteryGuide)}
            style={styles.flex}
          />
        </View>
      </Card>

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t('s5.section.run')}</Text>
        <Row
          label={t('s5.row.state')}
          value={stateLabel}
          valueStyle={interrupted ? styles.warnValue : undefined}
        />
        {notificationsAllowed === false ? (
          <Notice tone="warn">{t('s5.warn.notifications')}</Notice>
        ) : null}
        {warnings.map((w) => (
          <Notice key={w} tone="warn">
            {w}
          </Notice>
        ))}
        {interrupted ? (
          <PrimaryButton
            label={t('s5.resume')}
            disabled={busy}
            onPress={() => session && void startRun(session)}
          />
        ) : null}
        {running ? (
          <PrimaryButton label={t('s5.stop')} disabled={busy} onPress={() => void stopRun()} />
        ) : (
          <PrimaryButton label={t('s5.start')} disabled={busy} onPress={() => void startRun()} />
        )}
      </Card>

      {session && summary ? (
        <>
          <Card style={styles.card}>
            <Text style={text.cardTitle}>{t('s5.section.result')}</Text>
            <Row label={t('s5.row.started')} value={dateTime(session.startedAt)} />
            <Row label={t('s5.row.elapsed')} value={duration(summary.elapsedMs)} />
            <Row label={t('s5.row.points')} value={String(summary.pointCount)} />
            <Row
              label={t('s5.row.pointsPerHour')}
              value={hours > 0.05 ? (summary.pointCount / hours).toFixed(1) : t('s5.value.unknown')}
            />
            <Row
              label={t('s5.row.lastPoint')}
              value={session.lastPointAt === null ? t('s5.value.none') : clock(session.lastPointAt)}
            />
            <Row
              label={t('s5.row.silence')}
              value={duration(summary.silenceMs)}
              valueStyle={silent ? styles.warnValue : undefined}
            />
            <Row
              label={t('s5.row.firstFix')}
              value={
                summary.firstPointDelayMs === null
                  ? t('s5.value.none')
                  : duration(summary.firstPointDelayMs)
              }
            />
            <Row label={t('s5.row.maxGap')} value={duration(summary.maxGapMs)} />
            <Row label={t('s5.row.restarts')} value={String(status.restartCount)} />
            {silent ? <Notice tone="warn">{t('s5.warn.silent')}</Notice> : null}
          </Card>

          <Card style={styles.card}>
            <Text style={text.cardTitle}>{t('s5.section.gaps')}</Text>
            <Row label={t('s5.row.gapCount', { n: gapMin })} value={String(summary.gaps.length)} />
            {summary.gaps.length === 0 ? (
              <Text style={text.caption}>{t('s5.value.none')}</Text>
            ) : (
              summary.gaps.map((g) => (
                <MonoText key={g.fromT} style={styles.gapLine}>
                  {gapText(g.fromT, g.toT)}
                </MonoText>
              ))
            )}
          </Card>

          <Card style={styles.card}>
            <Text style={text.cardTitle}>{t('s5.section.battery')}</Text>
            <Row label={t('s5.row.batteryStart')} value={percent(summary.batteryStartPercent)} />
            <Row label={t('s5.row.batteryNow')} value={percent(summary.batteryLatestPercent)} />
            <Row label={t('s5.row.drain')} value={drain1(summary.drainPercentPerHour)} />
            {summary.everCharging ? <Notice tone="warn">{t('s5.warn.charging')}</Notice> : null}
          </Card>

          <View style={styles.buttons}>
            <OutlineButton label={t('s5.share')} onPress={() => void share()} style={styles.flex} />
            <OutlineButton
              label={t('s5.clear')}
              disabled={running}
              onPress={() => commit(null)}
              style={styles.flex}
            />
          </View>
        </>
      ) : null}

      <Text style={text.caption}>{t('s5.note')}</Text>
    </ScrollView>
  );
}

/** `h:mm:ss`. */
function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function Row({
  label,
  value,
  valueStyle,
}: {
  label: string;
  value: string;
  valueStyle?: StyleProp<TextStyle>;
}) {
  return (
    <View style={styles.row}>
      <Text style={[text.small, styles.rowLabel]}>{label}</Text>
      <MonoText style={[styles.rowValue, valueStyle]}>{value}</MonoText>
    </View>
  );
}

function Choice<T extends number>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: number;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.choice}>
      <Text style={text.label}>{label}</Text>
      <View style={styles.chips}>
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !!disabled }}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              style={[
                styles.chip,
                selected && styles.chipSelected,
                disabled && styles.chipDisabled,
              ]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: spacing.md, gap: spacing.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  card: { gap: spacing.md },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  rowLabel: { flex: 1 },
  rowValue: { flexShrink: 1, fontSize: 13, textAlign: 'right' },
  warnValue: { color: colors.warn },
  gapLine: { fontSize: 12, color: colors.inkSoft },
  choice: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radii.chip,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipDisabled: { opacity: 0.5 },
  chipText: { fontSize: 13, color: colors.ink },
  chipTextSelected: { color: colors.onInk },
});

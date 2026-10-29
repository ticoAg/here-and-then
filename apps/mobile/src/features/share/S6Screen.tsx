import {
  formatBenchReport,
  formatBytes,
  resolveP2pSelection,
  summarizeBench,
  type BenchSummary,
} from '@hereandthen/core';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { appConfig } from '@/platform/app-config';
import type { P2pCapabilities } from '@/platform/p2p';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, spacing, text } from '@/ui/theme';

import { buildSharePlan, useShareLibrary } from './candidates';
import { errorKey } from './errors';
import { JoinPanel } from './JoinPanel';
import {
  confirmDialog,
  ensureP2pPermissions,
  openAppSettings,
  type PermissionOutcome,
} from './permissions';
import {
  cancelReceiver,
  confirmVerification,
  downloadShare,
  receiverBusy,
  rejectVerification,
  resetReceiver,
  useReceiver,
} from './receiver-store';
import { deleteShare } from './received-repo';
import { endSender, resetSender, senderActive, startSender, useSender } from './sender-store';
import {
  ReceiverVerifyCard,
  SenderApproval,
  SessionQrCard,
  SessionSummaryCard,
  TransferProgress,
  useScopeText,
} from './SessionParts';
import { isDemoTransport, setDemoTransport, transport } from './transport';
import { Segmented } from './ui';

type Role = 'sender' | 'receiver';

const BENCH_PHOTOS = 100;
const SHOWN_FILES = 20;

/**
 * S6 tool (docs/tech-stack.md 9, issue #7): two phones, 100 photos of 2048 px over the
 * local-only hotspot. The sender side picks the newest 100 photos and starts a session; the
 * receiver side joins it; both report the success rate, the total time, MB/s, the time of every
 * file and the failures, and export them as text. 演示模式 runs both roles against the in-memory
 * fake so the tool can be tried on one phone.
 */
export function S6Screen() {
  const { t } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const [role, setRole] = useState<Role>('sender');
  const [demo, setDemo] = useState(isDemoTransport());
  const [caps, setCaps] = useState<P2pCapabilities | null>(null);
  const sender = useSender();
  const receiver = useReceiver();
  const busy = senderActive(sender.phase) || receiverBusy(receiver.phase);

  useEffect(() => {
    let alive = true;
    transport()
      .capabilities()
      .then(
        (c) => alive && setCaps(c),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [demo]);

  // The demo transport never outlives the tool: a real share must not run on the fake.
  useEffect(
    () => () => {
      void (async () => {
        await endSender();
        await cancelReceiver();
        resetSender();
        resetReceiver();
        setDemoTransport(false);
      })();
    },
    [],
  );

  const toggleDemo = (on: boolean) => {
    setDemoTransport(on, BENCH_PHOTOS);
    setDemo(on);
  };

  const supported = transport().isSupported();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Card inset style={{ gap: 6 }}>
        <Text style={text.cardTitle}>{t('s6.title')}</Text>
        <Text style={text.small}>{t('s6.intro')}</Text>
      </Card>

      <Card style={{ gap: 6 }}>
        <Row label={t('s6.device')} value={caps?.deviceName ?? '–'} />
        <Row label={t('s6.api')} value={caps ? String(caps.apiLevel) : '–'} />
        <Row label={t('s6.hotspot')} value={caps ? yesNo(t, caps.hotspot) : '–'} />
        <Row label={t('s6.wifi')} value={caps ? yesNo(t, caps.wifiConnected) : '–'} />
        <Row
          label={t('s6.transport')}
          value={t(demo || appConfig.features.p2pFake ? 's6.fake' : 's6.native')}
        />
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>{t('s6.demo')}</Text>
          <Switch
            accessibilityLabel={t('s6.demo')}
            value={demo}
            disabled={busy}
            onValueChange={toggleDemo}
            trackColor={{ false: colors.border, true: colors.ink }}
            thumbColor={colors.card}
          />
        </View>
      </Card>

      {!supported ? <Notice tone="warn">{t('join.unsupported')}</Notice> : null}

      <Segmented<Role>
        label={t('s6.role')}
        value={role}
        onChange={(next) => {
          if (!busy) setRole(next);
        }}
        options={[
          { value: 'sender', label: t('s6.sender') },
          { value: 'receiver', label: t('s6.receiver') },
        ]}
      />

      {role === 'sender' ? (
        <SenderSide caps={caps} supported={supported} />
      ) : (
        <ReceiverSide caps={caps} supported={supported} />
      )}
    </ScrollView>
  );
}

const yesNo = (t: (key: string) => string, value: boolean) => t(value ? 's6.yes' : 's6.no');

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <MonoText style={styles.rowValue} numberOfLines={1}>
        {value}
      </MonoText>
    </View>
  );
}

// ---- sender -----------------------------------------------------------------------------------

function SenderSide({ caps, supported }: { caps: P2pCapabilities | null; supported: boolean }) {
  const { t } = useTranslation('share');
  const library = useShareLibrary();
  const s = useSender();
  const scopeText = useScopeText(s.plan?.scope ?? null);
  const [permission, setPermission] = useState<PermissionOutcome | null>(null);
  const [wifiBefore, setWifiBefore] = useState<boolean | null>(null);
  const [wifiAfter, setWifiAfter] = useState<boolean | null>(null);

  // The newest photos whose original can be read now.
  const newest = useMemo(() => {
    const readable = new Set(library.candidates.filter((c) => c.available).map((c) => c.id));
    return library.rows.filter((r) => readable.has(r.id)).slice(0, BENCH_PHOTOS);
  }, [library.rows, library.candidates]);

  // Starting a hotspot can drop the Wi-Fi the phone was on: look again once the session is up.
  const sessionUp = s.info !== null;
  useEffect(() => {
    if (!sessionUp) return;
    let alive = true;
    transport()
      .capabilities()
      .then(
        (c) => alive && setWifiAfter(c.wifiConnected),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [sessionUp]);

  const start = async () => {
    setPermission(null);
    const outcome = await ensureP2pPermissions('sender', 'hotspot', (missing) =>
      confirmDialog({
        title: t('permission.title'),
        message: missing.includes('nearbyWifiDevices')
          ? t('permission.nearbyMessage')
          : t('permission.locationMessage'),
        confirmLabel: t('permission.continue'),
        cancelLabel: t('common:cancel'),
      }),
    );
    setPermission(outcome);
    if (outcome !== 'granted') return;
    const scope = { kind: 'manual' as const, ids: newest.map((r) => r.id) };
    const options = { includeUnknownHeading: true, includeMetadata: false };
    const selection = resolveP2pSelection(library.candidates, scope, options, []);
    const plan = buildSharePlan({
      library,
      scope,
      selection,
      quality: 'long2048',
      metadata: false,
      includeUnknownHeading: true,
    });
    setWifiAfter(null);
    setWifiBefore(caps?.wifiConnected ?? null);
    void startSender(plan);
  };

  const active = senderActive(s.phase);
  const finished = s.phase === 'done' || s.phase === 'ended' || s.phase === 'error';
  const summary = useMemo(() => {
    if (!s.plan || !finished) return null;
    return summarizeBench({
      planned: s.plan.total,
      startedAt: s.connectedAt ?? s.startedAt ?? 0,
      endedAt: s.finishedAt ?? s.connectedAt ?? s.startedAt ?? 0,
      files: s.files,
      failures: Array.from({ length: s.failedFiles }, (_, i) => ({
        id: `sender-failure-${i + 1}`,
        code: 'not reported by the sender',
      })),
    });
  }, [s.plan, finished, s.connectedAt, s.startedAt, s.finishedAt, s.files, s.failedFiles]);

  return (
    <View style={{ gap: 14 }}>
      {!active && !finished ? (
        <Card style={{ gap: 12 }}>
          <Text style={text.small}>{t('s6.senderBody', { n: newest.length })}</Text>
          <PrimaryButton
            label={t('s6.start', { n: newest.length })}
            disabled={!supported || newest.length === 0}
            onPress={() => void start()}
          />
          {newest.length === 0 ? <Notice tone="warn">{t('s6.noPhotos')}</Notice> : null}
        </Card>
      ) : null}

      {permission === 'blocked' ? (
        <Notice
          tone="error"
          action={{ label: t('common:openSettings'), onPress: openAppSettings, filled: true }}
        >
          {t('permission.blocked')}
        </Notice>
      ) : permission === 'denied' ? (
        <Notice tone="warn">{t('permission.denied')}</Notice>
      ) : null}

      {s.phase === 'starting' ? <Notice>{t('session.starting')}</Notice> : null}
      {s.info && (s.phase === 'waiting' || s.phase === 'pairing') ? (
        <SessionQrCard info={s.info} />
      ) : null}
      {s.phase === 'connected' || s.phase === 'transferring' ? (
        <Card style={{ gap: 12 }}>
          <Text style={text.cardTitle}>
            {t('session.connectedTo', { name: s.peerName ?? t('session.receiver') })}
          </Text>
          <TransferProgress progress={s.progress} bytesPerSecond={s.bytesPerSecond} verb="sent" />
        </Card>
      ) : null}
      {s.plan && (active || finished) ? (
        <SessionSummaryCard
          scopeText={scopeText}
          total={s.plan.total}
          quality={s.plan.quality}
          metadata={s.plan.metadata}
        />
      ) : null}
      {s.phase === 'error' && s.error ? <Notice tone="error">{t(errorKey(s.error))}</Notice> : null}
      {s.notice ? <Notice tone="warn">{t(errorKey(s.notice))}</Notice> : null}

      {summary ? (
        <BenchResult
          summary={summary}
          header={{
            Role: 'sender',
            Device: caps?.deviceName ?? 'unknown',
            'Android API': caps ? String(caps.apiLevel) : 'unknown',
            Transport: isDemoTransport() || appConfig.features.p2pFake ? 'fake' : 'native',
            Mode: s.info?.mode ?? 'not started',
            ...(s.info?.fallbackReason && { 'Hotspot fallback': s.info.fallbackReason }),
            Quality: 'long edge 2048 px',
            'Wi-Fi connected before starting': wifiBefore === null ? 'unknown' : String(wifiBefore),
            'Wi-Fi connected after starting': wifiAfter === null ? 'unknown' : String(wifiAfter),
            ...(s.error && { 'Session error': s.error }),
          }}
        />
      ) : null}

      {active ? (
        <OutlineButton label={t('end.button')} onPress={() => void endSender()} />
      ) : finished ? (
        <PrimaryButton label={t('s6.again')} onPress={resetSender} />
      ) : null}
      <SenderApproval />
    </View>
  );
}

// ---- receiver ---------------------------------------------------------------------------------

function ReceiverSide({ caps, supported }: { caps: P2pCapabilities | null; supported: boolean }) {
  const { t } = useTranslation('share');
  const r = useReceiver();
  const idle = r.phase === 'idle' || r.phase === 'failed' || (r.phase === 'cancelled' && !r.join);
  const finished =
    r.phase === 'done' ||
    r.phase === 'partial' ||
    r.phase === 'cancelled' ||
    r.phase === 'senderEnded' ||
    (r.phase === 'failed' && r.join !== null);

  const summary = useMemo(() => {
    if (!finished || r.startedAt === null) return null;
    return summarizeBench({
      planned: r.join?.total ?? r.files.length + r.failed.length,
      startedAt: r.startedAt,
      endedAt: r.finishedAt ?? r.startedAt,
      files: r.files,
      failures: r.failed,
    });
  }, [finished, r.startedAt, r.finishedAt, r.join, r.files, r.failed]);

  return (
    <View style={{ gap: 14 }}>
      {supported && idle ? (
        <>
          <Text style={text.small}>{t('s6.receiverBody')}</Text>
          <JoinPanel onJoined={() => void downloadShare()} />
        </>
      ) : null}
      {r.error && r.phase === 'failed' && !r.join ? (
        <Notice tone="error">{t(errorKey(r.error))}</Notice>
      ) : null}
      {r.awaitingConfirm && r.join ? (
        <ReceiverVerifyCard
          code={r.verificationCode}
          senderName={r.join.senderName}
          onMatch={() => void confirmVerification()}
          onMismatch={() => void rejectVerification()}
        />
      ) : null}
      {(r.phase === 'joined' || r.phase === 'downloading') && !r.awaitingConfirm ? (
        <Card style={{ gap: 12 }}>
          <Text style={text.cardTitle}>
            {t('receive.from', { name: r.join?.senderName ?? '' })}
          </Text>
          <TransferProgress
            progress={r.progress}
            bytesPerSecond={r.bytesPerSecond}
            verb="received"
          />
          <OutlineButton label={t('common:cancel')} onPress={() => void cancelReceiver()} />
        </Card>
      ) : null}
      {summary ? (
        <BenchResult
          summary={summary}
          header={{
            Role: 'receiver',
            Device: caps?.deviceName ?? 'unknown',
            'Android API': caps ? String(caps.apiLevel) : 'unknown',
            Transport: isDemoTransport() || appConfig.features.p2pFake ? 'fake' : 'native',
            Mode: r.join?.mode ?? 'unknown',
            Quality: r.join?.quality ?? 'unknown',
            ...(r.error && { 'Download error': r.error }),
          }}
        />
      ) : null}
      {finished ? (
        <View style={{ gap: 10 }}>
          <PrimaryButton label={t('s6.again')} onPress={resetReceiver} />
          {r.join ? (
            <OutlineButton
              label={t('s6.deleteTest')}
              onPress={() => {
                const sessionId = r.join?.sessionId;
                if (sessionId) deleteShare(sessionId);
                resetReceiver();
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

// ---- results ----------------------------------------------------------------------------------

function BenchResult({
  summary,
  header,
}: {
  summary: BenchSummary;
  header: Record<string, string>;
}) {
  const { t } = useTranslation('share');
  const rate = Math.round(summary.successRate * 1000) / 10;
  const pass = summary.planned > 0 && summary.succeeded === summary.planned;
  const exportReport = () => {
    void Share.share({ message: formatBenchReport(summary, header) });
  };
  return (
    <Card style={{ gap: 6 }}>
      <Text style={text.cardTitle}>{t('s6.result')}</Text>
      <Notice tone={pass ? 'neutral' : 'warn'}>{t(pass ? 's6.pass' : 's6.notPass')}</Notice>
      <Row label={t('s6.success')} value={`${summary.succeeded}/${summary.planned} (${rate}%)`} />
      <Row label={t('s6.totalTime')} value={`${(summary.totalMs / 1000).toFixed(1)} s`} />
      <Row label={t('s6.data')} value={formatBytes(summary.bytes)} />
      <Row
        label={t('s6.throughput')}
        value={summary.mbPerSecond === null ? '–' : `${summary.mbPerSecond.toFixed(2)} MB/s`}
      />
      <Row label={t('s6.slowest')} value={`${(summary.slowestMs / 1000).toFixed(2)} s`} />
      {summary.failures.length > 0 ? (
        <View style={{ gap: 2, marginTop: 6 }}>
          <Text style={styles.listHeading}>{t('s6.failures', { n: summary.failures.length })}</Text>
          {summary.failures.slice(0, SHOWN_FILES).map((f) => (
            <MonoText key={f.id} style={styles.listLine}>
              {f.id}: {f.code}
            </MonoText>
          ))}
        </View>
      ) : null}
      {summary.perFileMs.length > 0 ? (
        <View style={{ gap: 2, marginTop: 6 }}>
          <Text style={styles.listHeading}>{t('s6.perFile')}</Text>
          {summary.perFileMs.slice(0, SHOWN_FILES).map((f) => (
            <MonoText key={f.id} style={styles.listLine}>
              {f.id}: {f.ms} ms · {formatBytes(f.bytes)}
            </MonoText>
          ))}
          {summary.perFileMs.length > SHOWN_FILES ? (
            <Text style={text.caption}>
              {t('s6.moreInReport', { n: summary.perFileMs.length - SHOWN_FILES })}
            </Text>
          ) : null}
        </View>
      ) : null}
      <OutlineButton label={t('s6.export')} onPress={exportReport} style={{ marginTop: 8 }} />
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 12, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowLabel: { fontSize: 13, color: colors.muted },
  rowValue: { flexShrink: 1, fontSize: 13, color: colors.ink },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
  },
  switchLabel: { flex: 1, fontSize: 14, color: colors.ink },
  listHeading: { fontSize: 13, fontWeight: '700', color: colors.ink },
  listLine: { fontSize: 11, color: colors.inkSoft },
});

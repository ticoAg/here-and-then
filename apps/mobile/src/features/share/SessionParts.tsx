import Ionicons from '@expo/vector-icons/Ionicons';
import {
  P2P_JOIN_APPROVAL_TIMEOUT_MS,
  formatBytes,
  formatRate,
  formatSessionCode,
  formatVerificationCode,
  p2pCurrentFraction,
  p2pProgressFraction,
  type GeoBox,
  type P2pScope,
} from '@hereandthen/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { tCount } from '@/i18n/count';
import type { P2pErrorCode, P2pProgress, P2pQuality, P2pSessionInfo } from '@/platform/p2p';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { QrCode } from '@/ui/QrCode';
import { colors, radii, spacing, text } from '@/ui/theme';

import { formatCoarseCoords } from '@/features/timeline/format';

import { errorKey } from './errors';
import { answerJoin, useSender, type JoinRequest } from './sender-store';
import { transport } from './transport';
import { ProgressBar } from './ui';

// The parts of a running sender session that the session screen (/share/session) and the S6
// tool both show: the QR and the code, the content summary, the progress, the approval sheet.

/** The centre of a box, longitude wrapped for a box across the antimeridian. */
export function boxCenter(box: GeoBox): { lat: number; lng: number } {
  const lng = box.west <= box.east ? (box.west + box.east) / 2 : (box.west + box.east + 360) / 2;
  return { lat: (box.south + box.north) / 2, lng: lng > 180 ? lng - 360 : lng };
}

/** 范围 text of a scope, e.g. "2026-10-01 — 10-07"; a map area is named by its centre. */
export function useScopeText(scope: P2pScope | null): string {
  const { t } = useTranslation('share');
  const { t: tl } = useTranslation('timeline');
  if (!scope) return '';
  if (scope.kind === 'manual') return t('summary.manual');
  if (scope.kind === 'time') {
    const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    return `${fmt(scope.from)} — ${fmt(scope.to)}`;
  }
  const c = boxCenter(scope.box);
  return t('summary.area', { place: formatCoarseCoords(tl, c.lat, c.lng) });
}

export function qualityText(
  t: (key: string) => string,
  quality: P2pQuality,
  metadata: boolean,
): string {
  const base = quality === 'original' ? t('quality.original') : t('quality.long2048');
  return metadata ? `${base} · ${t('summary.withMetadata')}` : base;
}

/** The QR, the session code (LAN only) and the hint about how the other phone joins. */
/**
 * 校验码一致: after a code join the receiver compares the six digits with the sender's screen
 * before anything is downloaded. The sender has allowed the join already; this is the receiver's
 * half of the same check, so a device in the middle shows up on at least one side.
 */
export function ReceiverVerifyCard({
  code,
  senderName,
  onMatch,
  onMismatch,
}: {
  code: string | null;
  senderName: string;
  onMatch: () => void;
  onMismatch: () => void;
}) {
  const { t } = useTranslation('share');
  return (
    <Card style={styles.verifyCard}>
      <Text style={text.cardTitle}>{t('receive.verifyTitle')}</Text>
      <Text style={text.small}>{t('receive.verifyBody', { name: senderName })}</Text>
      {code ? (
        <MonoText
          medium
          accessibilityLabel={t('approval.codeLabel', { code: code.split('').join(' ') })}
          style={styles.verification}
        >
          {formatVerificationCode(code)}
        </MonoText>
      ) : null}
      <PrimaryButton label={t('receive.verifyMatch')} onPress={onMatch} />
      <OutlineButton label={t('receive.verifyMismatch')} onPress={onMismatch} />
    </Card>
  );
}

export function SessionQrCard({ info }: { info: P2pSessionInfo }) {
  const { t } = useTranslation('share');
  const hotspot = info.mode === 'hotspot';

  // The QR code carries the session key (and the hotspot password): while it is on screen the
  // window is secure, so there is no screenshot, recents thumbnail or screen recording of it.
  useEffect(() => {
    const p2p = transport();
    p2p.setScreenSecure(true).catch(() => undefined);
    return () => {
      p2p.setScreenSecure(false).catch(() => undefined);
    };
  }, []);

  return (
    <Card style={styles.qrCard}>
      <View style={styles.center}>
        <Text style={styles.cardHeading}>{t('session.waiting')}</Text>
        <Text style={styles.sub}>{t('session.waitingSub')}</Text>
      </View>
      <View accessibilityRole="image" accessibilityLabel={t('session.qrLabel')} style={styles.qr}>
        <QrCode value={info.qrPayload} size={200} />
      </View>
      {info.codeUsable ? (
        <View style={styles.codeRow}>
          <Text style={styles.sub}>{t('session.code')}</Text>
          <MonoText medium style={styles.code} selectable>
            {formatSessionCode(info.code)}
          </MonoText>
        </View>
      ) : (
        <Text style={[styles.sub, styles.center]}>{t('session.codeHotspot')}</Text>
      )}
      <View style={styles.modeBox}>
        <Ionicons
          name={hotspot ? 'wifi-outline' : 'home-outline'}
          size={18}
          color={colors.ink}
          style={{ marginTop: 1 }}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.modeTitle}>
            {t(hotspot ? 'session.modeHotspot' : 'session.modeLan')}
          </Text>
          <Text style={styles.modeBody}>
            {hotspot
              ? t('session.modeHotspotBody', { ssid: info.ssid ?? '' })
              : t('session.modeLanBody')}
          </Text>
        </View>
      </View>
    </Card>
  );
}

/** 范围 / 照片 / 传输, the content of the session. */
export function SessionSummaryCard({
  scopeText,
  total,
  quality,
  metadata,
}: {
  scopeText: string;
  total: number;
  quality: P2pQuality;
  metadata: boolean;
}) {
  const { t } = useTranslation('share');
  return (
    <Card accessibilityLabel={t('session.contentLabel')} style={styles.summary}>
      <SummaryRow label={t('summary.scope')} value={scopeText} />
      <SummaryRow
        label={t('summary.photos')}
        value={tCount(t, 'summary.count', total, { n: formatNumber(total) })}
        mono
      />
      <SummaryRow
        label={t('summary.transfer')}
        value={qualityText((k) => t(k), quality, metadata)}
        last
      />
    </Card>
  );
}

function SummaryRow({
  label,
  value,
  mono,
  last,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
}) {
  const Value = mono ? MonoText : Text;
  return (
    <View style={[styles.summaryRow, !last && styles.divider]}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Value style={styles.summaryValue} numberOfLines={2}>
        {value}
      </Value>
    </View>
  );
}

/** Per-file and total progress of a transfer (either role), with the current speed. */
export function TransferProgress({
  progress,
  bytesPerSecond,
  verb,
}: {
  progress: P2pProgress | null;
  bytesPerSecond: number;
  /** `sent` or `received`: the word in "12 of 100 received". */
  verb: 'sent' | 'received';
}) {
  const { t } = useTranslation('share');
  const total = progress?.itemsTotal ?? 0;
  const done = progress?.itemsDone ?? 0;
  const fraction = progress ? p2pProgressFraction(progress) : 0;
  const current = progress?.current ?? null;
  return (
    <View style={styles.progress}>
      <View style={styles.progressTop}>
        <Text style={styles.progressTitle}>
          {t(verb === 'sent' ? 'progress.sent' : 'progress.received', {
            done: formatNumber(done),
            total: formatNumber(total),
          })}
        </Text>
        <MonoText style={styles.sub}>{Math.round(fraction * 100)}%</MonoText>
      </View>
      <ProgressBar fraction={fraction} />
      <View style={styles.progressTop}>
        <Text style={styles.sub} numberOfLines={1}>
          {current
            ? t('progress.current', {
                percent: Math.round(p2pCurrentFraction(current) * 100),
                size: formatBytes(current.bytes),
              })
            : t('progress.idle')}
        </Text>
        <MonoText style={styles.sub}>
          {bytesPerSecond > 0 ? formatRate(bytesPerSecond) : ''}
        </MonoText>
      </View>
      {current ? <ProgressBar fraction={p2pCurrentFraction(current)} thin /> : null}
      {progress && progress.itemsFailed > 0 ? (
        <Notice tone="warn">
          {tCount(t, 'progress.failed', progress.itemsFailed, {
            n: formatNumber(progress.itemsFailed),
          })}
        </Notice>
      ) : null}
    </View>
  );
}

/** Seconds left until a join request expires, ticking once a second. */
function useCountdown(request: JoinRequest): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((request.receivedAt + P2P_JOIN_APPROVAL_TIMEOUT_MS - now) / 1000));
}

/**
 * The approval sheet for a code-path join request: the device name and the six digits, which
 * must match the other phone's screen. 允许 sends the session key; 拒绝 (or closing) refuses.
 */
export function ApprovalSheet({ request }: { request: JoinRequest }) {
  const { t } = useTranslation('share');
  const seconds = useCountdown(request);
  return (
    <Modal transparent animationType="fade" onRequestClose={() => void answerJoin(false)}>
      <Pressable
        accessibilityLabel={t('approval.deny')}
        style={styles.scrim}
        onPress={() => void answerJoin(false)}
      />
      <View style={styles.sheet} accessibilityViewIsModal>
        <Text style={text.cardTitle}>{t('approval.title')}</Text>
        <View style={styles.device}>
          <Ionicons name="phone-portrait-outline" size={22} color={colors.ink} />
          <Text style={styles.deviceName} numberOfLines={1}>
            {request.deviceName}
          </Text>
        </View>
        <Text style={text.small}>{t('approval.compare')}</Text>
        <MonoText
          medium
          accessibilityLabel={t('approval.codeLabel', {
            code: request.verificationCode.split('').join(' '),
          })}
          style={styles.verification}
        >
          {formatVerificationCode(request.verificationCode)}
        </MonoText>
        <Text style={text.caption}>{t('approval.warning')}</Text>
        <Text style={[text.caption, { color: colors.muted }]}>
          {t('approval.expires', { seconds })}
        </Text>
        <View style={styles.actions}>
          <OutlineButton
            label={t('approval.deny')}
            onPress={() => void answerJoin(false)}
            style={{ flex: 1 }}
          />
          <PrimaryButton
            label={t('approval.allow')}
            onPress={() => void answerJoin(true)}
            style={{ flex: 1 }}
          />
        </View>
      </View>
    </Modal>
  );
}

/** Shows the approval sheet while the sender's store holds a request. */
export function SenderApproval() {
  const request = useSender((s) => s.request);
  return request ? <ApprovalSheet request={request} /> : null;
}

/** The error that ended a session or a join, with what the user can do about it. */
export function ErrorText({ code }: { code: P2pErrorCode }) {
  const { t } = useTranslation('share');
  return <Text style={styles.errorText}>{t(errorKey(code))}</Text>;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 4 },
  qrCard: { alignItems: 'center', gap: 14, padding: 20, borderRadius: radii.hero },
  cardHeading: { fontSize: 18, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sub: { fontSize: 13, color: colors.muted },
  qr: {
    padding: 4,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.tabBorder,
    backgroundColor: '#FFFFFF',
  },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  code: { fontSize: 20, letterSpacing: 1.6 },
  modeBox: {
    flexDirection: 'row',
    gap: 10,
    alignSelf: 'stretch',
    padding: 12,
    borderRadius: radii.control,
    backgroundColor: colors.surface2,
  },
  modeTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  modeBody: { fontSize: 12, lineHeight: 18, color: colors.inkSoft },
  summary: { paddingVertical: 4, paddingHorizontal: 14 },
  summaryRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  summaryLabel: { fontSize: 14, color: colors.muted },
  summaryValue: { flexShrink: 1, fontSize: 14, color: colors.ink, textAlign: 'right' },
  progress: { gap: 8 },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(19, 23, 20, 0.4)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 10,
    padding: spacing.gutter,
    paddingBottom: 28,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: colors.card,
  },
  device: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
  },
  deviceName: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  verification: { fontSize: 40, letterSpacing: 4, textAlign: 'center', paddingVertical: 4 },
  verifyCard: { gap: 12, padding: 16 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  errorText: { fontSize: 14, lineHeight: 22, color: colors.inkSoft, textAlign: 'center' },
});

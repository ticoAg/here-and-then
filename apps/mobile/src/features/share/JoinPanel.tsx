import Ionicons from '@expo/vector-icons/Ionicons';
import {
  decodeQrPayload,
  encodeQrPayload,
  formatVerificationCode,
  normalizeSessionCode,
  p2pJoinPath,
  type P2pQrPayload,
  type QrDecodeResult,
} from '@hereandthen/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  getQrCameraPermission,
  QrScannerView,
  requestQrCameraPermission,
  type QrCameraPermission,
} from '@/platform/qr-scanner';
import type { P2pErrorCode, P2pJoinPhase, P2pJoinResult } from '@/platform/p2p';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, fonts, radii, text } from '@/ui/theme';

import { canRetry, errorKey } from './errors';
import {
  confirmDialog,
  ensureP2pPermissions,
  openAppSettings,
  type PermissionOutcome,
} from './permissions';
import { cancelReceiver, joinShare, useReceiver, type JoinTarget } from './receiver-store';
import { transport } from './transport';
import { Segmented } from './ui';

type Tab = 'scan' | 'code';

type Problem =
  | { kind: 'code'; code: P2pErrorCode }
  | { kind: 'qr'; reason: 'not_p2p' | 'unsupported_version' | 'malformed' }
  | { kind: 'permission'; outcome: PermissionOutcome };

/** A hotspot link says which network it joins. */
function describeLink(payload: P2pQrPayload) {
  return payload.mode === 'hotspot' ? (payload.ssid ?? '') : null;
}

/**
 * The joining part of /share/join (and of the S6 tool's receiver): two tabs, 扫码 and 输入会话码,
 * and, while a join is running, what is going on, including the six digits to compare with the
 * sender's screen. `link` is a QR link that opened the screen: it is shown for confirmation
 * rather than followed, because a link in a message must not connect the phone to a hotspot by
 * itself. `onJoined` is called once the sender accepted.
 */
export function JoinPanel({
  initialTab = 'scan',
  link = null,
  onJoined,
}: {
  initialTab?: Tab;
  link?: QrDecodeResult | null;
  onJoined: (join: P2pJoinResult) => void;
}) {
  const { t } = useTranslation('share');
  const phase = useReceiver((s) => s.phase);
  const joinPhase = useReceiver((s) => s.joinPhase);
  const verification = useReceiver((s) => s.verificationCode);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [linkDismissed, setLinkDismissed] = useState(false);
  const joining = phase === 'joining';
  const supported = transport().isSupported();

  // Leaving while a join is running cancels it.
  useEffect(
    () => () => {
      if (useReceiver.getState().phase === 'joining') void cancelReceiver();
    },
    [],
  );

  const start = useCallback(
    async (target: JoinTarget) => {
      setProblem(null);
      const outcome = await ensureP2pPermissions('receiver', p2pJoinPath(target), async (missing) =>
        confirmDialog({
          title: t('permission.title'),
          message: missing.includes('nearbyWifiDevices')
            ? t('permission.nearbyMessageJoin')
            : t('permission.locationMessageJoin'),
          confirmLabel: t('permission.continue'),
          cancelLabel: t('common:cancel'),
        }),
      );
      if (outcome !== 'granted') {
        if (outcome !== 'declined') setProblem({ kind: 'permission', outcome });
        return;
      }
      const result = await joinShare(target);
      if (result.ok) onJoined(result.join);
      else if (result.code !== 'cancelled') setProblem({ kind: 'code', code: result.code });
    },
    [onJoined, t],
  );

  if (!supported) {
    return <Notice tone="warn">{t('join.unsupported')}</Notice>;
  }

  if (joining) {
    return <JoiningCard joinPhase={joinPhase} verification={verification} />;
  }

  const linkPayload = link && !linkDismissed ? link : null;
  if (linkPayload) {
    return (
      <LinkCard
        result={linkPayload}
        onJoin={(payload) => void start({ kind: 'qr', payload: encodeQrPayload(payload) })}
        onDismiss={() => setLinkDismissed(true)}
      />
    );
  }

  return (
    <View style={{ gap: 14 }}>
      <Segmented<Tab>
        label={t('join.tabs')}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setProblem(null);
        }}
        options={[
          { value: 'scan', label: t('join.scan') },
          { value: 'code', label: t('join.code') },
        ]}
      />
      {tab === 'scan' ? (
        <ScanTab
          onQr={(payload) => void start({ kind: 'qr', payload })}
          onBadQr={(reason) => setProblem({ kind: 'qr', reason })}
        />
      ) : (
        <CodeTab onCode={(code) => void start({ kind: 'code', code })} />
      )}
      {problem ? <ProblemNotice problem={problem} /> : null}
    </View>
  );
}

// ---- joining ----------------------------------------------------------------------------------

function JoiningCard({
  joinPhase,
  verification,
}: {
  joinPhase: P2pJoinPhase | null;
  verification: string | null;
}) {
  const { t } = useTranslation('share');
  return (
    <Card style={styles.joining}>
      <ActivityIndicator color={colors.ink} />
      <Text style={text.cardTitle}>{t(`join.phase.${joinPhase ?? 'joining'}`)}</Text>
      <Text style={[text.small, { textAlign: 'center' }]}>
        {t(`join.phaseBody.${joinPhase ?? 'joining'}`)}
      </Text>
      {verification ? (
        <View style={styles.verification}>
          <Text style={text.small}>{t('join.compare')}</Text>
          <MonoText
            medium
            accessibilityLabel={t('approval.codeLabel', { code: verification.split('').join(' ') })}
            style={styles.verificationCode}
          >
            {formatVerificationCode(verification)}
          </MonoText>
          <Text style={text.caption}>{t('join.compareHint')}</Text>
        </View>
      ) : null}
      <OutlineButton
        label={t('common:cancel')}
        onPress={() => void cancelReceiver()}
        style={{ alignSelf: 'stretch' }}
      />
    </Card>
  );
}

// ---- a link that opened the screen ------------------------------------------------------------

function LinkCard({
  result,
  onJoin,
  onDismiss,
}: {
  result: QrDecodeResult;
  onJoin: (payload: P2pQrPayload) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('share');
  if (!result.ok) {
    return (
      <Card style={styles.joining}>
        <Ionicons name="alert-circle-outline" size={28} color={colors.error} />
        <Text style={text.cardTitle}>{t('join.linkBad')}</Text>
        <Text style={[text.small, { textAlign: 'center' }]}>
          {t(result.reason === 'unsupported_version' ? 'join.qrVersion' : 'join.qrInvalid')}
        </Text>
        <OutlineButton
          label={t('join.scanInstead')}
          onPress={onDismiss}
          style={{ alignSelf: 'stretch' }}
        />
      </Card>
    );
  }
  const ssid = describeLink(result.payload);
  return (
    <Card style={styles.joining}>
      <Ionicons name="link-outline" size={28} color={colors.ink} />
      <Text style={text.cardTitle}>{t('join.linkTitle')}</Text>
      <Text style={[text.small, { textAlign: 'center' }]}>
        {ssid !== null ? t('join.linkHotspot', { ssid }) : t('join.linkLan')}
      </Text>
      <PrimaryButton
        label={t('join.linkJoin')}
        onPress={() => onJoin(result.payload)}
        style={{ alignSelf: 'stretch' }}
      />
      <OutlineButton
        label={t('common:cancel')}
        onPress={onDismiss}
        style={{ alignSelf: 'stretch' }}
      />
    </Card>
  );
}

// ---- 扫码 -------------------------------------------------------------------------------------

function ScanTab({
  onQr,
  onBadQr,
}: {
  onQr: (payload: string) => void;
  onBadQr: (reason: 'not_p2p' | 'unsupported_version' | 'malformed') => void;
}) {
  const { t } = useTranslation('share');
  const [permission, setPermission] = useState<QrCameraPermission | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const last = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    let alive = true;
    getQrCameraPermission().then(
      (p) => alive && setPermission(p),
      () => alive && setPermission('denied'),
    );
    return () => {
      alive = false;
    };
  }, []);

  const ask = async () => {
    try {
      setPermission(await requestQrCameraPermission());
    } catch {
      setPermission('denied');
    }
  };

  const onScan = (scanned: string) => {
    const now = Date.now();
    // The camera reports the same code many times a second; a bad one is mentioned once.
    if (last.current && last.current.text === scanned && now - last.current.at < 3000) return;
    last.current = { text: scanned, at: now };
    const decoded = decodeQrPayload(scanned);
    if (decoded.ok) onQr(scanned.trim());
    else onBadQr(decoded.reason);
  };

  if (permission === 'granted') {
    return (
      <View style={{ gap: 10 }}>
        <View style={styles.scanner}>
          <QrScannerView
            style={StyleSheet.absoluteFill}
            active
            onScan={onScan}
            onError={setCameraError}
          />
          <View pointerEvents="none" style={styles.frame}>
            <View style={[styles.corner, styles.tl]} />
            <View style={[styles.corner, styles.tr]} />
            <View style={[styles.corner, styles.bl]} />
            <View style={[styles.corner, styles.br]} />
          </View>
        </View>
        <Text style={[text.small, { textAlign: 'center' }]}>{t('join.scanHint')}</Text>
        {cameraError ? <Notice tone="error">{t('join.cameraError')}</Notice> : null}
      </View>
    );
  }

  return (
    <Card style={styles.joining}>
      <Ionicons name="camera-outline" size={28} color={colors.ink} />
      <Text style={text.cardTitle}>{t('join.cameraTitle')}</Text>
      <Text style={[text.small, { textAlign: 'center' }]}>{t('join.cameraBody')}</Text>
      {permission === null ? (
        <ActivityIndicator color={colors.ink} />
      ) : permission === 'blocked' ? (
        <>
          <Text style={[text.caption, { textAlign: 'center' }]}>{t('join.cameraBlocked')}</Text>
          <PrimaryButton
            label={t('common:openSettings')}
            onPress={openAppSettings}
            style={{ alignSelf: 'stretch' }}
          />
        </>
      ) : (
        <PrimaryButton
          label={t('join.cameraAllow')}
          onPress={() => void ask()}
          style={{ alignSelf: 'stretch' }}
        />
      )}
    </Card>
  );
}

// ---- 输入会话码 -------------------------------------------------------------------------------

/** Digits grouped as the sender shows them: `4827 1935`. */
function groupDigits(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
}

function CodeTab({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useTranslation('share');
  const [value, setValue] = useState('');
  const code = normalizeSessionCode(value);
  return (
    <View style={{ gap: 14 }}>
      <Card style={{ gap: 12 }}>
        <Text style={text.cardTitle}>{t('join.codeTitle')}</Text>
        <TextInput
          value={value}
          onChangeText={(v) => setValue(groupDigits(v))}
          accessibilityLabel={t('join.codeTitle')}
          placeholder="0000 0000"
          placeholderTextColor={colors.placeholder}
          keyboardType="number-pad"
          maxLength={9}
          autoComplete="off"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => code && onCode(code)}
          style={styles.codeInput}
        />
        <PrimaryButton
          label={t('join.codeJoin')}
          disabled={code === null}
          onPress={() => code && onCode(code)}
        />
      </Card>
      <Notice>{t('join.codeWifi')}</Notice>
    </View>
  );
}

// ---- problems ---------------------------------------------------------------------------------

function ProblemNotice({ problem }: { problem: Problem }) {
  const { t } = useTranslation('share');
  if (problem.kind === 'permission') {
    return problem.outcome === 'blocked' ? (
      <Notice
        tone="error"
        action={{ label: t('common:openSettings'), onPress: openAppSettings, filled: true }}
      >
        {t('permission.blocked')}
      </Notice>
    ) : (
      <Notice tone="warn">{t('permission.denied')}</Notice>
    );
  }
  if (problem.kind === 'qr') {
    return (
      <Notice tone="warn">
        {t(
          problem.reason === 'not_p2p'
            ? 'join.qrNotShare'
            : problem.reason === 'unsupported_version'
              ? 'join.qrVersion'
              : 'join.qrInvalid',
        )}
      </Notice>
    );
  }
  return (
    <Notice tone="error">
      {t(errorKey(problem.code))}
      {canRetry(problem.code) ? ` ${t('join.tryAgain')}` : ''}
    </Notice>
  );
}

const CORNER = 28;
const styles = StyleSheet.create({
  joining: { alignItems: 'center', gap: 12, padding: 20 },
  verification: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: 6,
    padding: 14,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
  },
  verificationCode: { fontSize: 36, letterSpacing: 4 },
  scanner: {
    height: 340,
    borderRadius: radii.hero,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  frame: { ...StyleSheet.absoluteFill, margin: 48 },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: '#FFFFFF' },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 8 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 8 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 8 },
  br: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 8,
  },
  codeInput: {
    height: 64,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
    textAlign: 'center',
    fontSize: 30,
    letterSpacing: 4,
    fontFamily: fonts.monoMedium,
    color: colors.ink,
  },
});

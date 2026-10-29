import Ionicons from '@expo/vector-icons/Ionicons';
import { formatBytes } from '@hereandthen/core';
import { router, usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { Notice } from '@/ui/Notice';
import { colors, spacing, text } from '@/ui/theme';

import { errorKey } from './errors';
import { confirmDialog } from './permissions';
import {
  cancelReceiver,
  confirmVerification,
  downloadShare,
  receiverBusy,
  rejectVerification,
  resetReceiver,
  retryDownload,
  useReceiver,
} from './receiver-store';
import { ReceiverVerifyCard, TransferProgress } from './SessionParts';
import { EmptyState, ScreenHeader } from './ui';

/**
 * The receiver's progress after the sender accepted: files arriving with total and per-file
 * progress, 取消, and the ending (all received, some failed, cancelled, the sender ended it).
 * Every file that arrives is already in 收到的共享, so a cut transfer loses nothing and 重试
 * continues with what is missing.
 */
export function ReceiveScreen() {
  const { t } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const r = useReceiver();
  const [allowLeave, setAllowLeave] = useState(false);

  // Joined: start pulling the files.
  useEffect(() => {
    if (useReceiver.getState().phase === 'joined') void downloadShare();
  }, []);

  // Leaving while files are coming (or while the code check waits for an answer) asks first, and cancels.
  const disablePrevention = usePreventRemove(
    (receiverBusy(r.phase) || r.awaitingConfirm) && !allowLeave,
    ({ repeat }) => {
      void confirmDialog({
        title: t('receive.cancelTitle'),
        message: t('receive.cancelMessage'),
        confirmLabel: t('receive.cancelConfirm'),
        cancelLabel: t('receive.keep'),
        destructive: true,
      }).then(async (yes) => {
        if (!yes) return;
        setAllowLeave(true);
        await cancelReceiver();
        repeat();
      });
    },
  );

  const leave = () => {
    setAllowLeave(true);
    disablePrevention();
  };

  const sessionId = r.join?.sessionId ?? null;
  const done = r.phase === 'done';
  const partial = r.phase === 'partial';
  const stored = r.stored;

  const finish = () => {
    leave();
    if (sessionId && stored > 0) router.replace(routes.receivedShare(sessionId));
    else router.replace(routes.sharesReceived);
  };

  const retry = async () => {
    const ok = await retryDownload();
    if (!ok) router.replace(routes.shareJoin('code'));
  };

  // The digits did not match: somebody may be in the middle. Nothing was downloaded; start over.
  const mismatch = async () => {
    await rejectVerification();
    leave();
    router.replace(routes.shareJoin('code'));
  };

  const goHome = async () => {
    // While files are coming, going back is caught by the prompt above.
    if (!receiverBusy(useReceiver.getState().phase)) {
      leave();
      // Leaving without answering the code check leaves the session (the sender sees us go).
      if (useReceiver.getState().awaitingConfirm) await rejectVerification();
      resetReceiver();
    }
    if (router.canGoBack()) router.back();
    else router.replace(routes.map);
  };

  if (r.phase === 'idle' || (!r.join && r.phase !== 'failed')) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title={t('receive.title')} />
        <EmptyState icon="download-outline" title={t('receive.none')} body={t('receive.noneBody')}>
          <PrimaryButton
            label={t('home.join')}
            onPress={() => router.replace(routes.shareJoin())}
            style={{ alignSelf: 'stretch' }}
          />
        </EmptyState>
      </View>
    );
  }

  const title = r.join ? t('receive.from', { name: r.join.senderName }) : t('receive.title');

  return (
    <View style={styles.screen}>
      <ScreenHeader title={t('receive.title')} onBack={() => void goHome()} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Card style={styles.card}>
          <View style={styles.titleRow}>
            <View style={styles.badge}>
              <Ionicons
                name={
                  done
                    ? 'checkmark'
                    : partial || r.phase === 'failed' || r.phase === 'senderEnded'
                      ? 'alert'
                      : r.phase === 'cancelled'
                        ? 'close'
                        : 'download-outline'
                }
                size={20}
                color={colors.onInk}
              />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={text.cardTitle}>{title}</Text>
              <Text style={text.small}>
                {r.awaitingConfirm
                  ? t('receive.status.verify')
                  : statusText(t, r.phase, r.stored, r.failed.length)}
              </Text>
            </View>
          </View>

          {r.awaitingConfirm ? null : r.phase === 'downloading' || r.phase === 'joined' ? (
            <TransferProgress
              progress={r.progress}
              bytesPerSecond={r.bytesPerSecond}
              verb="received"
            />
          ) : null}

          {done || partial ? (
            <Text style={text.small}>
              {tCount(t, 'receive.summary', stored, {
                n: formatNumber(stored),
                size: formatBytes(r.progress?.bytesDone ?? 0),
              })}
            </Text>
          ) : null}

          {r.error && r.phase !== 'cancelled' ? (
            <Notice tone="error">{t(errorKey(r.error))}</Notice>
          ) : null}
          {partial ? (
            <Notice tone="warn">
              {tCount(t, 'receive.partial', r.failed.length, { n: formatNumber(r.failed.length) })}
            </Notice>
          ) : null}
          {r.join && !r.join.metadata ? <Notice>{t('receive.noMetadata')}</Notice> : null}
        </Card>

        {r.awaitingConfirm && r.join ? (
          <ReceiverVerifyCard
            code={r.verificationCode}
            senderName={r.join.senderName}
            onMatch={() => void confirmVerification()}
            onMismatch={() => void mismatch()}
          />
        ) : null}

        <Notice>{t('receive.localOnly')}</Notice>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        {r.phase === 'downloading' || r.phase === 'joined' ? (
          <OutlineButton label={t('common:cancel')} onPress={() => void cancelReceiver()} />
        ) : (
          <>
            {done ? (
              <PrimaryButton label={t('receive.view')} onPress={finish} />
            ) : (
              <>
                {r.join ? (
                  <PrimaryButton
                    label={partial ? t('receive.retryFailed') : t('common:retry')}
                    onPress={() => void retry()}
                  />
                ) : (
                  <PrimaryButton
                    label={t('home.join')}
                    onPress={() => router.replace(routes.shareJoin())}
                  />
                )}
                {stored > 0 ? (
                  <OutlineButton label={t('receive.viewReceived')} onPress={finish} />
                ) : null}
              </>
            )}
          </>
        )}
      </View>
    </View>
  );
}

function statusText(
  t: (key: string, values?: Record<string, unknown>) => string,
  phase: ReturnType<typeof useReceiver.getState>['phase'],
  stored: number,
  failed: number,
): string {
  switch (phase) {
    case 'downloading':
    case 'joined':
      return t('receive.status.downloading');
    case 'done':
      return t('receive.status.done');
    case 'partial':
      return t('receive.status.partial', { stored, failed });
    case 'cancelled':
      return t('receive.status.cancelled', { stored });
    case 'senderEnded':
      return t('receive.status.senderEnded', { stored });
    case 'failed':
      return t('receive.status.failed', { stored });
    default:
      return '';
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, paddingBottom: 20, gap: 14 },
  card: { gap: 14, padding: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    gap: 8,
    paddingHorizontal: spacing.gutter,
    paddingTop: 8,
    backgroundColor: colors.ground,
  },
});

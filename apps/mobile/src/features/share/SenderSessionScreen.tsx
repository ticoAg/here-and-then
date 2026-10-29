import { formatBytes } from '@hereandthen/core';
import { router, usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { Notice } from '@/ui/Notice';
import { colors, spacing, text } from '@/ui/theme';

import { canRetry, errorKey, needsSettings } from './errors';
import { confirmDialog, openAppSettings } from './permissions';
import {
  clearSenderNotice,
  endSender,
  resetSender,
  restartSender,
  senderActive,
  useSender,
} from './sender-store';
import {
  SenderApproval,
  SessionQrCard,
  SessionSummaryCard,
  TransferProgress,
  useScopeText,
} from './SessionParts';
import { EmptyState, ScreenHeader } from './ui';

/** How many session screens are mounted (see the cleanup of the effect below). */
let openScreens = 0;

/**
 * The sender's session (prototype 10, "created" state): 等待对方加入 with the QR and the code,
 * then the connected phone with per-file and total progress, then the end. 结束会话 asks first
 * while someone is connected. Leaving the screen ends the session (decision 6 of 7.5); the app
 * going to the background does not.
 */
export function SenderSessionScreen() {
  const { t } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const s = useSender();
  const scopeText = useScopeText(s.plan?.scope ?? null);

  const [allowLeave, setAllowLeave] = useState(false);
  const needsConfirm =
    s.phase === 'pairing' || s.phase === 'connected' || s.phase === 'transferring';
  const confirmEnd = () =>
    confirmDialog({
      title: t('end.confirmTitle'),
      message: t('end.confirmMessage'),
      confirmLabel: t('end.confirm'),
      cancelLabel: t('end.keep'),
      destructive: true,
    });

  // Leaving ends the session. While a phone is connected the user is asked first (the system
  // back button and the swipe included); in the other states the unmount below ends it.
  const disablePrevention = usePreventRemove(needsConfirm && !allowLeave, ({ repeat }) => {
    void confirmEnd().then(async (yes) => {
      if (!yes) return;
      setAllowLeave(true);
      await endSender();
      repeat();
    });
  });

  // The session never outlives the screen. The check is deferred by a tick so that a screen that
  // is rebuilt at once (development strict mode, a re-parenting) does not end its own session.
  useEffect(() => {
    openScreens++;
    return () => {
      openScreens--;
      setTimeout(() => {
        if (openScreens === 0) void endSender().then(() => resetSender());
      }, 0);
    };
  }, []);

  const endAndLeave = async () => {
    if (needsConfirm && !(await confirmEnd())) return;
    setAllowLeave(true);
    disablePrevention();
    await endSender();
    if (router.canGoBack()) router.back();
    else router.replace(routes.map);
  };

  const total = s.plan?.total ?? 0;
  const connected = s.phase === 'connected' || s.phase === 'transferring' || s.phase === 'done';
  const title = s.phase === 'idle' ? t('create.title') : t('session.title');

  return (
    <View style={styles.screen}>
      <ScreenHeader title={title} onBack={() => void endAndLeave()} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {s.phase === 'idle' || !s.plan ? (
          <EmptyState
            icon="share-social-outline"
            title={t('session.none')}
            body={t('session.noneBody')}
          >
            <PrimaryButton
              label={t('session.newShare')}
              onPress={() => router.replace(routes.shareNew())}
              style={{ alignSelf: 'stretch' }}
            />
          </EmptyState>
        ) : (
          <>
            {s.phase === 'starting' || (senderActive(s.phase) && !s.info) ? (
              <Card style={styles.starting}>
                <ActivityIndicator color={colors.ink} />
                <Text style={text.cardTitle}>{t('session.starting')}</Text>
                <Text style={[text.small, { textAlign: 'center' }]}>
                  {t('session.startingBody')}
                </Text>
              </Card>
            ) : null}

            {s.info && (s.phase === 'waiting' || s.phase === 'pairing') ? (
              <>
                {s.info.fallbackReason ? (
                  <Notice tone="warn">
                    {t('session.fellBack', {
                      reason: t(`session.reason.${s.info.fallbackReason}`, {
                        defaultValue: t('session.reason.other'),
                      }),
                    })}
                  </Notice>
                ) : null}
                <SessionQrCard info={s.info} />
              </>
            ) : null}

            {connected ? (
              <Card style={styles.connected}>
                <View style={{ gap: 2 }}>
                  <Text style={text.cardTitle}>
                    {s.phase === 'done'
                      ? t('session.done')
                      : t('session.connectedTo', { name: s.peerName ?? t('session.receiver') })}
                  </Text>
                  <Text style={text.small}>
                    {s.phase === 'done'
                      ? tCount(t, 'session.doneBody', s.progress?.itemsDone ?? total, {
                          n: formatNumber(s.progress?.itemsDone ?? total),
                          size: formatBytes(s.progress?.bytesDone ?? 0),
                        })
                      : s.peerLost
                        ? t('session.peerLost')
                        : t('session.sending')}
                  </Text>
                </View>
                <TransferProgress
                  progress={s.progress}
                  bytesPerSecond={s.bytesPerSecond}
                  verb="sent"
                />
              </Card>
            ) : null}

            {s.phase === 'error' && s.error ? (
              <Card style={styles.errorCard}>
                <Text style={text.cardTitle}>{t('session.failed')}</Text>
                <Text style={[text.body, { color: colors.inkSoft }]}>{t(errorKey(s.error))}</Text>
                {needsSettings(s.error) ? (
                  <PrimaryButton label={t('common:openSettings')} onPress={openAppSettings} />
                ) : canRetry(s.error) ? (
                  <PrimaryButton label={t('common:retry')} onPress={() => void restartSender()} />
                ) : null}
              </Card>
            ) : null}

            {s.phase === 'ended' ? (
              <Card style={styles.errorCard}>
                <Text style={text.cardTitle}>{t('session.ended')}</Text>
                <Text style={[text.body, { color: colors.inkSoft }]}>
                  {t(s.endReason === 'idle' ? 'session.endedIdle' : 'session.endedBody')}
                </Text>
              </Card>
            ) : null}

            {s.notice ? (
              <Notice
                tone="warn"
                action={{ label: t('session.dismiss'), onPress: clearSenderNotice }}
              >
                {t(errorKey(s.notice))}
              </Notice>
            ) : null}

            <SessionSummaryCard
              scopeText={scopeText}
              total={total}
              quality={s.plan.quality}
              metadata={s.plan.metadata}
            />
            {s.plan.metadata && s.plan.zoneStripped > 0 ? (
              <Notice>
                {tCount(t, 'create.note.zone', s.plan.zoneStripped, {
                  n: formatNumber(s.plan.zoneStripped),
                })}
              </Notice>
            ) : null}
          </>
        )}
      </ScrollView>

      {s.plan && s.phase !== 'idle' ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
          {s.phase === 'ended' || s.phase === 'error' ? (
            <OutlineButton label={t('common:back')} onPress={() => void endAndLeave()} />
          ) : (
            <OutlineButton label={t('end.button')} onPress={() => void endAndLeave()} />
          )}
        </View>
      ) : null}

      <SenderApproval />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, paddingBottom: 20, gap: 14 },
  starting: { alignItems: 'center', gap: 10, paddingVertical: 28 },
  connected: { gap: 14, padding: 16 },
  errorCard: { gap: 10, padding: 16 },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 8, backgroundColor: colors.ground },
});

import { router } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { parseShareJoinParams } from '@/navigation/routes';
import { routes } from '@/navigation/routes';
import { Notice } from '@/ui/Notice';
import { colors, spacing } from '@/ui/theme';

import { JoinPanel } from './JoinPanel';
import { receiverBusy, resetReceiver, useReceiver } from './receiver-store';
import { ScreenHeader } from './ui';

type Params = ReturnType<typeof parseShareJoinParams>;

/**
 * 加入共享: scan the sender's QR, or type the 8-digit code (same Wi-Fi only). The phone's camera
 * app opens a `hereandthen://share/join?...` link on this screen too. When the sender accepts,
 * /share/receive takes over.
 */
export function JoinScreen({ params }: { params: Params }) {
  const { t } = useTranslation('share');
  const phase = useReceiver((s) => s.phase);

  // A finished or failed share from earlier is forgotten; one in progress is kept and offered.
  useEffect(() => {
    const current = useReceiver.getState().phase;
    if (!receiverBusy(current) && current !== 'joined') resetReceiver();
  }, []);

  const running = phase === 'downloading' || phase === 'joined';

  return (
    <View style={styles.screen}>
      <ScreenHeader title={t('join.title')} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {running ? (
          <Notice
            action={{
              label: t('join.openReceiving'),
              onPress: () => router.replace(routes.shareReceive()),
              filled: true,
            }}
          >
            {t('join.running')}
          </Notice>
        ) : (
          <JoinPanel
            initialTab={params.tab}
            link={params.link}
            onJoined={(join) => router.replace(routes.shareReceive(join.sessionId))}
          />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, paddingBottom: 24, gap: 14 },
});

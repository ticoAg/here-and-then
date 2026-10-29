import Ionicons from '@expo/vector-icons/Ionicons';
import { formatBytes } from '@hereandthen/core';
import { receivedPhotosQuery, receivedSessionsQuery, type ReceivedPhotoRow } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { ReceivedImage } from './ReceivedImage';
import { deleteReceivedOrphans } from './received-repo';
import { receiverBusy, useReceiver } from './receiver-store';
import { EmptyState, ScreenHeader } from './ui';

const STRIP = 3;

/** 收到的共享: the shares kept in the app, newest first, with who sent them and when. */
export function ReceivedSharesScreen() {
  const { t, i18n } = useTranslation('share');
  const { data: sessions } = useLiveQuery(receivedSessionsQuery(db));
  const { data: photos } = useLiveQuery(receivedPhotosQuery(db));

  // Files that no row points to (a receive cut off by a crash, a `.part` of a download nobody
  // finished) are leftovers: they go when the list opens, unless a receive is running right now.
  useEffect(() => {
    const { phase, join } = useReceiver.getState();
    if (receiverBusy(phase)) return;
    try {
      deleteReceivedOrphans(join?.sessionId ?? null);
    } catch {
      // A leftover that cannot be removed now is removed the next time.
    }
  }, []);

  // The first few photos of each share, for the thumbnails on its row.
  const strips = useMemo(() => {
    const map = new Map<string, ReceivedPhotoRow[]>();
    for (const p of photos) {
      const list = map.get(p.sessionId) ?? [];
      if (list.length < STRIP) list.push(p);
      map.set(p.sessionId, list);
    }
    return map;
  }, [photos]);

  return (
    <View style={styles.screen}>
      <ScreenHeader title={t('received.title')} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {sessions.length === 0 ? (
          <EmptyState
            icon="download-outline"
            title={t('received.empty')}
            body={t('received.emptyBody')}
          >
            <PrimaryButton
              label={t('home.join')}
              onPress={() => router.push(routes.shareJoin())}
              style={{ alignSelf: 'stretch' }}
            />
          </EmptyState>
        ) : (
          <>
            {sessions.map((s) => (
              <Pressable
                key={s.sessionId}
                accessibilityRole="button"
                onPress={() => router.push(routes.receivedShare(s.sessionId))}
                style={({ pressed }) => pressed && { opacity: 0.8 }}
              >
                <Card style={styles.row}>
                  <View style={styles.strip}>
                    {(strips.get(s.sessionId) ?? []).map((p) => (
                      <View key={p.id} style={styles.thumb}>
                        <ReceivedImage photo={p} style={StyleSheet.absoluteFill} />
                      </View>
                    ))}
                  </View>
                  <View style={styles.rowText}>
                    <Text style={text.cardTitle} numberOfLines={1}>
                      {t('received.from', { name: s.senderName })}
                    </Text>
                    <MonoText style={text.caption}>
                      {[
                        new Date(s.receivedAt).toLocaleDateString(i18n.language),
                        tCount(t, 'summary.count', s.photoCount, { n: formatNumber(s.photoCount) }),
                        formatBytes(s.bytes),
                      ].join(' · ')}
                    </MonoText>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                </Card>
              </Pressable>
            ))}
            <Notice>{t('received.localOnly')}</Notice>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, paddingBottom: 24, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  strip: { flexDirection: 'row', gap: 3, width: 3 * 40 + 6 },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: radii.chip,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  rowText: { flex: 1, gap: 4 },
});

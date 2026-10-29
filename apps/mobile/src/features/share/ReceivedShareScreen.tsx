import Ionicons from '@expo/vector-icons/Ionicons';
import { formatBytes } from '@hereandthen/core';
import { receivedPhotosOfSessionQuery } from '@hereandthen/db';
import { FlashList } from '@shopify/flash-list';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { confirmDialog } from './permissions';
import { ReceivedImage } from './ReceivedImage';
import { deleteShare } from './received-repo';
import { EmptyState, goBack, ScreenHeader } from './ui';

const COLUMNS = 3;
const GAP = 3;

/** One received share: who sent it, when, and the photos in the order they were taken. */
export function ReceivedShareScreen({ sessionId }: { sessionId: string }) {
  const { t, i18n } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const size = Math.floor((width - 2 * spacing.gutter - GAP * (COLUMNS - 1)) / COLUMNS);
  const { data: photos } = useLiveQuery(receivedPhotosOfSessionQuery(db, sessionId), [sessionId]);

  const first = photos[0];
  const bytes = photos.reduce((n, p) => n + p.bytes, 0);
  const withMetadata = photos.some((p) => p.lat !== null || p.headingDeg !== null);
  const saved = photos.filter((p) => p.savedToLibraryAt !== null).length;

  const remove = async () => {
    const yes = await confirmDialog({
      title: t('received.deleteShareTitle'),
      message: t('received.deleteShareMessage', { n: photos.length }),
      confirmLabel: t('received.delete'),
      cancelLabel: t('common:cancel'),
      destructive: true,
    });
    if (!yes) return;
    deleteShare(sessionId);
    goBack(routes.sharesReceived);
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={first ? t('received.from', { name: first.senderName }) : t('received.title')}
        right={
          photos.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('received.deleteShare')}
              onPress={() => void remove()}
              hitSlop={8}
            >
              <Ionicons name="trash-outline" size={22} color={colors.ink} />
            </Pressable>
          ) : undefined
        }
      />
      {photos.length === 0 ? (
        <EmptyState icon="images-outline" title={t('received.shareGone')} />
      ) : (
        <FlashList
          data={photos}
          numColumns={COLUMNS}
          keyExtractor={(p) => p.id}
          ListHeaderComponent={
            <View style={styles.summary}>
              <MonoText style={text.small}>
                {[
                  new Date(first?.receivedAt ?? 0).toLocaleDateString(i18n.language),
                  tCount(t, 'summary.count', photos.length, { n: formatNumber(photos.length) }),
                  formatBytes(bytes),
                ].join(' · ')}
              </MonoText>
              {!withMetadata ? <Notice>{t('received.noMetadata')}</Notice> : null}
              {saved > 0 ? (
                <Text style={text.caption}>
                  {tCount(t, 'received.savedCount', saved, { n: formatNumber(saved) })}
                </Text>
              ) : null}
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={item.originalName ?? t('received.photo')}
                onPress={() => router.push(routes.receivedPhoto(item.id))}
                style={[styles.tile, { width: size, height: size }]}
              >
                <ReceivedImage photo={item} style={StyleSheet.absoluteFill} />
              </Pressable>
            </View>
          )}
          contentContainerStyle={{
            paddingHorizontal: spacing.gutter,
            paddingBottom: insets.bottom + 24,
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  summary: { gap: 8, paddingBottom: 12 },
  cell: { paddingBottom: GAP, alignItems: 'center' },
  tile: { borderRadius: radii.chip, overflow: 'hidden', backgroundColor: colors.surface2 },
});

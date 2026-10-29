import Ionicons from '@expo/vector-icons/Ionicons';
import { formatBytes } from '@hereandthen/core';
import { receivedPhotoQuery } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { formatCaptureDate } from '@/features/photo/format';
import { routes } from '@/navigation/routes';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing } from '@/ui/theme';

import { codeOf, errorKey } from './errors';
import { confirmDialog } from './permissions';
import { ReceivedImage } from './ReceivedImage';
import { deleteReceived, saveToLibrary } from './received-repo';
import { EmptyState, goBack, InfoRow, ScreenHeader } from './ui';

/**
 * One received photo: the image, who sent it and what the sender chose to send with it (position
 * and heading only if they were sent), 保存到相册 and 删除. The photo is not in the photo index:
 * it has no page of the library, no Cloud and no public sharing. Saving it to the system photo
 * library is the receiver's explicit choice and is confirmed first, because that copy is an
 * ordinary library photo that the next scan indexes (decision 1 of 7.5).
 */
export function ReceivedPhotoScreen({ id }: { id: string }) {
  const { t, i18n } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { data } = useLiveQuery(receivedPhotoQuery(db, id), [id]);
  const photo = data[0];
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (!photo) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title={t('received.photo')} onBack={() => goBack(routes.sharesReceived)} />
        <EmptyState icon="image-outline" title={t('received.photoGone')} />
      </View>
    );
  }

  const imageHeight = Math.min(
    Math.round((width - 2 * spacing.gutter) * (photo.height / Math.max(1, photo.width))),
    520,
  );
  const hasPosition = photo.lat !== null && photo.lng !== null;
  const hasHeading = photo.headingDeg !== null;

  const save = async () => {
    if (busy) return;
    const yes = await confirmDialog({
      title: t('received.saveTitle'),
      message: t('received.saveMessage'),
      confirmLabel: t('received.save'),
      cancelLabel: t('common:cancel'),
    });
    if (!yes) return;
    setBusy(true);
    setSaveError(null);
    try {
      await saveToLibrary(photo);
    } catch (error) {
      setSaveError(t(errorKey(codeOf(error))));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const yes = await confirmDialog({
      title: t('received.deletePhotoTitle'),
      message: t('received.deletePhotoMessage'),
      confirmLabel: t('received.delete'),
      cancelLabel: t('common:cancel'),
      destructive: true,
    });
    if (!yes) return;
    deleteReceived([photo.id]);
    goBack(routes.receivedShare(photo.sessionId));
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={t('received.photo')}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('received.delete')}
            onPress={() => void remove()}
            hitSlop={8}
          >
            <Ionicons name="trash-outline" size={22} color={colors.ink} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.image, { height: imageHeight }]}>
          <ReceivedImage
            photo={photo}
            contentFit="contain"
            style={StyleSheet.absoluteFill}
            accessibilityLabel={photo.originalName ?? t('received.photo')}
          />
        </View>

        <Card style={styles.info}>
          <InfoRow label={t('received.sender')} value={photo.senderName} />
          <InfoRow
            label={t('received.receivedAt')}
            value={new Date(photo.receivedAt).toLocaleDateString(i18n.language)}
          />
          {photo.takenAt !== null ? (
            <InfoRow
              label={t('received.takenAt')}
              value={formatCaptureDate(photo.takenAt, photo.takenOffsetMin, i18n.language)}
            />
          ) : null}
          <InfoRow label={t('received.size')} value={`${photo.width} × ${photo.height}`} mono />
          <InfoRow label={t('received.bytes')} value={formatBytes(photo.bytes)} mono />
          {hasPosition ? (
            <InfoRow
              label={t('received.position')}
              value={`${photo.lat!.toFixed(5)}, ${photo.lng!.toFixed(5)}`}
              mono
            />
          ) : null}
          {hasHeading ? (
            <InfoRow
              label={t('received.heading')}
              value={`${Math.round(photo.headingDeg!)}°`}
              mono
            />
          ) : null}
          {!hasPosition && !hasHeading ? (
            <InfoRow label={t('received.position')} value={t('received.noMetadataShort')} />
          ) : null}
          <InfoRow
            label={t('received.library')}
            value={
              photo.savedToLibraryAt !== null
                ? t('received.savedOn', {
                    date: new Date(photo.savedToLibraryAt).toLocaleDateString(i18n.language),
                  })
                : t('received.notSaved')
            }
            last
          />
        </Card>

        <Notice>{t('received.localOnly')}</Notice>
        {saveError ? <Notice tone="error">{saveError}</Notice> : null}

        <View style={styles.actions}>
          <PrimaryButton
            label={photo.savedToLibraryAt !== null ? t('received.saveAgain') : t('received.save')}
            onPress={() => void save()}
            disabled={busy}
          />
          <OutlineButton label={t('received.delete')} onPress={() => void remove()} />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, gap: 14 },
  image: { borderRadius: radii.card, overflow: 'hidden', backgroundColor: colors.ink },
  info: { paddingVertical: 4, paddingHorizontal: 14 },
  actions: { gap: 10 },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import {
  initialPublicOptions,
  previewPublish,
  publishOutcome,
  type PublicOptions,
} from '@hereandthen/core';
import { changeOwnStorage, listPrivacyZonesQuery, toPrivacyZone } from '@hereandthen/db';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { getAccount, requestSignIn } from '@/features/account/account-store';
import { useThumbnail } from '@/features/gallery/thumbnails';
import { useSettings } from '@/features/sources/settings-store';
import { tCount } from '@/i18n/count';
import { dropSelection, peekSelection } from '@/navigation/selection-handoff';
import { appConfig } from '@/platform/app-config';
import type { PhotoRef } from '@/platform/media-index';
import { PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { OptionList, OptionRow, OptionSwitch, SegmentedControl } from './controls';
import { notify } from './notify';
import { outcomeMessage } from './outcome-text';
import { loadNamedZones, loadPublishSelection } from './publish-data';

/** Thumbnails shown above the options; with more photos the sixth cell reads `+N`. */
const MAX_THUMBS = 5;

/**
 * 14 公开确认. Publishing always goes through this page: the user decides, per publish, what the
 * public sees of the photos (location precision, heading, time precision, device, display size).
 * The choices are written to the photos by `changeStorage` (target `cloudPublic`); the Worker
 * applies them. Photos inside a privacy zone are skipped and counted out of the button.
 *
 * `requestId` is a selection from `navigation/selection-handoff` (one photo or many).
 */
export function PublishScreen({ requestId }: { requestId: string }) {
  const { t } = useTranslation('publish');
  const insets = useSafeAreaInsets();
  const settings = useSettings();

  // The ids stay in the hand-off store while this screen is up (so a rebuilt screen finds them)
  // and are dropped when it goes away.
  const [ids] = useState(() => peekSelection(requestId));
  useEffect(() => () => dropSelection(requestId), [requestId]);

  const selection = useMemo(
    () => (ids && ids.length > 0 ? loadPublishSelection(ids) : null),
    [ids],
  );
  const zones = useMemo(() => loadNamedZones(), []);
  const [options, setOptions] = useState<PublicOptions>(() => initialPublicOptions(settings));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const preview = useMemo(
    () =>
      selection
        ? previewPublish({
            photos: selection.photos,
            zones,
            newReplicaQuality: settings.cloudReplicaQuality,
          })
        : null,
    [selection, zones, settings.cloudReplicaQuality],
  );

  const close = () => router.back();
  const set = <K extends keyof PublicOptions>(key: K, value: PublicOptions[K]) =>
    setOptions((o) => ({ ...o, [key]: value }));

  if (!selection || !preview || selection.photos.length === 0) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <CloseButton label={t('close')} onPress={close} />
        <View style={styles.empty}>
          <Text style={styles.title}>{t('empty.title')}</Text>
          <Text style={text.body}>{t('empty.body')}</Text>
          <PrimaryButton label={t('close')} onPress={close} style={styles.emptyButton} />
        </View>
      </View>
    );
  }

  const submit = async () => {
    if (busy || preview.publishable === 0) return;
    setBusy(true);
    setFailed(false);
    try {
      // The first Cloud action asks for an account; backing out keeps everything as it was.
      if (!(await requestSignIn('publish'))) return;
      // Only photos without an owner or of this account: the engine never pushes the others.
      const { plan, foreign } = db.transaction((tx) =>
        changeOwnStorage(tx, {
          ids: selection.photos.map((p) => p.id),
          target: 'cloudPublic',
          zones: listPrivacyZonesQuery(tx).all().map(toPrivacyZone),
          publicOptions: options,
          replicaQuality: settings.cloudReplicaQuality,
          now: Date.now(),
          ownerId: getAccount().user?.userId ?? null,
        }),
      );
      const message = outcomeMessage(
        t,
        publishOutcome(plan.summary),
        selection.otherAccount + foreign,
      );
      router.back();
      notify(message);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const shown = selection.refs.slice(0, MAX_THUMBS);
  const more = selection.refs.length - shown.length;
  const cloudMissing = !appConfig.features.cloud;
  const zoneNames = preview.skippedZoneNames.join(t('info.nameSeparator'));
  const note2048 =
    options.size === 'original' && preview.cappedBy2048Copy > 0 ? preview.cappedBy2048Copy : 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <CloseButton label={t('close')} onPress={close} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <View style={styles.titleBlock}>
          <Text style={styles.title} accessibilityRole="header">
            {t('title')}
          </Text>
          <Text style={styles.subtitle}>{t('subtitle')}</Text>
        </View>

        <View style={styles.thumbs}>
          {shown.map((ref, i) => (
            <Thumb key={`${ref.sourceKind}:${ref.sourceId}:${i}`} photo={ref} />
          ))}
          {more > 0 ? (
            <View style={[styles.thumb, styles.moreCell]}>
              <MonoText medium style={styles.moreText}>{`+${more}`}</MonoText>
            </View>
          ) : null}
        </View>

        <View style={styles.infoBox}>
          <InfoRow icon="cloud-outline">
            {preview.uploads > 0
              ? t('info.selectedWithLocal', { n: preview.selected, local: preview.uploads })
              : t('info.selected', { n: preview.selected })}
          </InfoRow>
          {preview.skipped > 0 ? (
            <InfoRow icon="home-outline">
              {tCount(t, 'info.zone', preview.skipped, { names: zoneNames })}
            </InfoRow>
          ) : null}
          {preview.alreadyPublic > 0 ? (
            <InfoRow icon="checkmark-circle-outline">
              {tCount(t, 'info.alreadyPublic', preview.alreadyPublic)}
            </InfoRow>
          ) : null}
          {preview.withoutPosition > 0 ? (
            <InfoRow icon="location-outline">
              {tCount(t, 'info.noPosition', preview.withoutPosition)}
            </InfoRow>
          ) : null}
          {selection.otherAccount > 0 ? (
            <InfoRow icon="person-outline">
              {tCount(t, 'info.otherAccount', selection.otherAccount)}
            </InfoRow>
          ) : null}
        </View>

        <OptionList>
          <OptionRow label={t('option.location')}>
            <SegmentedControl
              label={t('option.location')}
              value={options.location}
              onChange={(v) => set('location', v)}
              options={[
                { value: 'exact', label: t('option.locationExact') },
                { value: 'approx500m', label: t('option.locationApprox') },
              ]}
            />
          </OptionRow>
          <OptionRow label={t('option.heading')}>
            <OptionSwitch
              label={t('option.heading')}
              value={options.heading}
              onChange={(v) => set('heading', v)}
            />
          </OptionRow>
          <OptionRow label={t('option.time')}>
            <SegmentedControl
              label={t('option.time')}
              value={options.time}
              onChange={(v) => set('time', v)}
              options={[
                { value: 'minute', label: t('option.timeMinute') },
                { value: 'date', label: t('option.timeDate') },
              ]}
            />
          </OptionRow>
          <OptionRow label={t('option.device')}>
            <OptionSwitch
              label={t('option.device')}
              value={options.device}
              onChange={(v) => set('device', v)}
            />
          </OptionRow>
          <OptionRow label={t('option.size')} last>
            <SegmentedControl
              label={t('option.size')}
              value={options.size}
              onChange={(v) => set('size', v)}
              options={[
                { value: 'long2048', label: t('option.sizeLong2048') },
                { value: 'original', label: t('option.sizeOriginal') },
              ]}
            />
          </OptionRow>
        </OptionList>
        {note2048 > 0 ? (
          <Text style={text.caption}>{tCount(t, 'option.sizeCapped', note2048)}</Text>
        ) : null}

        <View style={styles.footnotes}>
          <Text style={text.caption}>{t('footer.local')}</Text>
          <Text style={text.caption}>{t('footer.saved')}</Text>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {cloudMissing ? <Text style={styles.error}>{t('noCloud')}</Text> : null}
        {failed ? <Text style={styles.error}>{t('failed')}</Text> : null}
        <PrimaryButton
          label={tCount(t, 'action.publish', preview.publishable)}
          onPress={() => void submit()}
          disabled={busy || cloudMissing || preview.publishable === 0}
        />
        <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
          <Text style={styles.cancelText}>{t('common:cancel')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function CloseButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={styles.close}
      >
        <Ionicons name="close" size={22} color={colors.ink} />
      </Pressable>
    </View>
  );
}

function Thumb({ photo }: { photo: PhotoRef }) {
  const thumb = useThumbnail(photo);
  return (
    <View style={styles.thumb}>
      {thumb.status === 'ready' ? (
        <Image source={{ uri: thumb.uri }} contentFit="cover" style={StyleSheet.absoluteFill} />
      ) : (
        <Ionicons name="image-outline" size={20} color={colors.muted} />
      )}
    </View>
  );
}

function InfoRow({
  icon,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  children: string;
}) {
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={18} color={colors.ink} />
      <Text style={styles.infoText}>{children}</Text>
    </View>
  );
}

const CELL = 52;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.card },
  header: { height: 44, paddingHorizontal: spacing.gutter, justifyContent: 'center' },
  close: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: 14 },
  titleBlock: { gap: 4 },
  title: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: colors.ink },
  subtitle: { fontSize: 13, lineHeight: 20, color: colors.muted },
  thumbs: { flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  thumb: {
    width: CELL,
    height: CELL,
    borderRadius: radii.chip,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreCell: { backgroundColor: colors.ink },
  moreText: { fontSize: 13, color: colors.onInk },
  infoBox: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.tile,
    backgroundColor: colors.ground,
  },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  infoText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.inkSoft },
  footnotes: { gap: 4 },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 8, gap: 6 },
  error: { fontSize: 13, color: colors.error, textAlign: 'center' },
  cancel: { height: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: 15, color: colors.ink },
  empty: { flex: 1, padding: spacing.gutter, gap: 12, justifyContent: 'center' },
  emptyButton: { marginTop: 8 },
});

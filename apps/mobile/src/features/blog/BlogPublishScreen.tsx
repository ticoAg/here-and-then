import Ionicons from '@expo/vector-icons/Ionicons';
import { blogPhotoIds, findZoneMentions, previewBlogPublish } from '@hereandthen/blog-schema';
import { initialPublicOptions, type PublicOptions } from '@hereandthen/core';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccount } from '@/features/account/account-store';
import { useThumbnail } from '@/features/gallery/thumbnails';
import { OptionList, OptionRow, OptionSwitch, SegmentedControl } from '@/features/publish/controls';
import { notify } from '@/features/publish/notify';
import { outcomeMessage } from '@/features/publish/outcome-text';
import { loadNamedZones, loadPublishSelection } from '@/features/publish/publish-data';
import { useSettings } from '@/features/sources/settings-store';
import { tCount } from '@/i18n/count';
import { appConfig } from '@/platform/app-config';
import type { PhotoRef } from '@/platform/media-index';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { metaLine, openBlog } from './blog-data';
import { publishBlog, saveBlogPrivate } from './publish-actions';

/**
 * 26 游记发布确认, a modal. Like the photo confirmation (14) it asks what the public sees: the
 * blog and its photos go to the Cloud with these choices. 「发布游记」 makes the blog and its
 * photos public (photos in privacy zones are skipped), 「仅保存到 Cloud（私人）」 keeps only the
 * blog on the Cloud.
 */
export function BlogPublishScreen({ blogId }: { blogId: string }) {
  const { t } = useTranslation('blog');
  const { t: tPublish } = useTranslation('publish');
  const insets = useSafeAreaInsets();
  const settings = useSettings();
  const opened = useMemo(() => openBlog(blogId), [blogId]);

  const ids = useMemo(
    () => (opened.ok ? blogPhotoIds(opened.blog.doc, opened.blog.row.coverPhotoId) : []),
    [opened],
  );
  const selection = useMemo(() => loadPublishSelection(ids), [ids]);
  const zones = useMemo(() => loadNamedZones(), []);
  const account = useAccount();
  const [options, setOptions] = useState<PublicOptions>(() => {
    const row = opened.ok ? opened.blog.row : null;
    // A blog that was published before starts from its own choices, else from the settings.
    if (
      row &&
      row.publicLocation &&
      row.publicHeading !== null &&
      row.publicTime &&
      row.publicDevice !== null &&
      row.publicSize
    ) {
      return {
        location: row.publicLocation,
        heading: row.publicHeading,
        time: row.publicTime,
        device: row.publicDevice,
        size: row.publicSize,
      };
    }
    return initialPublicOptions(settings);
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'failed' | 'otherAccount' | null>(null);

  const preview = useMemo(
    () =>
      opened.ok
        ? previewBlogPublish({
            doc: opened.blog.doc,
            photos: selection.photos,
            zones,
            options,
            newReplicaQuality: settings.cloudReplicaQuality,
          })
        : null,
    [opened, selection, zones, options, settings.cloudReplicaQuality],
  );
  // Text of the user's own that still names a place inside a privacy zone (never rewritten).
  const mentions = useMemo(
    () => (opened.ok ? findZoneMentions(opened.blog.doc, zones, opened.blog.row.title) : []),
    [opened, zones],
  );
  const coverRef = useMemo<PhotoRef | null>(() => {
    if (!opened.ok || !opened.blog.row.coverPhotoId) return null;
    const at = selection.photos.findIndex((p) => p.id === opened.blog.row.coverPhotoId);
    return at >= 0 ? (selection.refs[at] ?? null) : null;
  }, [opened, selection]);

  const close = () => router.back();
  const set = <K extends keyof PublicOptions>(key: K, value: PublicOptions[K]) =>
    setOptions((o) => ({ ...o, [key]: value }));

  if (!opened.ok || !preview) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <CloseButton label={t('publishPage.close')} onPress={close} />
        <View style={styles.empty}>
          <Text style={styles.title}>{t(opened.ok ? 'invalid' : 'notFound')}</Text>
          <PrimaryButton
            label={t('publishPage.close')}
            onPress={close}
            style={styles.emptyButton}
          />
        </View>
      </View>
    );
  }

  const { row } = opened.blog;
  const plan = preview.photoPlan;
  const cloudMissing = !appConfig.features.cloud;
  // A blog of another account on this phone is not ours to publish (signed out, the account is
  // not known yet: `publishBlog` checks again after the sign-in).
  const otherAccount =
    row.ownerId !== null && account.user !== null && row.ownerId !== account.user.userId;
  const blocked = busy || cloudMissing || otherAccount;

  const publish = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await publishBlog(blogId, options);
      if (!result.ok) {
        if (result.reason === 'otherAccount') setProblem('otherAccount');
        else if (result.reason === 'missing') setProblem('failed');
        return;
      }
      const parts: string[] = [];
      if (result.photos.published !== 0 || result.photos.skippedPrivacyZone !== 0) {
        parts.push(outcomeMessage(tPublish, result.photos, result.otherAccount));
      }
      if (result.stricter > 0) parts.push(tCount(t, 'publishPage.doneStricter', result.stricter));
      close();
      notify(
        parts.length === 0
          ? t('publishPage.done')
          : t('publishPage.doneWithPhotos', { photos: parts.join(tPublish('done.join')) }),
      );
    } catch {
      setProblem('failed');
    } finally {
      setBusy(false);
    }
  };

  const savePrivate = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await saveBlogPrivate(blogId);
      if (result === 'saved') {
        close();
        notify(t('publishPage.donePrivate'));
      } else if (result === 'otherAccount') setProblem('otherAccount');
      else if (result === 'missing') setProblem('failed');
    } catch {
      setProblem('failed');
    } finally {
      setBusy(false);
    }
  };

  const meta = metaLine(row.tripSummary);
  const note2048 =
    options.size === 'original' && plan.cappedBy2048Copy > 0 ? plan.cappedBy2048Copy : 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <CloseButton label={t('publishPage.close')} onPress={close} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <View style={styles.titleBlock}>
          <Text style={styles.title} accessibilityRole="header">
            {t('publishPage.title')}
          </Text>
          <Text style={styles.subtitle}>{t('publishPage.subtitle')}</Text>
        </View>

        <View style={styles.summary}>
          <View style={styles.summaryTop}>
            <View style={styles.cover}>{coverRef ? <CoverImage photo={coverRef} /> : null}</View>
            <View style={styles.summaryText}>
              <Text numberOfLines={2} style={styles.blogTitle}>
                {row.title || t('publishPage.untitled')}
              </Text>
              {meta ? (
                <Text numberOfLines={2} style={text.caption}>
                  {meta}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.stats}>
            <Stat value={preview.days} label={t('publishPage.days')} />
            <Stat value={preview.stops} label={t('publishPage.stops')} />
            <Stat value={preview.photos} label={t('publishPage.photos')} />
          </View>
        </View>

        <View style={styles.infoBox}>
          {preview.photos === 0 ? (
            <InfoRow icon="cloud-outline">{t('publishPage.noPhotos')}</InfoRow>
          ) : plan.publishable > 0 ? (
            <InfoRow icon="cloud-outline">
              {plan.uploads > 0
                ? tCount(t, 'publishPage.publicWithLocal', plan.publishable, {
                    local: plan.uploads,
                  })
                : tCount(t, 'publishPage.publicPhotos', plan.publishable)}
            </InfoRow>
          ) : null}
          {plan.skipped > 0 ? (
            <InfoRow icon="home-outline">{tCount(t, 'publishPage.zone', plan.skipped)}</InfoRow>
          ) : null}
          {plan.alreadyPublic > 0 ? (
            <InfoRow icon="checkmark-circle-outline">
              {tCount(t, 'publishPage.alreadyPublic', plan.alreadyPublic)}
            </InfoRow>
          ) : null}
          {preview.withoutPosition > 0 ? (
            <InfoRow icon="location-outline">
              {tCount(t, 'publishPage.noPosition', preview.withoutPosition)}
            </InfoRow>
          ) : null}
          {preview.stricter > 0 ? (
            <InfoRow icon="shield-checkmark-outline">
              {tCount(t, 'publishPage.stricter', preview.stricter)}
            </InfoRow>
          ) : null}
          {selection.otherAccount > 0 ? (
            <InfoRow icon="person-outline">
              {tCount(t, 'publishPage.otherAccount', selection.otherAccount)}
            </InfoRow>
          ) : null}
          <InfoRow icon="git-compare-outline">{t('publishPage.routeNote')}</InfoRow>
        </View>

        {mentions.length > 0 ? (
          <View style={styles.warnBox}>
            <Text style={styles.warnTitle}>{t('publishPage.mentionTitle')}</Text>
            {mentions.map((m) => (
              <Text key={`${m.where}:${m.day ?? ''}`} style={styles.warnText}>
                {t(`publishPage.mention.${m.where}`, {
                  day: m.day,
                  names: m.names.join(t('publishPage.mentionJoin')),
                })}
              </Text>
            ))}
            <Text style={styles.warnText}>{t('publishPage.mentionHint')}</Text>
          </View>
        ) : null}

        <OptionList>
          <OptionRow label={tPublish('option.location')}>
            <SegmentedControl
              label={tPublish('option.location')}
              value={options.location}
              onChange={(v) => set('location', v)}
              options={[
                { value: 'exact', label: tPublish('option.locationExact') },
                { value: 'approx500m', label: tPublish('option.locationApprox') },
              ]}
            />
          </OptionRow>
          <OptionRow label={tPublish('option.heading')}>
            <OptionSwitch
              label={tPublish('option.heading')}
              value={options.heading}
              onChange={(v) => set('heading', v)}
            />
          </OptionRow>
          <OptionRow label={tPublish('option.time')}>
            <SegmentedControl
              label={tPublish('option.time')}
              value={options.time}
              onChange={(v) => set('time', v)}
              options={[
                { value: 'minute', label: tPublish('option.timeMinute') },
                { value: 'date', label: tPublish('option.timeDate') },
              ]}
            />
          </OptionRow>
          <OptionRow label={tPublish('option.device')}>
            <OptionSwitch
              label={tPublish('option.device')}
              value={options.device}
              onChange={(v) => set('device', v)}
            />
          </OptionRow>
          <OptionRow label={tPublish('option.size')} last>
            <SegmentedControl
              label={tPublish('option.size')}
              value={options.size}
              onChange={(v) => set('size', v)}
              options={[
                { value: 'long2048', label: tPublish('option.sizeLong2048') },
                { value: 'original', label: tPublish('option.sizeOriginal') },
              ]}
            />
          </OptionRow>
        </OptionList>
        {note2048 > 0 ? (
          <Text style={text.caption}>{tCount(tPublish, 'option.sizeCapped', note2048)}</Text>
        ) : null}

        <Text style={text.caption}>{t('publishPage.withdrawal')}</Text>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {cloudMissing ? <Text style={styles.error}>{t('publishPage.noCloud')}</Text> : null}
        {problem === 'failed' ? <Text style={styles.error}>{t('publishPage.failed')}</Text> : null}
        {problem === 'otherAccount' || otherAccount ? (
          <Text style={styles.error}>{t('otherAccount')}</Text>
        ) : null}
        <PrimaryButton
          label={t('publishPage.publish')}
          onPress={() => void publish()}
          disabled={blocked}
        />
        <OutlineButton
          label={t('publishPage.savePrivate')}
          onPress={() => void savePrivate()}
          disabled={blocked}
          style={styles.private}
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

function CoverImage({ photo }: { photo: PhotoRef }) {
  const thumb = useThumbnail(photo);
  return thumb.status === 'ready' ? (
    <Image source={{ uri: thumb.uri }} contentFit="cover" style={StyleSheet.absoluteFill} />
  ) : (
    <Ionicons name="image-outline" size={20} color={colors.muted} />
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.stat}>
      <MonoText medium style={styles.statValue}>
        {String(value)}
      </MonoText>
      <Text style={text.caption}>{label}</Text>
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.card },
  header: { height: 44, paddingHorizontal: spacing.gutter, justifyContent: 'center' },
  close: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: 14 },
  titleBlock: { gap: 4 },
  title: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: colors.ink },
  subtitle: { fontSize: 13, lineHeight: 20, color: colors.muted },
  summary: { gap: 10, padding: 12, borderRadius: radii.card, backgroundColor: colors.ground },
  summaryTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cover: {
    width: 64,
    height: 64,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryText: { flex: 1, gap: 3 },
  blogTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  stats: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.tabBorder,
  },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: 18, color: colors.ink },
  infoBox: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.tile,
    backgroundColor: colors.ground,
  },
  warnBox: {
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.tile,
    backgroundColor: colors.warnBg,
  },
  warnTitle: { fontSize: 13, lineHeight: 19, fontWeight: '700', color: colors.warn },
  warnText: { fontSize: 13, lineHeight: 19, color: colors.warn },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  infoText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.inkSoft },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 8, gap: 6 },
  private: { height: 48 },
  error: { fontSize: 13, color: colors.error, textAlign: 'center' },
  cancel: { height: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: 15, color: colors.ink },
  empty: { flex: 1, padding: spacing.gutter, gap: 12, justifyContent: 'center' },
  emptyButton: { marginTop: 8 },
});

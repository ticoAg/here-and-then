import Ionicons from '@expo/vector-icons/Ionicons';
import {
  countPhotosInZone,
  listPrivacyZonesQuery,
  storageSummaryQuery,
  toPrivacyZone,
  type PublicLocation,
  type ReplicaQuality,
} from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { requestSignIn, useAccount } from '@/features/account/account-store';
import { retryReplica, useCloudStatus } from '@/features/cloud';
import { updateSetting, useSettings } from '@/features/sources/settings-store';
import { routes } from '@/navigation/routes';
import { appConfig } from '@/platform/app-config';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { PrimaryButton } from '@/ui/Buttons';
import { colors, radii, spacing, text } from '@/ui/theme';

import {
  applyStorage,
  confirm,
  ensureAccountForServerPhotos,
  publicPhotoIds,
} from './change-storage';
import { leave } from './leave';
import { STORAGE_COLOR, STORAGE_ICON, ZONE_ICON, type IconName } from './storage-ui';

const ZERO_SUMMARY = { total: 0, localOnly: 0, cloudPrivate: 0, cloudPublic: 0 };

/** Where the "Cloud copy quality" and "location precision" rows go next when pressed. */
const nextQuality = (q: ReplicaQuality): ReplicaQuality =>
  q === 'original' ? 'long2048' : 'original';
const nextLocation = (l: PublicLocation): PublicLocation =>
  l === 'exact' ? 'approx500m' : 'exact';

/**
 * 12 照片权限: how many photos are local only, Cloud private and Cloud public (each row opens the
 * batch screen), the Cloud sync settings, the defaults the publish page starts from, the privacy
 * zones, and 全部公开照片改为私人.
 *
 * Without a server in the build (`appConfig.features.cloud`) the Cloud controls are disabled and
 * a notice says why; the overview and the privacy zones still work, they need no account.
 */
export function PermissionsScreen() {
  const { t } = useTranslation('permissions');
  const insets = useSafeAreaInsets();
  const cloud = appConfig.features.cloud;
  const accountStatus = useAccount((s) => s.status);

  const { data: summaryRows } = useLiveQuery(storageSummaryQuery(db));
  const summary = summaryRows[0] ?? ZERO_SUMMARY;
  const cloudCount = summary.cloudPrivate + summary.cloudPublic;

  const cloudAutoSync = useSettings((s) => s.cloudAutoSync);
  const cloudWifiOnly = useSettings((s) => s.cloudWifiOnly);
  const quality = useSettings((s) => s.cloudReplicaQuality);
  const location = useSettings((s) => s.publicDefaultLocation);
  const hideDevice = useSettings((s) => s.publicHideDevice);

  // "已保护 N 张" depends on photo positions, which a live query of the zones does not see (a
  // correction, a scan); recount when the zones or the photo count change, and on each focus.
  const { data: zoneRows } = useLiveQuery(listPrivacyZonesQuery(db));
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setFocusTick((n) => n + 1);
    }, []),
  );
  const protectedCounts = useMemo(
    () => zoneRows.map((z) => countPhotosInZone(db, toPrivacyZone(z))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the extra deps only trigger a recount
    [zoneRows, summary.total, focusTick],
  );

  const [madePrivate, setMadePrivate] = useState<number | null>(null);

  // Uploads that gave up (the engine keeps the count while it runs, i.e. while signed in).
  const failedUploads = useCloudStatus((s) => s.failedUploads);
  // What the last "全部重试" queued, for the failure count it was pressed at: the note goes away
  // by itself when the count changes.
  const [retried, setRetried] = useState<{ queued: number; failed: number } | null>(null);
  const retryAll = () => setRetried({ queued: retryReplica(), failed: failedUploads });

  const toggleAutoSync = async (value: boolean) => {
    // Turning it on is a Cloud action: ask for an account first and stay off without one.
    if (value && !(await requestSignIn('autoSync'))) return;
    updateSetting('cloudAutoSync', value);
  };

  const makeAllPrivate = async () => {
    const ok = await confirm({
      title: t('makePrivate.confirmTitle'),
      message: tCount(t, 'makePrivate.confirmMessage', summary.cloudPublic),
      confirmLabel: t('makePrivate.confirm'),
      cancelLabel: t('batchScreen.cancel'),
    });
    if (!ok) return;
    try {
      const ids = publicPhotoIds();
      // Taking photos off the public map goes through the server: sign in first, or nothing
      // would be withdrawn there.
      if (!(await ensureAccountForServerPhotos(ids))) return;
      const { plan, otherAccount } = applyStorage(ids, 'cloudPrivate');
      setMadePrivate(plan.summary.unpublish);
      if (otherAccount > 0) {
        Alert.alert(
          t('makePrivate.otherAccountTitle'),
          tCount(t, 'makePrivate.otherAccount', otherAccount),
        );
      }
    } catch {
      Alert.alert(t('error.title'), t('error.message'));
    }
  };

  const openBatch = () => router.push(routes.permissionsBatch());

  const bar = [
    { key: 'localOnly', n: summary.localOnly },
    { key: 'cloudPrivate', n: summary.cloudPrivate },
    { key: 'cloudPublic', n: summary.cloudPublic },
  ] as const;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => leave(routes.me)}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {t('title')}
        </Text>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {!cloud ? <Notice tone="warn">{t('noServer')}</Notice> : null}

        <Card accessibilityLabel={t('overview.label')} style={styles.overview}>
          <View
            style={styles.bar}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {summary.total === 0 ? (
              <View style={[styles.segment, { flex: 1, backgroundColor: colors.surface2 }]} />
            ) : (
              bar
                .filter((b) => b.n > 0)
                .map((b) => (
                  <View
                    key={b.key}
                    style={[
                      styles.segment,
                      { flex: b.n, backgroundColor: STORAGE_COLOR[b.key], minWidth: 6 },
                    ]}
                  />
                ))
            )}
          </View>

          <View>
            <OverviewRow
              icon={STORAGE_ICON.localOnly}
              swatch={STORAGE_COLOR.localOnly}
              title={t('overview.localOnly.title')}
              subtitle={t('overview.localOnly.subtitle')}
              count={summary.localOnly}
              onPress={openBatch}
            />
            <OverviewRow
              icon="cloud-outline"
              title={t('overview.cloud.title')}
              subtitle={t('overview.cloud.subtitle')}
              count={cloudCount}
              onPress={openBatch}
              divider
            />
            <View style={styles.nested}>
              <OverviewRow
                small
                icon="lock-closed-outline"
                swatch={STORAGE_COLOR.cloudPrivate}
                title={t('overview.cloudPrivate.title')}
                subtitle={t('overview.cloudPrivate.subtitle')}
                count={summary.cloudPrivate}
                onPress={openBatch}
              />
              <OverviewRow
                small
                icon={STORAGE_ICON.cloudPublic}
                swatch={STORAGE_COLOR.cloudPublic}
                title={t('overview.cloudPublic.title')}
                subtitle={t('overview.cloudPublic.subtitle')}
                count={summary.cloudPublic}
                onPress={openBatch}
              />
            </View>
          </View>
        </Card>

        <PrimaryButton label={t('batch')} onPress={openBatch} />

        <Section title={t('sync.title')}>
          <Card style={[styles.group, !cloud && styles.disabled]}>
            <SwitchRow
              label={t('sync.auto')}
              value={cloudAutoSync}
              disabled={!cloud}
              onChange={(v) => void toggleAutoSync(v)}
            />
            <SwitchRow
              label={t('sync.wifi')}
              value={cloudWifiOnly}
              disabled={!cloud}
              onChange={(v) => updateSetting('cloudWifiOnly', v)}
            />
            <ChoiceRow
              last
              label={t('sync.quality')}
              value={t(`sync.options.${quality}`)}
              disabled={!cloud}
              onPress={() => updateSetting('cloudReplicaQuality', nextQuality(quality))}
            />
          </Card>
          <Text style={styles.hint}>{t('sync.qualityHint')}</Text>
          {cloud && failedUploads > 0 ? (
            <Card style={styles.makePrivate}>
              <Text style={styles.makePrivateDone}>
                {tCount(t, 'retryAll.label', failedUploads)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tCount(t, 'retryAll.actionLabel', failedUploads)}
                onPress={retryAll}
                style={styles.makePrivateAction}
              >
                <Text style={styles.makePrivateText}>{t('retryAll.action')}</Text>
              </Pressable>
              <Text style={text.caption}>
                {retried?.failed === failedUploads
                  ? tCount(t, 'retryAll.done', retried.queued)
                  : t('retryAll.hint')}
              </Text>
            </Card>
          ) : null}
          {cloud && accountStatus === 'signedOut' ? (
            <Text style={styles.hint}>{t('sync.signedOut')}</Text>
          ) : null}
        </Section>

        <Section title={t('public.title')} aside={t('public.scope')}>
          <Card style={[styles.group, !cloud && styles.disabled]}>
            <ChoiceRow
              label={t('public.location')}
              value={t(`public.options.${location}`)}
              disabled={!cloud}
              onPress={() => updateSetting('publicDefaultLocation', nextLocation(location))}
            />
            <SwitchRow
              last
              label={t('public.hideDevice')}
              value={hideDevice}
              disabled={!cloud}
              onChange={(v) => updateSetting('publicHideDevice', v)}
            />
          </Card>
          <Text style={styles.hint}>{t('public.defaultsHint')}</Text>
        </Section>

        <Section title={t('zones.title')} hint={t('zones.hint')}>
          <Card style={styles.zones}>
            {zoneRows.length === 0 ? (
              <Text style={styles.zoneEmpty}>{t('zones.empty')}</Text>
            ) : (
              zoneRows.map((zone, i) => {
                const n = protectedCounts[i] ?? 0;
                const name = zone.name.trim() || t(`zones.kind.${zone.kind}`);
                return (
                  <View key={zone.id} style={styles.zoneRow}>
                    <View style={styles.zoneIcon}>
                      <Ionicons name={ZONE_ICON[zone.kind]} size={20} color={colors.ink} />
                    </View>
                    <View style={styles.zoneText}>
                      <Text style={styles.zoneName} numberOfLines={1}>
                        {name}
                      </Text>
                      <Text
                        style={text.caption}
                        accessibilityLabel={tCount(t, 'zones.detailLabel', n, {
                          radius: zone.radiusM,
                        })}
                      >
                        <Trans
                          t={t}
                          i18nKey={n === 1 ? 'zones.detailOne' : 'zones.detail'}
                          values={{ radius: formatNumber(zone.radiusM), n: formatNumber(n) }}
                          components={{ num: <MonoText style={styles.zoneNum} /> }}
                        />
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('zones.editLabel', { name })}
                      onPress={() => router.push(routes.privacyZone(zone.id))}
                      style={styles.zoneEdit}
                    >
                      <Text style={styles.linkText}>{t('zones.edit')}</Text>
                    </Pressable>
                  </View>
                );
              })
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(routes.privacyZone())}
              style={styles.zoneAdd}
            >
              <Ionicons name="add" size={18} color={colors.ink} />
              <Text style={styles.zoneAddText}>{t('zones.add')}</Text>
            </Pressable>
          </Card>
          <Text style={styles.hint}>{t('zones.noAccount')}</Text>
        </Section>

        {summary.cloudPublic > 0 ? (
          <Card style={styles.makePrivate}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tCount(t, 'makePrivate.actionLabel', summary.cloudPublic)}
              onPress={() => void makeAllPrivate()}
              style={styles.makePrivateAction}
            >
              <Text style={styles.makePrivateText}>
                <Trans
                  t={t}
                  i18nKey={
                    summary.cloudPublic === 1 ? 'makePrivate.actionOne' : 'makePrivate.action'
                  }
                  values={{ n: formatNumber(summary.cloudPublic) }}
                  components={{ num: <MonoText style={styles.makePrivateText} /> }}
                />
              </Text>
            </Pressable>
            <Text style={text.caption}>{t('makePrivate.hint')}</Text>
          </Card>
        ) : madePrivate !== null ? (
          <Card style={styles.makePrivate}>
            <View style={styles.doneRow} accessibilityLiveRegion="polite">
              <Ionicons name="checkmark" size={16} color={colors.ink} />
              <Text style={styles.makePrivateDone}>{t('makePrivate.doneTitle')}</Text>
            </View>
            <Text style={text.caption}>{tCount(t, 'makePrivate.done', madePrivate)}</Text>
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({
  title,
  aside,
  hint,
  children,
}: {
  title: string;
  aside?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View>
        <View style={styles.sectionHead}>
          <Text style={text.label} accessibilityRole="header">
            {title}
          </Text>
          {aside ? <Text style={text.caption}>{aside}</Text> : null}
        </View>
        {hint ? <Text style={text.caption}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function OverviewRow({
  icon,
  swatch,
  title,
  subtitle,
  count,
  small,
  divider,
  onPress,
}: {
  icon: IconName;
  swatch?: string;
  title: string;
  subtitle: string;
  count: number;
  small?: boolean;
  divider?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('permissions');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('overview.rowLabel', { title, n: count })}. ${subtitle}`}
      onPress={onPress}
      style={[
        styles.overviewRow,
        small && styles.overviewRowSmall,
        divider && styles.overviewDivider,
      ]}
    >
      <View style={[styles.swatch, swatch ? { backgroundColor: swatch } : styles.swatchNone]} />
      <Ionicons name={icon} size={small ? 16 : 18} color={colors.ink} />
      <View style={styles.overviewText}>
        <Text style={[styles.overviewTitle, small && styles.overviewTitleSmall]}>{title}</Text>
        <Text style={text.caption}>{subtitle}</Text>
      </View>
      <MonoText medium style={{ fontSize: small ? 14 : 15 }}>
        {formatNumber(count)}
      </MonoText>
    </Pressable>
  );
}

function SwitchRow({
  label,
  value,
  onChange,
  disabled,
  last,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.optionRow, !last && styles.optionDivider]}>
      <Text style={styles.optionLabel} nativeID={label}>
        {label}
      </Text>
      <Switch
        accessibilityLabelledBy={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.ink }}
        thumbColor={colors.card}
      />
    </View>
  );
}

function ChoiceRow({
  label,
  value,
  onPress,
  disabled,
  last,
}: {
  label: string;
  value: string;
  onPress: () => void;
  disabled?: boolean;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.optionRow, !last && styles.optionDivider]}
    >
      <Text style={styles.optionLabel}>{label}</Text>
      <View style={styles.choiceValue}>
        <Text style={styles.choiceText}>{value}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.inkSoft} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 12, paddingBottom: 40, gap: 16 },
  overview: { padding: 16, gap: 12 },
  bar: { flexDirection: 'row', gap: 2, height: 10, borderRadius: radii.pill, overflow: 'hidden' },
  segment: { height: 10 },
  overviewRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
  overviewRowSmall: { minHeight: 48 },
  overviewDivider: { borderTopWidth: 1, borderTopColor: colors.divider },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  swatchNone: { backgroundColor: 'transparent' },
  nested: {
    marginLeft: 28,
    paddingLeft: 12,
    borderLeftWidth: 1.5,
    borderLeftColor: colors.tabBorder,
  },
  overviewText: { flex: 1, gap: 1 },
  overviewTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  overviewTitleSmall: { fontSize: 14 },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  group: { paddingVertical: 0, paddingHorizontal: 14 },
  disabled: { opacity: 0.5 },
  optionRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  optionDivider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  optionLabel: { flex: 1, fontSize: 14, color: colors.ink },
  choiceValue: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  choiceText: { fontSize: 14, color: colors.inkSoft },
  hint: { fontSize: 12, lineHeight: 18, color: colors.muted },
  zones: { paddingVertical: 4, paddingHorizontal: 14 },
  zoneEmpty: { fontSize: 14, color: colors.muted, paddingVertical: 16 },
  zoneRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  zoneIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.inset,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoneText: { flex: 1, gap: 2 },
  zoneName: { fontSize: 15, fontWeight: '700', color: colors.ink },
  zoneNum: { fontSize: 12, color: colors.muted },
  zoneEdit: { minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
  linkText: { fontSize: 13, fontWeight: '500', color: colors.link },
  zoneAdd: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  zoneAddText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  makePrivate: { gap: 6, padding: 14 },
  makePrivateAction: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  makePrivateText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  makePrivateDone: { fontSize: 14, fontWeight: '500', color: colors.ink },
});

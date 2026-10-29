import Ionicons from '@expo/vector-icons/Ionicons';
import { relativeTime } from '@hereandthen/core';
import {
  lastScanRunQuery,
  sourceCountsQuery,
  sources as sourcesTable,
  summarizeSourceCounts,
  totalSourceCounts,
  type SourceCounts,
} from '@hereandthen/db';
import { isNull } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { Link, router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { requestSignIn, useAccount } from '@/features/account/account-store';
import { MeShareRows } from '@/features/share';
import { appConfig } from '@/platform/app-config';
import { mediaIndex, type PermissionStatus } from '@/platform/media-index';
import { routes } from '@/navigation/routes';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { useScan, startScan } from './scan-store';
import { folderPath } from './SelectSourcesScreen';
import { updateSetting, useSettings } from './settings-store';
import {
  canReadLibrary,
  regrantAlbum,
  regrantFolder,
  reselectLimitedPhotos,
} from './source-actions';
import { isAlbumKind, type Source } from './sources-repo';

const ZERO: SourceCounts = { total: 0, available: 0, cloudOnly: 0, missing: 0, noAccess: 0 };

/**
 * 09 我的 · 数据源: the index overview, one card per source with its state, and the entries to
 * add a source, to the account (账号) and to the photo permissions (照片权限).
 */
export function SourcesScreen() {
  const { t } = useTranslation('sources');
  const insets = useSafeAreaInsets();
  const scan = useScan();
  const autoScan = useSettings((s) => s.autoScan);

  const { data: sourceRows } = useLiveQuery(
    db.select().from(sourcesTable).where(isNull(sourcesTable.deletedAt)),
  );
  const { data: countRows } = useLiveQuery(sourceCountsQuery(db));
  const { data: lastRuns } = useLiveQuery(lastScanRunQuery(db, 'incremental'));

  const list = useMemo(
    () =>
      [...sourceRows].sort(
        (a, b) =>
          Number(isAlbumKind(b.kind)) - Number(isAlbumKind(a.kind)) || a.name.localeCompare(b.name),
      ),
    [sourceRows],
  );
  const counts = useMemo(() => summarizeSourceCounts(countRows), [countRows]);
  const totals = useMemo(() => totalSourceCounts(counts.values()), [counts]);
  const lastRun = lastRuns[0];

  // "n minutes ago" is measured from the time the screen was last shown (a scan that ends later
  // reads as "just now").
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
    }, []),
  );

  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const refreshPermission = useCallback(() => {
    if (mediaIndex.isSupported()) mediaIndex.getPermission().then(setPermission, () => {});
  }, []);
  // Permission can change in the system settings while the app is in the background.
  useFocusEffect(refreshPermission);

  const scanning = scan.phase === 'running';

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={text.screenTitle} accessibilityRole="header">
          {t('me.title')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: scanning }}
          disabled={scanning}
          onPress={() => void startScan('manual')}
          style={[styles.scanButton, scanning && { opacity: 0.6 }]}
        >
          <Ionicons name="refresh" size={16} color={colors.ink} />
          <Text style={styles.scanButtonText}>{scanning ? t('me.scanning') : t('me.scanNow')}</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Card accessibilityLabel={t('me.overview')} style={styles.overview}>
          <View style={styles.overviewTop}>
            <MonoText medium style={styles.total}>
              {formatNumber(totals.total)}
            </MonoText>
            <Text style={[text.small, { fontSize: 14 }]}>
              {tCount(t, 'me.photosSources', list.length)}
            </Text>
          </View>
          <View style={styles.divider} />
          <View style={styles.row}>
            <Text style={[text.caption, { fontSize: 13 }]}>{t('me.lastScan')}</Text>
            <MonoText style={{ fontSize: 13 }}>
              {lastRun ? <AgoText at={lastRun.finishedAt} now={now} /> : t('me.never')}
            </MonoText>
          </View>
          <View style={styles.tiles}>
            <Tile label={t('me.added')} value={lastRun?.addedCount} />
            <Tile label={t('me.removed')} value={lastRun?.removedCount} />
            <Tile label={t('me.changed')} value={lastRun?.changedCount} />
          </View>
          <View style={[styles.row, { minHeight: 44 }]}>
            <Text style={{ fontSize: 14, color: colors.ink }} nativeID="auto-scan-label">
              {t('me.autoScan')}
            </Text>
            <Switch
              accessibilityLabelledBy="auto-scan-label"
              value={autoScan}
              onValueChange={(value) => updateSetting('autoScan', value)}
              trackColor={{ false: colors.border, true: colors.ink }}
              thumbColor={colors.card}
            />
          </View>
        </Card>

        <Text style={[text.label, { marginTop: 8 }]}>{t('me.sourcesHeading')}</Text>

        {list.map((source) => (
          <SourceCard
            key={source.id}
            source={source}
            counts={counts.get(source.id) ?? ZERO}
            permission={isAlbumKind(source.kind) ? permission : null}
            onPermissionChange={setPermission}
          />
        ))}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(routes.selectSources('add'))}
          style={styles.addSource}
        >
          <Ionicons name="add" size={18} color={colors.ink} />
          <Text style={{ fontSize: 15, fontWeight: '500', color: colors.ink }}>
            {t('me.addSource')}
          </Text>
        </Pressable>

        <AccountRow />

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(routes.permissions)}
          style={styles.entryRow}
        >
          <IconTile name="cloud-outline" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={text.cardTitle}>{t('me.permissions.title')}</Text>
            <Text style={text.caption}>{t('me.permissions.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>

        <MeShareRows />

        <Card inset style={styles.handling}>
          <Text style={{ fontSize: 15, fontWeight: '700', color: colors.ink }}>
            {t('me.handling.title')}
          </Text>
          <View style={styles.handlingGrid}>
            <Handling title={t('me.handling.original')} body={t('me.handling.originalBody')} />
            <Handling title={t('me.handling.index')} body={t('me.handling.indexBody')} />
            <Handling title={t('me.handling.copy')} body={t('me.handling.copyBody')} />
          </View>
        </Card>

        <Link href="/me/s1" style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s1')}
        </Link>
        <Link href={routes.benchmarkS3} style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s3')}
        </Link>
        <Link href={routes.benchmarkS4} style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s4')}
        </Link>
        <Link href={routes.benchmarkS5} style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s5')}
        </Link>
        <Link href={routes.benchmarkS6} style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s6')}
        </Link>
        <Link href={routes.benchmarkS7} style={styles.devLink}>
          {t('me.dev.title')} · {t('me.dev.s7')}
        </Link>
      </ScrollView>
    </View>
  );
}

/** 账号: signed in goes to the account page, signed out asks to sign in (local mode needs none). */
function AccountRow() {
  const { t } = useTranslation('sources');
  const { status, user } = useAccount();
  const cloud = appConfig.features.cloud;
  const signedIn = status === 'signedIn' && user !== null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !cloud }}
      disabled={!cloud}
      onPress={() => (signedIn ? router.push(routes.account) : void requestSignIn('account'))}
      style={[styles.entryRow, !cloud && { opacity: 0.6 }]}
    >
      <IconTile name="person-circle-outline" />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={text.cardTitle}>{t('me.account.title')}</Text>
        <Text style={text.caption} numberOfLines={2}>
          {!cloud
            ? t('me.account.subtitleUnavailable')
            : signedIn
              ? t('me.account.subtitleSignedIn', { name: user.name, email: user.email })
              : t('me.account.subtitleSignedOut')}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

function SourceCard({
  source,
  counts,
  permission,
  onPermissionChange,
}: {
  source: Source;
  counts: SourceCounts;
  /** Album sources only: the current system permission. */
  permission: PermissionStatus | null;
  onPermissionChange: (p: PermissionStatus) => void;
}) {
  const { t } = useTranslation('sources');
  const album = isAlbumKind(source.kind);
  const revoked = source.accessState === 'revoked';
  const [justRestored, setJustRestored] = useState(false);

  const regrant = useCallback(async () => {
    const result = album ? await regrantAlbum(source) : await regrantFolder(source);
    if (result === 'restored') setJustRestored(true);
    if (album) mediaIndex.getPermission().then(onPermissionChange, () => {});
  }, [album, onPermissionChange, source]);

  const scope =
    permission?.state === 'full'
      ? t('me.album.full')
      : permission?.state === 'limited'
        ? t('me.album.limited')
        : permission?.state === 'denied'
          ? t('me.album.denied')
          : t('me.album.unknown');

  const subtitle = album
    ? t('me.album.scope', { scope })
    : folderPath({ path: source.displayPath ?? '' }, t('me.folderPathRoot'));

  return (
    <Card style={styles.sourceCard}>
      <View style={styles.sourceTop}>
        <IconTile name={album ? 'phone-portrait-outline' : 'folder-outline'} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={text.cardTitle} numberOfLines={1}>
            {album ? t('me.album.title') : source.name}
          </Text>
          {album ? (
            <Text style={text.caption}>{subtitle}</Text>
          ) : (
            <MonoText style={{ fontSize: 11, color: colors.muted }} numberOfLines={1}>
              {subtitle}
            </MonoText>
          )}
        </View>
        <MonoText medium style={{ fontSize: 14 }}>
          {formatNumber(counts.total)}
        </MonoText>
      </View>

      {revoked ? (
        <Notice tone="error" action={{ label: t('me.regrant'), onPress: regrant, filled: true }}>
          <Trans
            t={t}
            i18nKey="me.revoked"
            values={{ n: formatNumber(counts.total) }}
            components={{ num: <MonoText style={styles.inlineNumber} /> }}
          />
        </Notice>
      ) : justRestored ? (
        <Notice>{t('me.restored')}</Notice>
      ) : null}

      {album && !revoked && permission?.state === 'limited' ? (
        <Notice
          tone="warn"
          action={{
            label: t('me.reselect'),
            onPress: () => void reselectLimitedPhotos().then(onPermissionChange),
          }}
        >
          {t('me.limitedHint')}
        </Notice>
      ) : null}

      {album &&
      !revoked &&
      permission &&
      canReadLibrary(permission) &&
      !permission.canReadLocation ? (
        <Notice tone="warn">{t('me.noLocation')}</Notice>
      ) : null}

      {counts.missing > 0 ? (
        <Notice
          tone="warn"
          action={{
            label: t('common:view'),
            onPress: () => router.push(routes.gallery({ sourceId: source.id, status: 'missing' })),
          }}
        >
          <Trans
            t={t}
            i18nKey="me.missing"
            values={{ n: formatNumber(counts.missing) }}
            components={{ num: <MonoText style={styles.inlineNumber} /> }}
          />
        </Notice>
      ) : null}

      {/* Only where originals can live in the cloud (iOS): the count is 0 on Android. */}
      {counts.cloudOnly > 0 ? (
        <Notice>
          <Trans
            t={t}
            i18nKey="me.cloudOnly"
            values={{ n: formatNumber(counts.cloudOnly) }}
            components={{ num: <MonoText style={styles.inlineNumber} /> }}
          />
        </Notice>
      ) : null}
    </Card>
  );
}

/** Relative time such as "2 minutes ago", with the date for anything older than a week. */
function AgoText({ at, now }: { at: number; now: number }) {
  const { t, i18n } = useTranslation('sources');
  const ago = relativeTime(at, now);
  if (ago.unit === 'now') return <>{t('me.ago.now')}</>;
  if (ago.unit === 'date') return <>{new Date(at).toLocaleDateString(i18n.language)}</>;
  return <>{tCount(t, `me.ago.${ago.unit}`, ago.count)}</>;
}

function Tile({ label, value }: { label: string; value: number | undefined }) {
  return (
    <View style={styles.tile}>
      <MonoText medium style={{ fontSize: 18 }}>
        {value == null ? '–' : formatNumber(value)}
      </MonoText>
      <Text style={text.caption}>{label}</Text>
    </View>
  );
}

function IconTile({ name }: { name: React.ComponentProps<typeof Ionicons>['name'] }) {
  return (
    <View style={styles.iconTile}>
      <Ionicons name={name} size={22} color={colors.ink} />
    </View>
  );
}

function Handling({ title, body }: { title: string; body: string }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ fontSize: 14, fontWeight: '700', color: colors.ink }}>{title}</Text>
      <Text style={[text.caption, { color: colors.inkSoft, lineHeight: 18 }]}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  header: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.ground,
  },
  scanButton: {
    height: 36,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  scanButtonText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 4, paddingBottom: 24, gap: 12 },
  overview: { padding: 16, gap: 12 },
  overviewTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  total: { fontSize: 28, letterSpacing: -0.6 },
  divider: { height: 1, backgroundColor: colors.divider },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    gap: 2,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.ground,
  },
  sourceCard: { gap: 10 },
  sourceTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: radii.tile,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineNumber: { fontSize: 12 },
  addSource: {
    height: 52,
    borderRadius: radii.card,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.placeholder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  handling: { gap: 12, padding: 16, marginTop: 4 },
  handlingGrid: { flexDirection: 'row', gap: 8 },
  devLink: { color: colors.faint, fontSize: 12, paddingVertical: 8, textAlign: 'center' },
});

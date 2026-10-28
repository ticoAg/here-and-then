import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { mediaIndex, type FolderInfo, type PermissionStatus } from '@/platform/media-index';
import { routes } from '@/navigation/routes';
import { Card } from '@/ui/Card';
import { PrimaryButton } from '@/ui/Buttons';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { HeroMap } from './HeroMap';
import { updateSetting } from './settings-store';
import { addAlbumSource, addFolderSources, canReadLibrary } from './source-actions';
import { listSources } from './sources-repo';

type Warning = 'denied' | 'limited' | 'noLocation';

/**
 * 01 选择数据源. First run: choose the album and/or folders, then "授权并开始扫描" creates the
 * sources, marks onboarding complete and opens the scan screen. With `?mode=add` (from 我的) the
 * same screen adds sources to an existing index.
 */
export function SelectSourcesScreen() {
  const { t } = useTranslation('sources');
  const insets = useSafeAreaInsets();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const addMode = mode === 'add';
  const supported = mediaIndex.isSupported();

  // In add mode an existing album source is not offered again.
  const [hasAlbum] = useState(() => addMode && listSources().some((s) => s.kind !== 'folder'));
  const [albumOn, setAlbumOn] = useState(!hasAlbum);
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [warning, setWarning] = useState<Warning | null>(null);
  const [warned, setWarned] = useState<ReadonlySet<Warning>>(new Set());
  const [busy, setBusy] = useState(false);
  const [folderError, setFolderError] = useState(false);

  const folderOn = folders.length > 0;
  const anyOn = (albumOn && !hasAlbum) || folderOn;

  useEffect(() => {
    if (supported) mediaIndex.getPermission().then(setPermission, () => {});
  }, [supported]);

  const pickFolder = useCallback(async () => {
    setFolderError(false);
    try {
      const picked = await mediaIndex.pickFolder();
      if (!picked) return; // cancelled
      setFolders((current) =>
        current.some((f) => f.folderRef === picked.folderRef) ? current : [...current, picked],
      );
    } catch {
      setFolderError(true);
    }
  }, []);

  const removeFolder = useCallback((folder: FolderInfo) => {
    setFolders((current) => current.filter((f) => f.folderRef !== folder.folderRef));
    // The grant was only taken for this screen; give it back.
    void mediaIndex.releaseFolder(folder.folderRef).catch(() => {});
  }, []);

  const toggleFolder = useCallback(() => {
    if (folderOn) {
      folders.forEach(removeFolder);
    } else {
      void pickFolder();
    }
  }, [folderOn, folders, pickFolder, removeFolder]);

  // The first scan reads everything, so no scan is started here (unlike on the 我的 screen).
  const reselect = useCallback(async () => {
    const next = await mediaIndex.reselectLimitedPhotos();
    setPermission(next);
    setWarning(canReadLibrary(next) && next.state === 'limited' ? 'limited' : null);
  }, []);

  const proceed = useCallback(async () => {
    if (busy || !anyOn || !supported) return;
    setBusy(true);
    try {
      if (albumOn && !hasAlbum) {
        let current = await mediaIndex.getPermission();
        if (!canReadLibrary(current)) current = await mediaIndex.requestPermission();
        setPermission(current);
        if (!canReadLibrary(current)) {
          setWarning('denied');
          return;
        }
        // Say once what the system dialog gave, then let the user go on with the second tap.
        const concern: Warning | null =
          current.state === 'limited' ? 'limited' : !current.canReadLocation ? 'noLocation' : null;
        if (concern && !warned.has(concern)) {
          setWarned(new Set(warned).add(concern));
          setWarning(concern);
          return;
        }
        addAlbumSource();
      }
      addFolderSources(folders);
      updateSetting('onboardingComplete', true);
      router.replace(routes.scanProgress);
    } finally {
      setBusy(false);
    }
  }, [albumOn, anyOn, busy, folders, hasAlbum, supported, warned]);

  const label = busy
    ? t('select.working')
    : anyOn
      ? addMode
        ? t('select.continueAdd')
        : t('select.continue')
      : t('select.continueDisabled');

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 12 }]}
        showsVerticalScrollIndicator={false}
      >
        {addMode ? (
          <View style={styles.header}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common:back')}
              onPress={() => router.back()}
              style={styles.backButton}
              hitSlop={8}
            >
              <Ionicons name="chevron-back" size={26} color={colors.ink} />
            </Pressable>
            <Text style={text.screenTitle}>{t('select.titleAdd')}</Text>
          </View>
        ) : (
          <>
            <View style={styles.header}>
              <View style={styles.brand}>
                <View style={styles.logo}>
                  <Ionicons name="location" size={16} color={colors.onInk} />
                </View>
                <Text style={styles.brandName}>{t('common:appName')}</Text>
              </View>
              <Text style={styles.badge}>{t('select.badge')}</Text>
            </View>
            <HeroMap />
            <View style={{ gap: spacing.sm }}>
              <Text style={text.headline}>{t('select.headline')}</Text>
              <Text style={text.body}>{t('select.lead')}</Text>
            </View>
          </>
        )}

        {!supported ? <Notice tone="error">{t('common:unsupportedBuild')}</Notice> : null}

        <View style={{ gap: 10 }}>
          <Text style={[text.label, { marginBottom: 2 }]}>{t('select.legend')}</Text>

          {!hasAlbum ? (
            <SourceToggle
              icon="phone-portrait-outline"
              title={t('select.album.title')}
              subtitle={t('select.album.subtitle')}
              on={albumOn}
              onPress={() => {
                setAlbumOn(!albumOn);
                setWarning(null);
              }}
            />
          ) : null}

          <SourceToggle
            icon="folder-open-outline"
            title={t('select.folder.title')}
            subtitle={t('select.folder.subtitle')}
            on={folderOn}
            onPress={toggleFolder}
          />

          {folderOn ? (
            <View style={styles.folderList}>
              {folders.map((folder) => (
                <Card key={folder.folderRef} style={styles.folderRow}>
                  <Ionicons name="folder-outline" size={20} color={colors.inkSoft} />
                  <View style={{ flex: 1 }}>
                    <Text style={text.cardTitle} numberOfLines={1}>
                      {folder.name}
                    </Text>
                    <Text style={text.caption} numberOfLines={1}>
                      {folderPath(folder, t('me.folderPathRoot'))}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('select.folder.remove', { name: folder.name })}
                    onPress={() => removeFolder(folder)}
                    hitSlop={10}
                  >
                    <Ionicons name="close-circle" size={22} color={colors.placeholder} />
                  </Pressable>
                </Card>
              ))}
              <Pressable accessibilityRole="button" onPress={pickFolder} style={styles.addFolder}>
                <Ionicons name="add" size={18} color={colors.ink} />
                <Text style={styles.addFolderText}>{t('select.folder.add')}</Text>
              </Pressable>
            </View>
          ) : null}
          {folderError ? <Notice tone="error">{t('select.folder.pickFailed')}</Notice> : null}
        </View>

        <WarningNotice
          warning={warning ?? initialWarning(permission, albumOn && !hasAlbum)}
          onReselect={reselect}
        />

        <Card inset style={styles.readOnly}>
          <Ionicons
            name="shield-checkmark-outline"
            size={18}
            color={colors.ink}
            style={{ marginTop: 1 }}
          />
          <Text style={[text.small, { flex: 1, lineHeight: 20 }]}>{t('select.readOnly')}</Text>
        </Card>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
        <PrimaryButton label={label} onPress={proceed} disabled={!anyOn || busy || !supported} />
      </View>
    </View>
  );
}

/** What to say before any button was pressed: an earlier refusal or partial grant. */
function initialWarning(permission: PermissionStatus | null, albumWanted: boolean): Warning | null {
  if (!albumWanted || !permission) return null;
  if (permission.state === 'denied') return 'denied';
  if (permission.state === 'limited') return 'limited';
  return null;
}

function WarningNotice({
  warning,
  onReselect,
}: {
  warning: Warning | null;
  onReselect: () => void;
}) {
  const { t } = useTranslation('sources');
  if (warning === 'limited') {
    return (
      <Notice tone="warn" action={{ label: t('select.limited.action'), onPress: onReselect }}>
        {t('select.limited.message')}
      </Notice>
    );
  }
  if (warning === 'denied' || warning === 'noLocation') {
    return (
      <Notice
        tone={warning === 'denied' ? 'error' : 'warn'}
        action={{ label: t('common:openSettings'), onPress: () => void Linking.openSettings() }}
      >
        {warning === 'denied' ? t('select.denied.message') : t('select.noLocation.message')}
      </Notice>
    );
  }
  return null;
}

/** Breadcrumb of a folder: `Files › DCIM › Sony`. */
export function folderPath(folder: { path: string }, root: string): string {
  return [root, ...folder.path.split('/').filter(Boolean)].join(' › ');
}

function SourceToggle(props: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: props.on }}
      onPress={props.onPress}
      style={[styles.toggle, { borderColor: props.on ? colors.ink : colors.borderSoft }]}
    >
      <View style={styles.toggleIcon}>
        <Ionicons name={props.icon} size={22} color={colors.ink} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={text.cardTitle}>{props.title}</Text>
        <Text style={[text.caption, { fontSize: 13 }]}>{props.subtitle}</Text>
      </View>
      {props.on ? (
        <View style={styles.checked}>
          <Ionicons name="checkmark" size={14} color={colors.onInk} />
        </View>
      ) : (
        <View style={styles.unchecked} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backButton: {
    width: 44,
    height: 44,
    marginLeft: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  badge: {
    fontFamily: 'IBMPlexMono-Medium',
    fontSize: 11,
    letterSpacing: 0.9,
    color: colors.inkSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingVertical: 4,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 72,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.card,
    borderWidth: 1.5,
    backgroundColor: colors.card,
  },
  toggleIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.tile,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unchecked: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.placeholder,
  },
  folderList: { gap: 8, paddingLeft: 12 },
  folderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  addFolder: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: radii.control,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.placeholder,
  },
  addFolderText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  readOnly: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 12 },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 8, backgroundColor: colors.ground },
});

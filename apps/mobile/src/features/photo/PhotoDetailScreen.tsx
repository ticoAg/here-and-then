import Ionicons from '@expo/vector-icons/Ionicons';
import {
  compass8,
  formatCoordinates,
  formatLocalDateTime,
  formatUtcOffset,
} from '@hereandthen/core';
import { applyCorrection, photoByIdQuery, type SourceStatus } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { i18n } from '@/i18n';
import { requestSignIn } from '@/features/account/account-store';
import { retryReplica } from '@/features/cloud';
import { enforceZones, tellMadePrivate } from '@/features/privacy-zones/made-private';
import { STORAGE_ICON } from '@/features/permissions/storage-ui';
import { PhotoPoiValue } from '@/features/poi/PhotoPoiValue';
import { putSelection } from '@/navigation/selection-handoff';
import { routes } from '@/navigation/routes';
import { PhotoMap } from '@/platform/photo-map';
import { isAlbumKind, getSource } from '@/features/sources/sources-repo';
import { Card } from '@/ui/Card';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import {
  deviceName,
  deviceOffsetMin,
  focalLengthText,
  formatCaptureDate,
  validOrientation,
} from './format';
import { usePhotoImage } from './usePhotoImage';

const HERO_HEIGHT = 440;
const REPLICA_SOURCE_ERRORS = [
  'originalMissing',
  'originalNoAccess',
  'originalCloudOnly',
  'originalUnreadable',
] as const;

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace(routes.map);
}

/**
 * 07 照片详情. Shows the original's metadata per the spec's 元数据规则: rows for missing device
 * and focal length are left out, 镜头朝向 and 照片旋转 are separate rows, and the capture time is
 * read in its own UTC offset. A user correction wins over the original's value and is marked.
 */
export function PhotoDetailScreen({ id }: { id: string }) {
  const { t } = useTranslation('photo');
  const insets = useSafeAreaInsets();
  const { data } = useLiveQuery(photoByIdQuery(db, id), [id]);
  const photo = data[0];
  const dataSourceId = photo?.dataSourceId;
  const source = useMemo(
    () => (dataSourceId ? getSource(dataSourceId) : undefined),
    [dataSourceId],
  );
  const image = usePhotoImage(
    photo ? { sourceKind: photo.sourceKind, sourceId: photo.sourceId } : null,
  );

  if (!photo) {
    return (
      <View style={[styles.empty, { paddingTop: insets.top + spacing.lg }]}>
        <BackButton label={t('back')} style={styles.emptyBack} />
        <Text style={text.cardTitle}>{t('notFound.title')}</Text>
        <Text style={text.body}>{t('notFound.message')}</Text>
      </View>
    );
  }

  const lat = photo.effectiveLat;
  const lng = photo.effectiveLng;
  const hasLocation = lat != null && lng != null;
  const locationCorrected = photo.correctedLat != null && photo.correctedLng != null;
  const heading = photo.effectiveHeadingDeg;
  const headingCorrected = photo.correctedHeadingDeg != null;
  const originalHasGps = photo.lat != null && photo.lng != null;
  const orientation = validOrientation(photo.orientation);
  const device = deviceName(photo.make, photo.model);
  const focal = focalLengthText(photo.focalLengthMm);
  const language = i18n.language || 'en';
  const status: SourceStatus = photo.sourceStatus;
  // The Cloud copy only matters once the photo is meant for Cloud, or a copy is still being removed.
  const showReplica = photo.storageState !== 'localOnly' || photo.replicaState !== 'none';
  // The upload queue writes these codes when the original cannot be read; others are shown as is.
  const replicaErrorText = (code: string) =>
    (REPLICA_SOURCE_ERRORS as readonly string[]).includes(code)
      ? t(`visibility.replicaErrors.${code}`)
      : t('visibility.replicaError', { error: code });

  const headingText =
    heading != null
      ? `${Math.round(heading * 10) / 10}° · ${t(`compass.${compass8(heading)}`)}`
      : t('info.headingUnknown');

  const imageReason =
    status !== 'available'
      ? t(`image.reason.${status}`)
      : image.status === 'unavailable'
        ? t(`image.reason.${image.reason}`)
        : null;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        {image.status === 'ready' ? (
          <Image
            source={{ uri: image.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={150}
          />
        ) : (
          <View style={styles.heroState}>
            <Ionicons
              name={image.status === 'loading' ? 'image-outline' : 'alert-circle-outline'}
              size={32}
              color={colors.muted}
            />
            <Text style={styles.heroStateTitle}>
              {image.status === 'loading' && status === 'available'
                ? t('image.loading')
                : t('image.unavailable')}
            </Text>
            {imageReason && image.status !== 'loading' ? (
              <Text style={styles.heroStateReason}>{imageReason}</Text>
            ) : null}
          </View>
        )}
        <BackButton
          label={t('back')}
          style={{ position: 'absolute', left: spacing.gutter, top: insets.top + 8 }}
        />
      </View>

      <View style={styles.sheet}>
        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={2}>
              {photo.correctedPlaceName || t('untitled')}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(routes.fix([id]))}
              hitSlop={8}
              style={styles.fixLink}
            >
              <Ionicons name="create-outline" size={16} color={colors.ink} />
              <Text style={styles.fixLinkText}>{t('fixLink')}</Text>
            </Pressable>
          </View>
          <View style={styles.dateRow}>
            <Text style={styles.date} numberOfLines={1}>
              {photo.takenAt != null
                ? formatCaptureDate(photo.takenAt, photo.takenOffsetMin, language)
                : t('dateUnknown')}
            </Text>
            {photo.takenOffsetMin != null ? (
              <View style={styles.chip}>
                <MonoText style={styles.chipText}>{formatUtcOffset(photo.takenOffsetMin)}</MonoText>
              </View>
            ) : null}
            <View style={styles.storagePill}>
              <Ionicons name={STORAGE_ICON[photo.storageState]} size={12} color={colors.ink} />
              <Text style={styles.storagePillText}>{t(`storage.${photo.storageState}`)}</Text>
            </View>
          </View>
        </View>

        {hasLocation ? (
          <View style={styles.mapBox}>
            {/* Not interactive: a preview, so it never fights the page scroll. */}
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <PhotoMap
                photos={[{ id: photo.id, lat, lng, headingDeg: heading }]}
                initialViewport={{ center: { lat, lng }, zoom: 15 }}
              />
            </View>
            <View style={styles.mapBadge}>
              <Ionicons name="compass-outline" size={14} color={colors.ink} />
              {heading != null ? (
                <Text style={styles.mapBadgeText}>
                  {t('map.heading')}{' '}
                  <MonoText medium style={styles.mapBadgeText}>
                    {Math.round(heading)}°
                  </MonoText>{' '}
                  · {t(`compass.${compass8(heading)}`)}
                </Text>
              ) : (
                <Text style={styles.mapBadgeText}>{t('map.headingUnknown')}</Text>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.navigate(routes.map)}
              style={styles.mapButton}
            >
              <Text style={styles.mapButtonText}>{t('map.open')}</Text>
            </Pressable>
          </View>
        ) : (
          <Card inset style={styles.noLocation}>
            <Ionicons name="location-outline" size={22} color={colors.inkSoft} />
            <View style={styles.noLocationText}>
              <Text style={text.cardTitle}>{t('map.noLocation')}</Text>
              <Text style={text.caption}>{t('map.noLocationHint')}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(routes.fix([id]))}
              style={styles.addLocation}
            >
              <Text style={styles.addLocationText}>{t('map.addLocation')}</Text>
            </Pressable>
          </Card>
        )}

        {locationCorrected && originalHasGps ? (
          <Notice
            tone="warn"
            action={{
              label: t('originalHasGps.action'),
              onPress: () => {
                // Back to the original position, which may lie in a privacy zone.
                const now = Date.now();
                const madePrivate = db.transaction((tx) => {
                  applyCorrection(tx, { ids: [id], now, patch: { location: null } });
                  return enforceZones(tx, now);
                });
                tellMadePrivate(madePrivate, 'moved');
              },
            }}
          >
            {t('originalHasGps.message', {
              coords: formatCoordinates({ lat: photo.lat!, lng: photo.lng! }),
            })}
          </Notice>
        ) : null}

        <Section title={t('info.title')}>
          <Row label={t('info.takenAt')}>
            {photo.takenAt != null ? (
              <MonoText style={styles.value}>
                {formatLocalDateTime(photo.takenAt, photo.takenOffsetMin, {
                  fallbackOffsetMin: deviceOffsetMin(),
                })}
              </MonoText>
            ) : (
              <Text style={styles.valueMuted}>{t('dateUnknown')}</Text>
            )}
          </Row>
          <Row label={t('info.timezone')}>
            {photo.takenOffsetMin != null ? (
              <MonoText style={styles.value}>{formatUtcOffset(photo.takenOffsetMin)}</MonoText>
            ) : (
              <Text style={styles.valueMuted}>{t('info.timezoneUnknown')}</Text>
            )}
          </Row>
          <Row label={t('info.coords')}>
            {hasLocation ? (
              <View style={styles.valueWithTag}>
                {locationCorrected ? <Tag label={t('info.corrected')} /> : null}
                <MonoText style={styles.value}>{formatCoordinates({ lat, lng })}</MonoText>
              </View>
            ) : (
              <Text style={styles.valueMuted}>{t('info.coordsNone')}</Text>
            )}
          </Row>
          <Row label={t('info.heading')}>
            <View style={styles.valueWithTag}>
              {headingCorrected ? <Tag label={t('info.corrected')} /> : null}
              {heading != null ? (
                <MonoText style={styles.value}>{headingText}</MonoText>
              ) : (
                <Text style={styles.valueMuted}>{headingText}</Text>
              )}
            </View>
          </Row>
          {photo.correctedPlaceName ? (
            <Row label={t('info.placeName')}>
              <View style={styles.valueWithTag}>
                <Tag label={t('info.corrected')} />
                <Text style={styles.value}>{photo.correctedPlaceName}</Text>
              </View>
            </Row>
          ) : null}
          {device ? (
            <Row label={t('info.device')}>
              <MonoText style={styles.value}>{device}</MonoText>
            </Row>
          ) : null}
          {focal ? (
            <Row label={t('info.focal')}>
              <MonoText style={styles.value}>{focal}</MonoText>
            </Row>
          ) : null}
          {photo.width != null && photo.height != null ? (
            <Row label={t('info.size')}>
              <MonoText style={styles.value}>{`${photo.width} × ${photo.height}`}</MonoText>
            </Row>
          ) : null}
          <Row label={t('info.rotation')} last>
            <MonoText style={styles.value}>
              {orientation != null
                ? `${t(`orientation.${orientation}`)} · Orientation ${orientation}`
                : t('orientation.landscapeDefault')}
            </MonoText>
          </Row>
        </Section>

        <Section title={t('source.title')}>
          <Card inset style={styles.sourceCard}>
            <View style={styles.sourceHead}>
              <Ionicons
                name={
                  source && !isAlbumKind(source.kind) ? 'folder-outline' : 'phone-portrait-outline'
                }
                size={18}
                color={colors.ink}
              />
              <Text style={styles.sourceName} numberOfLines={1}>
                {!source
                  ? t('source.unknown')
                  : isAlbumKind(source.kind)
                    ? t('source.album')
                    : source.name}
              </Text>
              {source && !isAlbumKind(source.kind) && source.displayPath ? (
                <MonoText style={styles.sourcePath} numberOfLines={1}>
                  {source.displayPath}
                </MonoText>
              ) : null}
            </View>
            {status === 'available' ? (
              <View style={styles.sourceLines}>
                <CheckLine label={t('source.available')} />
                <CheckLine label={t('source.indexOnly')} />
              </View>
            ) : (
              <Notice
                tone={status === 'noAccess' ? 'error' : 'warn'}
                action={{
                  label: t('source.viewSources'),
                  onPress: () => router.navigate(routes.me),
                }}
              >
                {t(`source.status.${status}`)}
              </Notice>
            )}
          </Card>
        </Section>

        <Section title={t('visibility.title')}>
          <Row label={t('visibility.storage')} last={!showReplica}>
            <Text style={styles.value}>{t(`storage.${photo.storageState}`)}</Text>
          </Row>
          {showReplica ? (
            <Row label={t('visibility.replica')} last>
              <View style={styles.replicaValue}>
                <Text
                  style={[styles.value, photo.replicaState === 'failed' && { color: colors.error }]}
                >
                  {t(`visibility.replicaState.${photo.replicaState}`)}
                </Text>
                {photo.replicaState === 'failed' && photo.replicaError ? (
                  <Text style={text.caption} numberOfLines={2}>
                    {replicaErrorText(photo.replicaError)}
                  </Text>
                ) : null}
              </View>
            </Row>
          ) : null}
          <View style={styles.visibilityActions}>
            {photo.replicaState === 'failed' ? (
              <OutlineButton
                label={t('visibility.retry')}
                onPress={() => {
                  // Retrying is a Cloud action: without an account there is no upload to retry.
                  void requestSignIn('cloudStorage').then((ok) => {
                    if (ok) retryReplica([id]);
                  });
                }}
              />
            ) : null}
            <OutlineButton
              label={t('visibility.change')}
              onPress={() =>
                router.push(routes.permissionsBatch({ requestId: putSelection([id]) }))
              }
            />
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push(routes.permissions)}
              hitSlop={8}
              style={styles.permissionsLink}
            >
              <Text style={styles.fixLinkText}>{t('visibility.permissions')}</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.ink} />
            </Pressable>
          </View>
        </Section>

        <Section title={t('membership.title')}>
          <Row label={t('membership.topic')}>
            <Text style={styles.valueMuted}>{t('membership.none')}</Text>
          </Row>
          <Row label={t('membership.poi')} last>
            <PhotoPoiValue photoId={id} poiId={photo.poiId} lat={lat} lng={lng} />
          </Row>
        </Section>

        <View style={styles.actions}>
          <OutlineButton
            label={hasLocation ? t('actions.fix') : t('actions.fixAdd')}
            onPress={() => router.push(routes.fix([id]))}
            style={styles.action}
          />
          <PrimaryButton
            label={t('actions.share')}
            onPress={() =>
              router.push(routes.shareNew({ scope: 'manual', requestId: putSelection([id]) }))
            }
            style={styles.action}
          />
        </View>
      </View>
    </ScrollView>
  );
}

function BackButton({
  label,
  style,
}: {
  label: string;
  style?: React.ComponentProps<typeof View>['style'];
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={goBack}
      style={[styles.backButton, style]}
    >
      <Ionicons name="chevron-back" size={22} color={colors.ink} />
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <View>{children}</View>
    </View>
  );
}

function Row({ label, children, last }: { label: string; children: ReactNode; last?: boolean }) {
  return (
    <View style={[styles.row, last && styles.rowLast]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowValue}>{children}</View>
    </View>
  );
}

function Tag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text style={styles.tagText}>{label}</Text>
    </View>
  );
}

function CheckLine({ label }: { label: string }) {
  return (
    <View style={styles.checkLine}>
      <Ionicons name="checkmark" size={14} color={colors.ink} />
      <Text style={text.small}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  content: { paddingBottom: 32 },
  empty: { flex: 1, paddingHorizontal: spacing.gutter, gap: 8, backgroundColor: colors.ground },
  emptyBack: { marginBottom: spacing.lg },
  hero: { height: HERO_HEIGHT, backgroundColor: colors.surface2 },
  heroState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32 },
  heroStateTitle: { ...text.cardTitle, color: colors.inkSoft },
  heroStateReason: { ...text.caption, textAlign: 'center' },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    marginTop: -24,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.card,
    paddingTop: spacing.lg,
    paddingHorizontal: spacing.gutter,
    gap: spacing.lg,
  },
  titleBlock: { gap: 6 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: { flex: 1, fontSize: 22, fontWeight: '700', color: colors.ink },
  fixLink: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 8 },
  fixLinkText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28, flexWrap: 'wrap' },
  date: { fontSize: 14, color: colors.inkSoft },
  chip: {
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 6,
    backgroundColor: colors.ground,
    justifyContent: 'center',
  },
  chipText: { fontSize: 11 },
  storagePill: {
    marginLeft: 'auto',
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  storagePillText: { fontSize: 12, color: colors.ink },
  mapBox: {
    height: 160,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  mapBadge: {
    position: 'absolute',
    left: 10,
    top: 10,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mapBadgeText: { fontSize: 12, color: colors.ink },
  mapButton: {
    position: 'absolute',
    right: 10,
    bottom: 22,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  mapButtonText: { fontSize: 12, fontWeight: '500', color: colors.onInk },
  noLocation: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  noLocationText: { flex: 1, gap: 2 },
  addLocation: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  addLocationText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  section: { gap: 4 },
  sectionTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.ink },
  row: {
    minHeight: 42,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { fontSize: 14, color: colors.muted },
  rowValue: { flexShrink: 1, alignItems: 'flex-end' },
  value: { fontSize: 13, color: colors.ink, textAlign: 'right' },
  valueMuted: { fontSize: 13, color: colors.muted, textAlign: 'right' },
  valueWithTag: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  tag: {
    height: 18,
    paddingHorizontal: 6,
    borderRadius: 6,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  tagText: { fontSize: 10, color: colors.onInk },
  replicaValue: { alignItems: 'flex-end', gap: 2 },
  visibilityActions: { gap: 4, paddingTop: 8 },
  permissionsLink: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 40,
  },
  sourceCard: { gap: 10 },
  sourceHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sourceName: { fontSize: 15, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  sourcePath: { fontSize: 12, color: colors.muted, flexShrink: 1 },
  sourceLines: { gap: 6 },
  checkLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 20 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
});

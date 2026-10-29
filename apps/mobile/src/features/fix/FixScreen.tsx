import Ionicons from '@expo/vector-icons/Ionicons';
import { formatCoordinates, localParts, type LatLng } from '@hereandthen/core';
import { applyCorrection, clearCorrection, type CorrectionPatch } from '@hereandthen/db';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { tCount } from '@/i18n/count';
import { deviceName, formatCaptureDate } from '@/features/photo/format';
import { useThumbnail } from '@/features/gallery/thumbnails';
import { i18n } from '@/i18n';
import { enforceZones, tellMadePrivate } from '@/features/privacy-zones/made-private';
import type { PhotoRef } from '@/platform/media-index';
import type { MapCamera } from '@/platform/photo-map';
import { PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { HeadingControl } from './HeadingControl';
import { LocationPicker } from './LocationPicker';
import { useFixContext } from './useFixContext';

/** What the user chose for the heading. `none`: leave it as it is. */
type HeadingEdit =
  | { kind: 'none' }
  | { kind: 'set'; deg: number }
  /** Confirm "no heading": reviewed, no corrected heading. */
  | { kind: 'unknown' }
  /** Drop the correction and use the original's heading. */
  | { kind: 'restore' };

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * 08 补充位置与朝向, a modal for one photo or several (`ids`). It writes only the corrected
 * columns of the index (never EXIF, never the file) and only when the user presses save. A
 * suggested location from the same day is shown, and applies only when the user taps
 * "use this location".
 */
export function FixScreen({ ids }: { ids: string[] }) {
  const { t } = useTranslation('fix');
  const insets = useSafeAreaInsets();
  const { photos, suggestion, groupIds, fallbackCenter } = useFixContext(ids);
  const first = photos[0];
  const single = photos.length === 1;

  const initialName = single ? (first?.correctedPlaceName ?? '') : '';
  const [placed, setPlaced] = useState<LatLng | null>(null);
  const [headingEdit, setHeadingEdit] = useState<HeadingEdit>({ kind: 'none' });
  const [placeName, setPlaceName] = useState(initialName);
  const [applyGroup, setApplyGroup] = useState(false);
  const [scrollLocked, setScrollLocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [viewportKey, setViewportKey] = useState(0);
  const [viewportOverride, setViewportOverride] = useState<MapCamera | null>(null);

  const hasOriginalHeading = photos.some((p) => p.headingDeg != null);
  const allLocated = photos.length > 0 && photos.every((p) => p.effectiveLat != null);
  const current: LatLng | null =
    single && first?.effectiveLat != null && first.effectiveLng != null
      ? { lat: first.effectiveLat, lng: first.effectiveLng }
      : null;

  // Where the map opens: a typed or suggested spot, else the photo's own position, else the
  // suggestion, else the closest located photo in time, else the map's default.
  const viewport: MapCamera | undefined = useMemo(() => {
    if (viewportOverride) return viewportOverride;
    if (current) return { center: current, zoom: 16 };
    if (suggestion) return { center: { lat: suggestion.lat, lng: suggestion.lng }, zoom: 16 };
    if (fallbackCenter) return { center: fallbackCenter, zoom: 12 };
    return undefined;
    // `current` is derived from `first`, which only changes with the ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportOverride, suggestion, fallbackCenter, first]);

  const place = (position: LatLng, moveMap: boolean) => {
    setPlaced(position);
    if (moveMap) {
      setViewportOverride({ center: position, zoom: 16 });
      setViewportKey((k) => k + 1);
    }
  };

  // Heading shown on the map and in the card.
  const originalHeading = single ? (first?.headingDeg ?? null) : null;
  const shownHeading: number | null =
    headingEdit.kind === 'set'
      ? headingEdit.deg
      : headingEdit.kind === 'unknown'
        ? null
        : headingEdit.kind === 'restore'
          ? originalHeading
          : single
            ? (first?.effectiveHeadingDeg ?? null)
            : null;

  const nameChanged = placeName.trim() !== initialName.trim();
  const dirty = placed != null || headingEdit.kind !== 'none' || nameChanged;
  const hasCorrection = photos.some(
    (p) =>
      p.correctedLat != null ||
      p.correctedLng != null ||
      p.correctedHeadingDeg != null ||
      !!p.correctedPlaceName ||
      p.headingReviewed,
  );

  const save = () => {
    const patch: CorrectionPatch = {};
    if (placed) patch.location = placed;
    if (headingEdit.kind === 'set') {
      patch.headingDeg = headingEdit.deg;
      patch.headingReviewed = true;
    } else if (headingEdit.kind === 'unknown') {
      patch.headingDeg = null;
      patch.headingReviewed = true;
    } else if (headingEdit.kind === 'restore') {
      patch.headingDeg = null;
    }
    if (nameChanged) patch.placeName = placeName.trim() || null;
    const now = Date.now();
    try {
      const madePrivate = db.transaction((tx) => {
        applyCorrection(tx, { ids: photos.map((p) => p.id), patch, now });
        // The group gets the position and the place name, never the heading: a heading belongs
        // to one shot, a place to the outing.
        if (applyGroup && placed && groupIds.length > 0) {
          applyCorrection(tx, {
            ids: groupIds,
            now,
            patch: {
              location: placed,
              ...(nameChanged && placeName.trim() ? { placeName: placeName.trim() } : {}),
            },
          });
        }
        // A photo moved into a privacy zone must not stay on the public map.
        return placed ? enforceZones(tx, now) : 0;
      });
      tellMadePrivate(madePrivate, 'moved', () => router.back());
    } catch {
      setFailed(true);
    }
  };

  const confirmClear = () =>
    Alert.alert(t('clear.title'), t('clear.message'), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('clear.confirm'),
        style: 'destructive',
        onPress: () => {
          // Clearing the correction brings back the original position, which may be in a zone.
          const now = Date.now();
          const madePrivate = db.transaction((tx) => {
            clearCorrection(tx, { ids: photos.map((p) => p.id), now });
            return enforceZones(tx, now);
          });
          tellMadePrivate(madePrivate, 'moved', () => router.back());
        },
      },
    ]);

  const language = i18n.language || 'en';

  if (!first) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <Header title={t('title')} closeLabel={t('close')} />
        <Text style={[text.body, styles.pad]}>{t('notFound')}</Text>
      </View>
    );
  }

  const placedName = placeName.trim() || suggestionName(placed, suggestion);
  const locTag = placed ? t('tag.added') : allLocated ? t('tag.located') : t('tag.none');
  const hdTag =
    shownHeading != null
      ? t('tag.heading', { deg: Math.round(shownHeading) })
      : t('tag.headingUnknown');

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <Header title={t('title')} closeLabel={t('close')} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        scrollEnabled={!scrollLocked}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.photoRow}>
          <View style={styles.thumb}>
            <FixThumb sourceKind={first.sourceKind} sourceId={first.sourceId} />
          </View>
          <View style={styles.photoInfo}>
            <Text style={styles.photoTitle}>
              {single
                ? summary(first, language, t('timeUnknown'))
                : tCount(t, 'photos', photos.length)}
            </Text>
            {single ? (
              <Text style={text.caption} numberOfLines={1}>
                {deviceName(first.make, first.model) ?? ''}
              </Text>
            ) : (
              <Text style={text.caption} numberOfLines={1}>
                {summary(first, language, t('timeUnknown'))}
              </Text>
            )}
            <View style={styles.tags}>
              <Tag label={locTag} filled={placed != null || allLocated} />
              <Tag label={hdTag} filled={shownHeading != null} />
            </View>
          </View>
        </View>

        {placed ? (
          <InfoCard icon="checkmark">
            <Text style={styles.cardText}>
              {t('placed.label')}{' '}
              {placedName ? <Text style={styles.cardStrong}>{placedName}</Text> : null}
              {'\n'}
              <MonoText style={styles.coords}>{formatCoordinates(placed)}</MonoText>
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPlaced(null)}
              style={styles.outlineAction}
            >
              <Text style={styles.outlineActionText}>{t('placed.undo')}</Text>
            </Pressable>
          </InfoCard>
        ) : suggestion ? (
          <InfoCard icon="time-outline">
            <Text style={styles.cardText}>
              {suggestion.device
                ? t('suggestion.withDevice', {
                    time: clock(suggestion.fromTakenAt, suggestion.fromTakenOffsetMin),
                    device: suggestion.device,
                  })
                : t('suggestion.plain', {
                    time: clock(suggestion.fromTakenAt, suggestion.fromTakenOffsetMin),
                  })}
              {'\n'}
              <Text style={styles.cardStrong}>
                {suggestion.placeName ?? formatCoordinates(suggestion)}
              </Text>
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                place({ lat: suggestion.lat, lng: suggestion.lng }, true);
                if (!placeName.trim() && suggestion.placeName) setPlaceName(suggestion.placeName);
              }}
              style={styles.filledAction}
            >
              <Text style={styles.filledActionText}>{t('suggestion.use')}</Text>
            </Pressable>
          </InfoCard>
        ) : current ? (
          <InfoCard icon="location-outline">
            <Text style={styles.cardText}>
              {t('current.label')}
              {'\n'}
              <MonoText style={styles.coords}>{formatCoordinates(current)}</MonoText>
            </Text>
          </InfoCard>
        ) : null}

        <LocationPicker
          viewport={viewport}
          viewportKey={viewportKey}
          placed={placed}
          hasCurrent={current != null}
          headingDeg={shownHeading}
          onPlace={(p) => place(p, false)}
          onTouching={setScrollLocked}
        />

        <HeadingControl
          value={shownHeading}
          onChange={(deg) => setHeadingEdit({ kind: 'set', deg })}
          onUnknown={() => setHeadingEdit({ kind: hasOriginalHeading ? 'restore' : 'unknown' })}
          hasOriginalHeading={hasOriginalHeading}
          onTouching={setScrollLocked}
          unknownChosen={headingEdit.kind === 'unknown' || headingEdit.kind === 'restore'}
        />

        <View style={styles.nameField}>
          <Text style={styles.nameLabel}>{t('placeName.label')}</Text>
          <TextInput
            value={placeName}
            onChangeText={setPlaceName}
            placeholder={t('placeName.placeholder')}
            placeholderTextColor={colors.muted}
            style={styles.nameInput}
          />
        </View>

        {placed && groupIds.length > 0 ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: applyGroup }}
            onPress={() => setApplyGroup((v) => !v)}
            style={styles.groupRow}
          >
            <Ionicons
              name={applyGroup ? 'checkbox' : 'square-outline'}
              size={24}
              color={colors.ink}
            />
            <View style={styles.flex}>
              <Text style={styles.groupLabel}>{tCount(t, 'group.label', groupIds.length)}</Text>
              <Text style={text.caption}>{t('group.hint')}</Text>
            </View>
          </Pressable>
        ) : null}

        <Text style={text.caption}>{t('note')}</Text>

        {hasCorrection ? (
          <Pressable accessibilityRole="button" onPress={confirmClear} style={styles.clear}>
            <Text style={styles.clearText}>{t('clear.button')}</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {failed ? <Text style={styles.error}>{t('saveFailed')}</Text> : null}
        <PrimaryButton label={t('save')} onPress={save} disabled={!dirty} />
      </View>
    </View>
  );
}

function suggestionName(
  placed: LatLng | null,
  s: { lat: number; lng: number; placeName: string | null } | null,
) {
  return placed && s && s.placeName && s.lat === placed.lat && s.lng === placed.lng
    ? s.placeName
    : null;
}

/** `2026-09-13 15:20`, or the fallback when the capture time is unknown. */
function summary(
  p: { takenAt: number | null; takenOffsetMin: number | null },
  language: string,
  unknown: string,
): string {
  return p.takenAt != null ? formatCaptureDate(p.takenAt, p.takenOffsetMin, language) : unknown;
}

function clock(takenAt: number, offsetMin: number | null): string {
  const p = localParts(takenAt, offsetMin, { fallbackOffsetMin: -new Date().getTimezoneOffset() });
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

function FixThumb(ref: { sourceKind: PhotoRef['sourceKind']; sourceId: string }) {
  const thumb = useThumbnail(ref);
  return thumb.status === 'ready' ? (
    <Image source={{ uri: thumb.uri }} contentFit="cover" style={StyleSheet.absoluteFill} />
  ) : (
    <Ionicons name="image-outline" size={22} color={colors.muted} />
  );
}

function Header({ title, closeLabel }: { title: string; closeLabel: string }) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        onPress={() => router.back()}
        style={styles.close}
      >
        <Ionicons name="close" size={22} color={colors.ink} />
      </Pressable>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.close} />
    </View>
  );
}

function Tag({ label, filled }: { label: string; filled: boolean }) {
  return (
    <View style={[styles.tag, filled && styles.tagFilled]}>
      <Text style={[styles.tagText, filled && styles.tagTextFilled]}>{label}</Text>
    </View>
  );
}

function InfoCard({
  icon,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  children: React.ReactNode;
}) {
  return (
    <View style={styles.infoCard}>
      <Ionicons name={icon} size={18} color={colors.ink} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: spacing.gutter },
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: 12 },
  header: {
    height: 44,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  close: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoInfo: { flex: 1, gap: 4 },
  photoTitle: { fontSize: 14, fontWeight: '500', color: colors.ink },
  tags: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tag: {
    height: 20,
    paddingHorizontal: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  tagFilled: { backgroundColor: colors.ink, borderColor: colors.ink },
  tagText: { fontSize: 11, color: colors.ink },
  tagTextFilled: { color: colors.onInk },
  infoCard: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: radii.control,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
  },
  cardText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.inkSoft },
  cardStrong: { color: colors.ink, fontWeight: '500' },
  coords: { fontSize: 12 },
  filledAction: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: radii.inset,
    backgroundColor: colors.ink,
    justifyContent: 'center',
  },
  filledActionText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  outlineAction: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  outlineActionText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  nameField: { gap: 6 },
  nameLabel: { fontSize: 13, fontWeight: '500', color: colors.inkSoft },
  nameInput: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: 15,
    color: colors.ink,
  },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  groupLabel: { fontSize: 14, color: colors.ink },
  clear: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  clearText: { fontSize: 14, fontWeight: '500', color: colors.error },
  footer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: 8,
    gap: 8,
    backgroundColor: colors.ground,
  },
  error: { fontSize: 13, color: colors.error, textAlign: 'center' },
});

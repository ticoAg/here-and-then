import Ionicons from '@expo/vector-icons/Ionicons';
import {
  circleRing,
  defaultZoneRadius,
  PRIVACY_ZONE_RADII_M,
  validateZoneDraft,
  zoomForRadius,
  type LatLng,
} from '@hereandthen/core';
import { photosInsideZone, photosNearZoneQuery, privacyZoneByIdQuery } from '@hereandthen/db';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { useAccount } from '@/features/account/account-store';
import { useDebounced } from '@/features/map/useDebounced';
import { useDevicePosition } from '@/features/poi/useDevicePosition';
import { tCount } from '@/i18n/count';
import { appConfig } from '@/platform/app-config';
import { PhotoMap, type MapCameraTarget, type MapPhoto } from '@/platform/photo-map';
import { PrimaryButton } from '@/ui/Buttons';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { PRIVACY_ZONE_KINDS, ZONE_KIND_ICONS, type PrivacyZoneKind } from './zone-kinds';
import { removeZone, saveZone } from './zone-actions';

const MAP_HEIGHT = 300;
const FIT_PADDING = { top: 40, right: 40, bottom: 40, left: 40 };
/** No photos on the zone map; a constant, so the map is not handed new data on every render. */
const NO_PHOTOS: readonly MapPhoto[] = [];

/** Zone centres are compared and counted at about one metre. */
const key = (p: LatLng, radiusM: number) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)},${radiusM}`;

function ringBounds(center: LatLng, radiusM: number) {
  const ring = circleRing(center, radiusM, 16);
  return {
    south: Math.min(...ring.map((p) => p.lat)),
    north: Math.max(...ring.map((p) => p.lat)),
    west: Math.min(...ring.map((p) => p.lng)),
    east: Math.max(...ring.map((p) => p.lng)),
  };
}

/**
 * 隐私区域 editor: add (`zoneId` null) or edit a zone. The centre is the middle of the map under a
 * fixed pin; the radius is one of the presets and is drawn as a circle on the map. The preview
 * says how many photos are inside. Saving applies the zone to the photos at once (public photos
 * inside become Cloud private) and tells the user how many.
 */
export function ZoneEditorScreen({ zoneId }: { zoneId: string | null }) {
  const { t } = useTranslation('privacyZones');
  const insets = useSafeAreaInsets();
  const account = useAccount((s) => s.status);

  const existing = useMemo(
    () => (zoneId ? (privacyZoneByIdQuery(db, zoneId).all()[0] ?? null) : null),
    [zoneId],
  );

  const [kind, setKind] = useState<PrivacyZoneKind>(existing?.kind ?? 'home');
  const [name, setName] = useState(existing?.name ?? t('kind.home'));
  const [nameTouched, setNameTouched] = useState(existing != null);
  const [radiusM, setRadiusM] = useState(existing?.radiusM ?? defaultZoneRadius('home'));
  const [radiusTouched, setRadiusTouched] = useState(existing != null);
  const [center, setCenter] = useState<LatLng | null>(
    existing ? { lat: existing.lat, lng: existing.lng } : null,
  );
  const [target, setTarget] = useState<MapCameraTarget | undefined>(undefined);
  const [scrollLocked, setScrollLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [locateNote, setLocateNote] = useState<'unavailable' | 'denied' | null>(null);

  // Where the map opens: on the zone, else (below) on the device once its position is known.
  const initialViewport = useMemo(
    () =>
      existing
        ? {
            center: { lat: existing.lat, lng: existing.lng },
            zoom: zoomForRadius(existing.lat, existing.radiusM, MAP_HEIGHT),
          }
        : undefined,
    [existing],
  );
  const mapReady = useRef(false);
  const moved = useRef(false);
  const locateRequested = useRef(false);
  // Every move of the camera needs a key nobody used before.
  const targetSeq = useRef(0);

  const { position, request } = useDevicePosition(true);
  const flyToDevice = (at: LatLng) => {
    setTarget({ key: `device-${++targetSeq.current}`, center: at, zoom: 16 });
  };
  useEffect(() => {
    if (position.state !== 'ok') return;
    // A new zone starts where the user is, unless they already moved the map; the 当前位置 button
    // always goes there.
    if (locateRequested.current || (!existing && !moved.current)) {
      locateRequested.current = false;
      setLocateNote(null);
      flyToDevice(position.at);
    }
    // `flyToDevice` only reads the counter; the effect runs when the position arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position]);

  const locate = async () => {
    if (position.state === 'ok') {
      setLocateNote(null);
      flyToDevice(position.at);
    } else if (position.state === 'denied' && position.canAsk) {
      locateRequested.current = true;
      await request();
    } else if (position.state === 'denied') {
      setLocateNote('denied');
    } else {
      setLocateNote('unavailable');
    }
  };

  const chooseKind = (next: PrivacyZoneKind) => {
    setKind(next);
    if (!nameTouched) setName(next === 'other' ? '' : t(`kind.${next}`));
    if (!radiusTouched) setRadiusM(defaultZoneRadius(next));
  };

  const chooseRadius = (next: number) => {
    setRadiusM(next);
    setRadiusTouched(true);
    // Show the whole circle.
    if (center) {
      setTarget({
        key: `radius-${++targetSeq.current}`,
        bounds: ringBounds(center, next),
        padding: FIT_PADDING,
      });
    }
  };

  // Photos inside, counted a moment after the map stopped moving.
  const countKey = useDebounced(center ? key(center, radiusM) : null, 250);
  const inside = useMemo(() => {
    if (!countKey) return null;
    const [lat, lng, radius] = countKey.split(',').map(Number) as [number, number, number];
    const zone = { lat, lng, radiusM: radius };
    const rows = photosInsideZone(photosNearZoneQuery(db, zone).all(), zone);
    return {
      total: rows.length,
      public: rows.filter((r) => r.storageState === 'cloudPublic').length,
    };
  }, [countKey]);

  const circle = useMemo(() => (center ? { center, radiusM } : undefined), [center, radiusM]);

  const validation = validateZoneDraft({
    name,
    lat: center?.lat ?? null,
    lng: center?.lng ?? null,
    radiusM,
  });

  const save = () => {
    if (!validation.ok || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const { madePrivate } = saveZone({ id: zoneId, input: { ...validation.zone, kind } });
      if (madePrivate > 0) {
        Alert.alert(t('enforced.title'), tCount(t, 'enforced.message', madePrivate), [
          { text: t('enforced.ok'), onPress: () => router.back() },
        ]);
      } else {
        router.back();
      }
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  const confirmDelete = () =>
    Alert.alert(t('delete.title'), t('delete.message'), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('delete.confirm'),
        style: 'destructive',
        onPress: () => {
          if (zoneId) removeZone(zoneId);
          router.back();
        },
      },
    ]);

  const title = zoneId ? t('title.edit') : t('title.new');

  if (zoneId && !existing) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <Header title={title} backLabel={t('common:back')} />
        <Text style={[text.body, styles.pad]}>{t('notFound')}</Text>
      </View>
    );
  }

  const presets: number[] = (PRIVACY_ZONE_RADII_M as readonly number[]).includes(radiusM)
    ? [...PRIVACY_ZONE_RADII_M]
    : [...PRIVACY_ZONE_RADII_M, radiusM].sort((a, b) => a - b);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <Header title={title} backLabel={t('common:back')} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        scrollEnabled={!scrollLocked}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.field}>
          <Text style={styles.label}>{t('name.label')}</Text>
          <TextInput
            value={name}
            onChangeText={(v) => {
              setName(v);
              setNameTouched(true);
            }}
            placeholder={t('name.placeholder')}
            placeholderTextColor={colors.placeholder}
            maxLength={30}
            style={styles.input}
          />
        </View>

        <View
          style={styles.kinds}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('kind.label')}
        >
          {PRIVACY_ZONE_KINDS.map((k) => {
            const selected = k === kind;
            return (
              <Pressable
                key={k}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => chooseKind(k)}
                style={[styles.kind, selected && styles.kindSelected]}
              >
                <Ionicons
                  name={ZONE_KIND_ICONS[k]}
                  size={18}
                  color={selected ? colors.onInk : colors.ink}
                />
                <Text style={[styles.kindText, selected && styles.kindTextSelected]}>
                  {t(`kind.${k}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View
          style={styles.map}
          onTouchStart={() => {
            moved.current = true;
            setScrollLocked(true);
          }}
          onTouchEnd={() => setScrollLocked(false)}
          onTouchCancel={() => setScrollLocked(false)}
        >
          <PhotoMap
            photos={NO_PHOTOS}
            initialViewport={initialViewport}
            cameraTarget={target}
            circle={circle}
            onReady={() => {
              mapReady.current = true;
            }}
            onViewportChange={(v) => {
              if (mapReady.current) setCenter(v.center);
            }}
          />
          <View pointerEvents="none" style={styles.pinLayer}>
            <Ionicons name="location" size={40} color={colors.ink} style={styles.pin} />
          </View>
          <View pointerEvents="none" style={styles.hint}>
            <Text style={styles.hintText}>{t('map.hint')}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => void locate()} style={styles.locate}>
            <Ionicons name="locate" size={18} color={colors.onInk} />
            <Text style={styles.locateText}>{t('map.locate')}</Text>
          </Pressable>
        </View>
        {locateNote ? (
          <View style={styles.locateNote}>
            <Text style={[text.caption, styles.flex]}>{t(`map.locate_${locateNote}`)}</Text>
            {locateNote === 'denied' ? (
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
                <Text style={styles.link}>{t('common:openSettings')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.field}>
          <Text style={styles.label}>{t('radius.label')}</Text>
          <View style={styles.radii} accessibilityRole="radiogroup">
            {presets.map((r) => {
              const selected = r === radiusM;
              return (
                <Pressable
                  key={r}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => chooseRadius(r)}
                  style={[styles.radius, selected && styles.kindSelected]}
                >
                  <MonoText style={[styles.radiusText, selected && styles.kindTextSelected]}>
                    {r >= 1000 ? `${r / 1000} km` : `${r} m`}
                  </MonoText>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.preview}>
          <Ionicons name="images-outline" size={18} color={colors.ink} />
          <View style={styles.flex}>
            <Text style={styles.previewText}>
              {inside ? tCount(t, 'preview.count', inside.total) : t('preview.none')}
            </Text>
            {inside && inside.public > 0 ? (
              <Text style={text.caption}>{tCount(t, 'preview.public', inside.public)}</Text>
            ) : null}
          </View>
        </View>

        <Text style={text.caption}>{t('note')}</Text>
        {appConfig.features.cloud && account !== 'signedIn' ? (
          <Text style={text.caption}>{t('noteSignedOut')}</Text>
        ) : null}

        {zoneId ? (
          <Pressable accessibilityRole="button" onPress={confirmDelete} style={styles.delete}>
            <Text style={styles.deleteText}>{t('delete.button')}</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {!validation.ok && validation.problem === 'name' ? (
          <Text style={text.caption}>{t('errors.name')}</Text>
        ) : null}
        {failed ? <Text style={styles.error}>{t('errors.saveFailed')}</Text> : null}
        <PrimaryButton label={t('save')} onPress={save} disabled={!validation.ok || saving} />
      </View>
    </View>
  );
}

function Header({ title, backLabel }: { title: string; backLabel: string }) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        onPress={() => router.back()}
        style={styles.back}
      >
        <Ionicons name="chevron-back" size={24} color={colors.ink} />
      </Pressable>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.back} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: spacing.gutter },
  screen: { flex: 1, backgroundColor: colors.ground },
  header: {
    height: 44,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: 14 },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: '500', color: colors.inkSoft },
  input: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: 15,
    color: colors.ink,
  },
  kinds: { flexDirection: 'row', gap: 8 },
  kind: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  kindSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  kindText: { fontSize: 14, color: colors.ink },
  kindTextSelected: { color: colors.onInk },
  map: {
    height: MAP_HEIGHT,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  pinLayer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // The pin's tip is at the centre of the map: lift the icon by half its height.
  pin: { marginTop: -40 },
  hint: {
    position: 'absolute',
    left: 10,
    right: 10,
    top: 10,
    minHeight: 28,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.chip + 6,
    backgroundColor: 'rgba(19, 23, 20, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintText: { fontSize: 12, color: colors.onInk, textAlign: 'center' },
  locate: {
    position: 'absolute',
    right: 10,
    bottom: 26,
    height: 40,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
  },
  locateText: { fontSize: 13, fontWeight: '500', color: colors.onInk },
  locateNote: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { fontSize: 13, fontWeight: '500', color: colors.link },
  radii: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  radius: {
    minWidth: 60,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.inset,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  radiusText: { fontSize: 14 },
  preview: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radii.control,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
  },
  previewText: { fontSize: 14, color: colors.ink },
  delete: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  deleteText: { fontSize: 14, fontWeight: '500', color: colors.error },
  footer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: 8,
    gap: 8,
    backgroundColor: colors.ground,
  },
  error: { fontSize: 13, color: colors.error, textAlign: 'center' },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import { localDateParts, localDayEndMs, localDayStartMs } from '@hereandthen/core';
import {
  pois,
  unassignedPhotoCountQuery,
  type PlannedPlace,
  type StorageState,
} from '@hereandthen/db';
import { eq } from 'drizzle-orm';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { i18n } from '@/i18n';
import { tCount } from '@/i18n/count';
import { plannedPlacesFromDrafts } from '@/features/public-blog/planned-places';
import { dropPlannedPlaces, peekPlannedPlaces } from '@/navigation/planned-places-handoff';
import { parseNewTripParams, routes } from '@/navigation/routes';
import {
  consumePickerResult,
  newRequestId,
  usePickerResult,
  type PoiPickResult,
} from '@/navigation/picker-result';
import { useBatteryOptimization } from '@/features/track/battery';
import { trackRecorder } from '@/platform/track-recorder';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { useActiveTrip } from './active-trip';
import { DatePickerModal, type PickedDate } from './DatePickerModal';
import { deviceOffsetMin } from './format';
import { pickPoiName } from './poi-name';
import { clearSuggestionHandoff, peekSuggestionHandoff } from './suggestion-handoff';
import {
  ActiveTripExistsError,
  createBackfillTrip,
  startTravelMode,
  type TrackStart,
} from './trip-actions';

type Visibility = StorageState;

const VISIBILITIES: { id: Visibility; enabled: boolean }[] = [
  { id: 'localOnly', enabled: true },
  // Cloud visibility arrives with the cloud in M3: shown, not selectable.
  { id: 'cloudPrivate', enabled: false },
  { id: 'cloudPublic', enabled: false },
];

const dateKey = (d: PickedDate) => d.year * 10_000 + d.month * 100 + d.day;

/**
 * 16 开始旅程: name, the three automatic options, default visibility, planned places, and either
 * "开始旅行模式" (a trip that starts now) or, with `mode=backfill`, a date range for a journey
 * that is over.
 */
export function NewTripScreen() {
  const { t } = useTranslation('trips');
  const insets = useSafeAreaInsets();
  const params = parseNewTripParams(useLocalSearchParams());
  const backfill = params.backfill;
  const handoff = backfill ? peekSuggestionHandoff(params.start, params.end) : null;
  const active = useActiveTrip();
  const offset = deviceOffsetMin();
  const trackSupported = trackRecorder.isSupported();

  const [name, setName] = useState(handoff?.name ?? '');
  const [autoPhotos, setAutoPhotos] = useState(true);
  const [autoPoi, setAutoPoi] = useState(true);
  const [recordTrack, setRecordTrack] = useState(trackSupported);
  const [visibility, setVisibility] = useState<Visibility>('localOnly');
  const [planned, setPlanned] = useState<PlannedPlace[]>([]);
  /** The planned places came from a copied route or a place page (`plannedRequestId`). */
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Backfill range, as local calendar days.
  const [today] = useState(() => localDateParts(Date.now(), deviceOffsetMin()));
  const [start, setStart] = useState<PickedDate>(() =>
    params.start != null ? localDateParts(params.start, offset) : shiftDay(today, -1),
  );
  const [end, setEnd] = useState<PickedDate>(() =>
    params.end != null ? localDateParts(params.end, offset) : shiftDay(today, -1),
  );
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const rangeValid = dateKey(end) >= dateKey(start);
  const startMs = localDayStartMs(start, offset);
  const endMs = localDayEndMs(end, offset);
  const photosInRange = useMemo(() => {
    if (!backfill || !rangeValid) return null;
    return unassignedPhotoCountQuery(db, { fromMs: startMs, toMs: endMs }).all()[0]?.n ?? 0;
  }, [backfill, rangeValid, startMs, endMs]);

  // The track needs the battery optimization off to survive for hours; the guide is the track feature's.
  const battery = useBatteryOptimization();

  // Planned places come back from the place picker through the picker-result store.
  const [requestId] = useState(newRequestId);
  const picked = usePickerResult<PoiPickResult>(requestId);
  useEffect(() => {
    if (!picked) return;
    consumePickerResult(requestId);
    // Applying the answer of another screen: an external event, so state is set from the effect.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!picked.poiId) return;
    const row = db.select().from(pois).where(eq(pois.id, picked.poiId)).get();
    if (!row) return;
    const placeName = pickPoiName(row.names, i18n.language) ?? t('new.unnamedPlace');
    setPlanned((list) =>
      list.some((p) => p.poiId === row.id) ? list : [...list, { name: placeName, poiId: row.id }],
    );
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [picked, requestId, t]);

  // Places handed over by 复制路线 / 加入旅程计划 become planned places (docs/tech-stack.md 7.4).
  // Read once: the list is dropped when it was applied, and strict mode's second run is skipped.
  const handedOver = useRef(false);
  const { plannedRequestId } = params;
  useEffect(() => {
    if (handedOver.current) return;
    const drafts = peekPlannedPlaces(plannedRequestId);
    if (!drafts) return;
    handedOver.current = true;
    plannedPlacesFromDrafts(drafts).then(
      (places) => {
        dropPlannedPlaces(plannedRequestId);
        if (places.length === 0) return;
        setPlanned((list) => [
          ...list,
          ...places.filter(
            (p) => !list.some((x) => (p.poiId ? x.poiId === p.poiId : x.name === p.name)),
          ),
        ]);
        setCopied(true);
      },
      () => dropPlannedPlaces(plannedRequestId),
    );
  }, [plannedRequestId]);

  const suggestions = useMemo(() => {
    const month = t(`timeline:months.${today.month}`);
    const list: string[] = [];
    if (planned.length > 0) list.push(planned.map((p) => p.name).join(' · '));
    list.push(t('new.suggestMonth', { month }));
    list.push(t('new.suggestDate', { month, day: today.day }));
    return list;
  }, [planned, today, t]);

  const trimmed = name.trim();
  const blockedByActive = !backfill && active != null;
  const canSubmit = trimmed.length > 0 && !busy && !blockedByActive && (!backfill || rangeValid);

  const trackProblem = (track: TrackStart) => {
    const message =
      track.outcome === 'denied'
        ? t('new.trackDenied')
        : track.outcome === 'failed'
          ? t('new.trackFailed')
          : track.outcome === 'recording' && track.notificationsHidden
            ? t('new.trackNoNotification')
            : track.outcome === 'recording' && track.locationOff
              ? t('new.trackLocationOff')
              : null;
    if (message) Alert.alert(t('new.trackSkippedTitle'), message);
  };

  const submit = async () => {
    if (!canSubmit) return;
    Keyboard.dismiss();
    setBusy(true);
    setError(null);
    try {
      if (backfill) {
        const id = createBackfillTrip({
          name: trimmed,
          startAt: startMs,
          endAt: endMs,
          defaultVisibility: visibility,
          plannedPlaces: planned,
          suggestion: handoff
            ? { key: handoff.key, startAt: handoff.startAt, endAt: handoff.endAt }
            : undefined,
        });
        clearSuggestionHandoff();
        router.replace(routes.trip(id));
      } else {
        const result = await startTravelMode({
          name: trimmed,
          autoAddPhotos: autoPhotos,
          autoPoi,
          recordTrack: recordTrack && trackSupported,
          defaultVisibility: visibility,
          plannedPlaces: planned,
        });
        router.replace(routes.trip(result.tripId));
        trackProblem(result.track);
      }
    } catch (e) {
      setError(
        e instanceof ActiveTripExistsError
          ? t('new.activeExists', { name: e.trip.name })
          : t('new.error'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => (router.canGoBack() ? router.back() : router.replace(routes.trips))}
          style={styles.cancel}
        >
          <Text style={styles.cancelText}>{t('common:cancel')}</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.headerTitle}>
          {backfill ? t('new.backfillTitle') : t('new.title')}
        </Text>
        <View style={styles.cancel} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.section}>
          <Text style={text.label}>{t('new.nameLabel')}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            accessibilityLabel={t('new.nameLabel')}
            placeholder={t('new.namePlaceholder')}
            placeholderTextColor={colors.muted}
            returnKeyType="done"
            style={styles.input}
          />
          <View style={styles.suggestRow}>
            <Text style={text.caption}>{t('new.suggestions')}</Text>
            {suggestions.map((s) => (
              <Pressable
                key={s}
                accessibilityRole="button"
                onPress={() => setName(s)}
                style={styles.suggestChip}
              >
                <Text numberOfLines={1} style={styles.suggestChipText}>
                  {s}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {blockedByActive ? (
          <Notice
            tone="warn"
            action={{
              label: t('new.openActive'),
              onPress: () => router.replace(routes.trip(active.id)),
            }}
          >
            {t('new.activeExists', { name: active.name })}
          </Notice>
        ) : null}

        {backfill ? (
          <View style={styles.section}>
            <Text style={text.label}>{t('new.rangeTitle')}</Text>
            <View style={styles.card}>
              <DateRow
                label={t('new.rangeStart')}
                date={start}
                onPress={() => setPicking('start')}
              />
              <View style={styles.divider} />
              <DateRow label={t('new.rangeEnd')} date={end} onPress={() => setPicking('end')} />
            </View>
            {!rangeValid ? (
              <Text style={styles.invalid}>{t('new.rangeInvalid')}</Text>
            ) : photosInRange != null ? (
              <Text style={text.caption}>{tCount(t, 'new.rangePreview', photosInRange)}</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={text.label}>{t('new.optionsTitle')}</Text>
            <View style={styles.card}>
              <SwitchRow label={t('new.photos')} value={autoPhotos} onChange={setAutoPhotos} />
              <View style={styles.divider} />
              <SwitchRow label={t('new.poi')} value={autoPoi} onChange={setAutoPoi} />
              <View style={styles.divider} />
              <SwitchRow
                label={t('new.track')}
                hint={trackSupported ? t('new.trackHint') : t('new.trackUnsupported')}
                value={recordTrack && trackSupported}
                disabled={!trackSupported}
                onChange={setRecordTrack}
              />
            </View>
            {trackSupported && recordTrack && battery?.status === 'optimized' ? (
              <Notice
                tone="warn"
                action={{
                  label: t('new.batteryAction'),
                  onPress: () => router.push(routes.batteryGuide),
                }}
              >
                {t('new.battery')}
              </Notice>
            ) : null}
          </View>
        )}

        <View style={styles.section}>
          <Text style={text.label}>{t('new.visibilityTitle')}</Text>
          <View accessibilityRole="radiogroup" style={styles.segmented}>
            {VISIBILITIES.map((v) => {
              const selected = visibility === v.id;
              return (
                <Pressable
                  key={v.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: !v.enabled }}
                  disabled={!v.enabled}
                  onPress={() => setVisibility(v.id)}
                  style={[styles.segment, selected && styles.segmentOn]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      selected && { fontWeight: '700' },
                      !v.enabled && { color: colors.faint },
                    ]}
                  >
                    {t(`visibility.${v.id}`)}
                  </Text>
                  {!v.enabled ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{t('new.visibilityBadge')}</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Text style={text.caption}>{t('new.visibilityHint')}</Text>
        </View>

        <View style={styles.section}>
          <Text style={text.label}>{t('new.plannedTitle')}</Text>
          {copied && planned.length > 0 ? (
            <Text style={text.caption}>{t('publicBlog:plannedFromRoute')}</Text>
          ) : null}
          <View style={styles.plannedRow}>
            {planned.map((p) => (
              <View key={p.poiId ?? p.name} style={styles.planned}>
                <Text style={styles.plannedText}>{p.name}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('new.removePlace', { name: p.name })}
                  hitSlop={8}
                  onPress={() => setPlanned((list) => list.filter((x) => x !== p))}
                >
                  <Ionicons name="close" size={14} color={colors.muted} />
                </Pressable>
              </View>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(routes.pickPoi({ purpose: 'event', requestId }))}
              style={styles.addPlace}
            >
              <Ionicons name="add" size={14} color={colors.ink} />
              <Text style={styles.addPlaceText}>{t('new.addPlace')}</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        {error ? <Text style={styles.invalid}>{error}</Text> : null}
        <Text style={styles.footnote}>
          {backfill ? t('new.backfillFootnote') : t('new.footnote')}
        </Text>
        {canSubmit ? (
          <Pressable accessibilityRole="button" onPress={submit} style={styles.start}>
            {!backfill ? <View style={styles.startDot} /> : null}
            <Text style={styles.startText}>{backfill ? t('new.create') : t('new.start')}</Text>
          </Pressable>
        ) : (
          <View
            accessibilityRole="button"
            accessibilityState={{ disabled: true }}
            style={styles.startOff}
          >
            <Text style={styles.startOffText}>
              {trimmed.length === 0
                ? t('new.needName')
                : backfill && !rangeValid
                  ? t('new.invalidRange')
                  : backfill
                    ? t('new.create')
                    : t('new.start')}
            </Text>
          </View>
        )}
      </View>

      {picking ? (
        <DatePickerModal
          value={picking === 'end' ? end : start}
          min={picking === 'end' ? start : undefined}
          onSelect={(d) => {
            if (picking === 'start') {
              setStart(d);
              if (dateKey(end) < dateKey(d)) setEnd(d);
            } else {
              setEnd(d);
            }
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}

function shiftDay(d: PickedDate, delta: number): PickedDate {
  const moved = new Date(Date.UTC(d.year, d.month - 1, d.day + delta));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

function DateRow({
  label,
  date,
  onPress,
}: {
  label: string;
  date: PickedDate;
  onPress: () => void;
}) {
  const { t } = useTranslation('trips');
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.dateValue}>
        <Text style={styles.rowLabel}>
          {t('new.fullDate', {
            year: date.year,
            month: t(`timeline:months.${date.month}`),
            day: date.day,
          })}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.faint} />
      </View>
    </Pressable>
  );
}

function SwitchRow({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={[styles.row, hint ? styles.rowTall : null]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={text.caption}>{hint}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.ink }}
        thumbColor={colors.onInk}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  header: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cancel: { width: 64, height: 44, justifyContent: 'center' },
  cancelText: { fontSize: 15, color: colors.ink },
  headerTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 8, paddingBottom: 16, gap: 16 },
  section: { gap: 8 },
  input: {
    height: 48,
    paddingHorizontal: 14,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    fontSize: 16,
    color: colors.ink,
  },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  suggestChip: {
    height: 30,
    maxWidth: '100%',
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  suggestChipText: { fontSize: 12, color: colors.ink },
  card: { paddingHorizontal: 14, borderRadius: radii.card, backgroundColor: colors.card },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowTall: { minHeight: 64 },
  rowLabel: { fontSize: 15, color: colors.ink },
  dateValue: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  divider: { height: 1, backgroundColor: colors.divider },
  invalid: { fontSize: 12, color: colors.error },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.tile,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  badge: {
    height: 16,
    paddingHorizontal: 5,
    borderRadius: 8,
    backgroundColor: colors.surface2,
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, color: colors.inkSoft },
  plannedRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  planned: {
    height: 32,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  plannedText: { fontSize: 13, color: colors.ink },
  addPlace: {
    height: 32,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.placeholder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  addPlaceText: { fontSize: 13, color: colors.ink },
  footer: { paddingHorizontal: spacing.gutter, paddingTop: 8, gap: 8 },
  footnote: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  start: {
    height: 52,
    borderRadius: radii.control,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  startDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FB923C' },
  startText: { fontSize: 16, fontWeight: '700', color: colors.onInk },
  startOff: {
    height: 52,
    borderRadius: radii.control,
    backgroundColor: colors.borderSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startOffText: { fontSize: 16, fontWeight: '700', color: colors.inkSoft },
});

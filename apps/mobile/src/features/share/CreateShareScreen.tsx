import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DEFAULT_P2P_OPTIONS,
  P2P_MAX_ITEMS,
  dayHistogram,
  defaultTimeRange,
  localDateParts,
  localDayEndMs,
  localDayStartMs,
  type P2pScope,
  type P2pSelectionOptions,
} from '@hereandthen/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { DatePickerModal, type PickedDate } from '@/features/trips/DatePickerModal';
import { deviceOffsetMin } from '@/features/trips/format';
import { formatCoarseCoords } from '@/features/timeline/format';
import { tCount } from '@/i18n/count';
import { routes, type parseShareNewParams } from '@/navigation/routes';
import { dropSelection, peekSelection } from '@/navigation/selection-handoff';
import type { P2pCapabilities, P2pQuality } from '@/platform/p2p';
import { PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import {
  buildSharePlan,
  useShareLibrary,
  useShareSelection,
  type ShareLibrary,
} from './candidates';
import { PickPhotosModal, ThumbFill } from './PickPhotosModal';
import {
  confirmDialog,
  ensureP2pPermissions,
  openAppSettings,
  type PermissionOutcome,
} from './permissions';
import { boxCenter } from './SessionParts';
import { resetSender, startSender } from './sender-store';
import { transport } from './transport';
import { goBack, ScreenHeader, SecurityNote, Segmented, SwitchRow } from './ui';

type Params = ReturnType<typeof parseShareNewParams>;
type Scope = Params['scope'];

const THUMBS = 6;

/**
 * 10 创建共享: what to share (a map area, a time range, or photos picked by hand), the options,
 * and 创建会话 · N 张. The count is what `resolveP2pSelection` says will really be sent; the
 * notes under the options explain every photo that is left out or loses its position. Creating
 * asks for the nearby-devices permission (with a reason first), starts the session and opens
 * /share/session.
 */
export function CreateShareScreen({ params }: { params: Params }) {
  const { t } = useTranslation('share');
  const insets = useSafeAreaInsets();
  const library = useShareLibrary();

  const [scope, setScope] = useState<Scope>(params.scope);
  const [box] = useState(params.bbox);
  const [range, setRange] = useState<{ from: number; to: number } | null>(
    params.from !== null || params.to !== null
      ? {
          from: params.from ?? (params.to as number) - 7 * 86_400_000 + 1,
          to: params.to ?? (params.from as number) + 7 * 86_400_000 - 1,
        }
      : null,
  );
  // The photos handed over by the opener (photo detail hands one). Peeked, not taken, so a
  // rebuilt screen still finds them; forgotten when the screen goes.
  const [pickedIds, setPickedIds] = useState<readonly string[]>(
    () => peekSelection(params.requestId) ?? [],
  );
  useEffect(() => () => dropSelection(params.requestId), [params.requestId]);

  const [unknownHeading, setUnknownHeading] = useState(DEFAULT_P2P_OPTIONS.includeUnknownHeading);
  const [metadata, setMetadata] = useState(DEFAULT_P2P_OPTIONS.includeMetadata);
  const [quality, setQuality] = useState<P2pQuality>('original');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permission, setPermission] = useState<PermissionOutcome | null>(null);

  const offset = deviceOffsetMin();
  const [openedAt] = useState(() => Date.now());
  const newest = library.rows.find((r) => r.takenAt !== null)?.takenAt ?? null;
  const effectiveRange = useMemo(
    () => range ?? defaultTimeRange(newest, openedAt, offset),
    [range, newest, offset, openedAt],
  );

  const p2pScope = useMemo<P2pScope | null>(() => {
    if (scope === 'area') return box ? { kind: 'area', box } : null;
    if (scope === 'time') return { kind: 'time', ...effectiveRange };
    return { kind: 'manual', ids: pickedIds };
  }, [scope, box, effectiveRange, pickedIds]);
  const options = useMemo<P2pSelectionOptions>(
    () => ({ includeUnknownHeading: unknownHeading, includeMetadata: metadata }),
    [unknownHeading, metadata],
  );
  const selection = useShareSelection(library, p2pScope, options);

  const supported = transport().isSupported();
  // What the phone can do now, for the hints about Wi-Fi and location services.
  const [caps, setCaps] = useState<P2pCapabilities | null>(null);
  useEffect(() => {
    let alive = true;
    transport()
      .capabilities()
      .then(
        (c) => alive && setCaps(c),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, []);
  const count = selection?.counts.selected ?? 0;
  const reason = !supported
    ? t('create.reason.unsupported')
    : scope === 'area' && !box
      ? t('create.reason.noArea')
      : scope === 'manual' && pickedIds.length === 0
        ? t('create.reason.noPicks')
        : selection?.exceedsLimit
          ? t('create.reason.tooMany', { max: formatNumber(P2P_MAX_ITEMS), n: formatNumber(count) })
          : count === 0
            ? t('create.reason.empty')
            : null;

  const create = async () => {
    if (busy || reason !== null || !selection || !p2pScope) return;
    setBusy(true);
    setPermission(null);
    try {
      const outcome = await ensureP2pPermissions('sender', 'hotspot', async (missing) =>
        confirmDialog({
          title: t('permission.title'),
          message: missing.includes('nearbyWifiDevices')
            ? t('permission.nearbyMessage')
            : t('permission.locationMessage'),
          confirmLabel: t('permission.continue'),
          cancelLabel: t('common:cancel'),
        }),
      );
      setPermission(outcome);
      if (outcome !== 'granted') return;
      const plan = buildSharePlan({
        library,
        scope: p2pScope,
        selection,
        quality,
        metadata,
        includeUnknownHeading: unknownHeading,
      });
      // The session starts now; the session screen shows how it goes.
      void startSender(plan);
      router.replace(routes.shareSession);
    } finally {
      setBusy(false);
    }
  };

  // A new share starts from nothing: a finished one from earlier is forgotten.
  useEffect(() => {
    resetSender();
  }, []);

  return (
    <View style={styles.screen}>
      <ScreenHeader title={t('create.title')} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: 8 }}>
          <Text style={text.label}>{t('create.scope')}</Text>
          <Segmented<Scope>
            label={t('create.scope')}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'area', label: t('create.scopeArea') },
              { value: 'time', label: t('create.scopeTime') },
              { value: 'manual', label: t('create.scopeManual') },
            ]}
          />
        </View>

        <Card style={styles.scopeCard}>
          {scope === 'area' ? (
            <AreaPreview box={box} />
          ) : scope === 'time' ? (
            <TimeRange
              library={library}
              range={effectiveRange}
              offset={offset}
              onChange={setRange}
            />
          ) : (
            <ManualPicks library={library} ids={pickedIds} onPick={() => setPicking(true)} />
          )}
        </Card>

        <Card style={styles.options}>
          <SwitchRow
            label={t('create.unknownHeading')}
            value={unknownHeading}
            onChange={setUnknownHeading}
          />
          <SwitchRow label={t('create.metadata')} value={metadata} onChange={setMetadata} />
          <View style={styles.qualityRow}>
            <Text style={styles.optionLabel}>{t('create.quality')}</Text>
            <Segmented<P2pQuality>
              compact
              label={t('create.quality')}
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'original', label: t('quality.original') },
                { value: 'long2048', label: t('quality.long2048') },
              ]}
            />
          </View>
        </Card>

        <Notes
          selection={selection}
          metadata={metadata}
          scope={scope}
          supported={supported}
          caps={caps}
        />

        {permission === 'blocked' ? (
          <Notice
            tone="error"
            action={{ label: t('common:openSettings'), onPress: openAppSettings, filled: true }}
          >
            {t('permission.blocked')}
          </Notice>
        ) : permission === 'denied' ? (
          <Notice tone="warn" action={{ label: t('common:retry'), onPress: () => void create() }}>
            {t('permission.denied')}
          </Notice>
        ) : null}

        <SecurityNote>{t('create.security')}</SecurityNote>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        {reason ? <Text style={styles.reason}>{reason}</Text> : null}
        <PrimaryButton
          label={t('create.create', { n: formatNumber(count) })}
          disabled={reason !== null || busy}
          onPress={() => void create()}
        />
        <Text style={styles.cloudLine}>{t('create.cloud')}</Text>
      </View>

      {picking ? (
        <PickPhotosModal
          rows={library.rows}
          readable={new Set(library.candidates.filter((c) => c.available).map((c) => c.id))}
          initial={pickedIds}
          onCancel={() => setPicking(false)}
          onDone={(ids) => {
            setPickedIds(ids);
            setPicking(false);
          }}
        />
      ) : null}
    </View>
  );
}

// ---- the three scope cards --------------------------------------------------------------------

/** A schematic of the map with the dashed rectangle, and the name of the area with 调整区域. */
function AreaPreview({ box }: { box: Params['bbox'] }) {
  const { t } = useTranslation('share');
  const { t: tl } = useTranslation('timeline');
  const label = box
    ? t('summary.area', {
        place: formatCoarseCoords(tl, boxCenter(box).lat, boxCenter(box).lng),
      })
    : t('create.noAreaYet');
  return (
    <View style={styles.cardBody}>
      <View style={styles.mapArt} accessibilityElementsHidden importantForAccessibility="no">
        <Svg width="100%" height="100%" viewBox="0 0 358 106" preserveAspectRatio="xMidYMid slice">
          <Rect width={358} height={106} fill={colors.surface2} />
          <Path
            d="M30 60 C60 26 160 20 220 40 C280 60 290 110 270 150 H20 C14 110 16 82 30 60 Z"
            fill="#C4D8E0"
          />
          <Path
            d="M-10 26 C80 10 200 6 368 16"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={7}
            strokeLinecap="round"
          />
          <Path d="M300 0 C304 50 306 100 302 150" fill="none" stroke="#FFFFFF" strokeWidth={7} />
          <Rect
            x={70}
            y={10}
            width={200}
            height={86}
            rx={6}
            fill={colors.ink}
            fillOpacity={0.06}
            stroke={colors.ink}
            strokeWidth={1.5}
            strokeDasharray="5 4"
            opacity={box ? 1 : 0.35}
          />
          {[
            [96, 30, '#E7B98A'],
            [150, 24, '#B9CFD9'],
            [206, 48, '#F0C9A0'],
            [240, 28, '#D8D3C8'],
            [132, 70, '#9DB59A'],
          ].map(([x, y, fill]) => (
            <Circle
              key={`${x}-${y}`}
              cx={x as number}
              cy={y as number}
              r={6}
              fill={fill as string}
              stroke="#FFFFFF"
              strokeWidth={2}
            />
          ))}
        </Svg>
      </View>
      <View style={styles.cardFoot}>
        <Text style={styles.footTitle} numberOfLines={1}>
          {label}
        </Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => goBack(routes.map)}
          hitSlop={8}
          style={styles.footLink}
        >
          <Text style={styles.link}>{box ? t('create.adjustArea') : t('create.chooseArea')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateText = (d: PickedDate) => `${d.year}-${pad(d.month)}-${pad(d.day)}`;

function TimeRange({
  library,
  range,
  offset,
  onChange,
}: {
  library: ShareLibrary;
  range: { from: number; to: number };
  offset: number;
  onChange: (range: { from: number; to: number }) => void;
}) {
  const { t } = useTranslation('share');
  const [editing, setEditing] = useState<'from' | 'to' | null>(null);
  const start = localDateParts(range.from, offset);
  const end = localDateParts(range.to, offset);

  const histogram = useMemo(
    () =>
      dayHistogram(
        library.rows.map((r) => r.takenAt),
        range.from,
        range.to,
        offset,
      ),
    [library.rows, range, offset],
  );

  return (
    <View style={styles.timeBody}>
      <View style={styles.dates}>
        <DateBox
          label={t('create.start')}
          value={dateText(start)}
          onPress={() => setEditing('from')}
        />
        <DateBox label={t('create.end')} value={dateText(end)} onPress={() => setEditing('to')} />
      </View>
      <View
        accessibilityRole="image"
        accessibilityLabel={t('create.histogramLabel', { n: histogram.total })}
        style={styles.histogram}
      >
        {histogram.counts.map((n, i) => (
          <View
            key={i}
            style={[
              styles.bar,
              {
                height: `${histogram.peak > 0 ? Math.max(8, Math.round((n / histogram.peak) * 100)) : 8}%`,
                backgroundColor: n > 0 && n === histogram.peak ? colors.ink : colors.placeholder,
              },
            ]}
          />
        ))}
      </View>
      {editing ? (
        <DatePickerModal
          value={editing === 'from' ? start : end}
          min={editing === 'to' ? start : undefined}
          max={editing === 'from' ? end : undefined}
          onClose={() => setEditing(null)}
          onSelect={(d) =>
            onChange(
              editing === 'from'
                ? { from: localDayStartMs(d, offset), to: range.to }
                : { from: range.from, to: localDayEndMs(d, offset) },
            )
          }
        />
      ) : null}
    </View>
  );
}

function DateBox({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${value}`}
      onPress={onPress}
      style={styles.dateBox}
    >
      <Text style={text.caption}>{label}</Text>
      <MonoText medium style={styles.dateValue}>
        {value}
      </MonoText>
    </Pressable>
  );
}

function ManualPicks({
  library,
  ids,
  onPick,
}: {
  library: ShareLibrary;
  ids: readonly string[];
  onPick: () => void;
}) {
  const { t } = useTranslation('share');
  const shown = useMemo(
    () => ids.flatMap((id) => library.byId.get(id) ?? []).slice(0, THUMBS),
    [ids, library.byId],
  );
  return (
    <View style={styles.manualBody}>
      {shown.length > 0 ? (
        <View style={styles.thumbs}>
          {shown.map((p) => (
            <View key={p.id} style={styles.thumb}>
              <ThumbFill photo={p} />
            </View>
          ))}
          {Array.from({ length: THUMBS - shown.length }, (_, i) => (
            <View key={`pad-${i}`} style={styles.thumbPad} />
          ))}
        </View>
      ) : (
        <View style={styles.manualEmpty}>
          <Ionicons name="images-outline" size={22} color={colors.faint} />
          <Text style={text.small}>{t('create.noPicks')}</Text>
        </View>
      )}
      <View style={styles.manualFoot}>
        <Text style={styles.footTitle}>
          {tCount(t, 'create.picked', ids.length, { n: formatNumber(ids.length) })}
        </Text>
        <Pressable accessibilityRole="link" onPress={onPick} hitSlop={8} style={styles.footLink}>
          <Text style={styles.link}>
            {ids.length > 0 ? t('create.keepPicking') : t('create.pick')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

// ---- notes ------------------------------------------------------------------------------------

/** Why the number is what it is: photos left out and photos that lose their position. */
function Notes({
  selection,
  metadata,
  scope,
  supported,
  caps,
}: {
  selection: ReturnType<typeof useShareSelection>;
  metadata: boolean;
  scope: Scope;
  supported: boolean;
  caps: P2pCapabilities | null;
}) {
  const { t } = useTranslation('share');
  const c = selection?.counts;
  const rows: { key: string; tone?: 'warn'; text: string }[] = [];
  if (!supported)
    rows.push({ key: 'unsupported', tone: 'warn', text: t('create.note.unsupported') });
  // A hotspot needs the Wi-Fi switch on (no network to join); before Android 13 also location services.
  if (supported && caps && !caps.wifiEnabled) {
    rows.push({ key: 'wifiOff', tone: 'warn', text: t('create.note.wifiOff') });
  }
  if (supported && caps && caps.apiLevel > 0 && caps.apiLevel < 33 && !caps.locationEnabled) {
    rows.push({ key: 'locationOff', tone: 'warn', text: t('create.note.locationOff') });
  }
  if (c) {
    if (c.unavailable > 0) {
      rows.push({
        key: 'unavailable',
        tone: 'warn',
        text: tCount(t, 'create.note.unavailable', c.unavailable, {
          n: formatNumber(c.unavailable),
        }),
      });
    }
    if (c.unknownHeadingExcluded > 0) {
      rows.push({
        key: 'heading',
        text: tCount(t, 'create.note.headingLeftOut', c.unknownHeadingExcluded, {
          n: formatNumber(c.unknownHeadingExcluded),
        }),
      });
    }
    if (c.notFound > 0 && scope === 'manual') {
      rows.push({
        key: 'gone',
        text: tCount(t, 'create.note.gone', c.notFound, { n: formatNumber(c.notFound) }),
      });
    }
    if (metadata && c.zoneStripped > 0) {
      rows.push({
        key: 'zone',
        text: tCount(t, 'create.note.zone', c.zoneStripped, { n: formatNumber(c.zoneStripped) }),
      });
    }
  }
  rows.push({
    key: 'metadata',
    text: t(metadata ? 'create.note.metadataOn' : 'create.note.metadataOff'),
  });
  return (
    <View style={{ gap: 6 }}>
      {rows.map((r) => (
        <Notice key={r.key} tone={r.tone ?? 'neutral'}>
          {r.text}
        </Notice>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 6, paddingBottom: 20, gap: 14 },
  scopeCard: { padding: 0, overflow: 'hidden', minHeight: 150 },
  cardBody: { height: 150 },
  mapArt: { height: 106 },
  cardFoot: {
    height: 44,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  footTitle: { flex: 1, fontSize: 14, fontWeight: '500', color: colors.ink },
  footLink: { paddingVertical: 8 },
  link: { fontSize: 13, fontWeight: '500', color: colors.link },
  timeBody: { padding: 16, gap: 12 },
  dates: { flexDirection: 'row', gap: 8 },
  dateBox: {
    flex: 1,
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.inset,
    backgroundColor: colors.ground,
  },
  dateValue: { fontSize: 15 },
  histogram: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 36 },
  bar: { flex: 1, borderRadius: 3 },
  manualBody: { padding: 12, gap: 10, minHeight: 150, justifyContent: 'space-between' },
  thumbs: { flexDirection: 'row', gap: 4 },
  thumb: {
    flex: 1,
    height: 52,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  thumbPad: { flex: 1, height: 52 },
  manualEmpty: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  manualFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  options: { paddingVertical: 4, paddingHorizontal: 14 },
  qualityRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  optionLabel: { fontSize: 14, color: colors.ink },
  footer: {
    gap: 8,
    paddingHorizontal: spacing.gutter,
    paddingTop: 8,
    backgroundColor: colors.ground,
  },
  reason: { fontSize: 12, lineHeight: 18, color: colors.warn, textAlign: 'center' },
  cloudLine: { fontSize: 12, color: colors.muted, textAlign: 'center' },
});

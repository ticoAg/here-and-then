import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { routes } from '@/navigation/routes';
import { Card } from '@/ui/Card';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { startScan, useScan } from './scan-store';

/**
 * 02 建立索引. A view of the scan state in `useScan`; the scan itself does not depend on this
 * screen, so "先看地图 · 扫描在后台继续" just navigates away. Opening the screen starts a scan (or
 * joins the running one).
 */
export function ScanProgressScreen() {
  const { t } = useTranslation('sources');
  const insets = useSafeAreaInsets();
  const scan = useScan();

  // Sources were just added: scan them. If a scan is already running this joins it.
  useEffect(() => {
    void startScan('manual');
  }, []);

  const running = scan.phase === 'running' || scan.phase === 'idle';
  const done = scan.phase === 'done';
  const failed = scan.phase === 'error';
  const first = scan.kind === 'full';

  const title = failed
    ? t('scan.titleError')
    : first
      ? done
        ? t('scan.titleFirstDone')
        : t('scan.titleFirst')
      : done
        ? t('scan.titleUpdateDone')
        : t('scan.titleUpdate');

  const { counts } = scan;
  const percent = done
    ? 100
    : scan.total
      ? Math.min(100, Math.floor((scan.processed / scan.total) * 100))
      : null;
  const unknownHeading = Math.max(0, counts.withGps - counts.withHeading);
  const sourceLabel = scan.sourceName
    ? scan.sourceName.album
      ? t('me.album.title')
      : scan.sourceName.name
    : '';

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 8 }]}
        showsVerticalScrollIndicator={false}
      >
        {router.canGoBack() ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common:back')}
            onPress={() => router.back()}
            style={styles.back}
            hitSlop={8}
          >
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
        ) : null}

        <View style={{ gap: spacing.sm }}>
          <Text style={text.headline} accessibilityRole="header">
            {title}
          </Text>
          <Text style={[text.body, { fontSize: 14 }]}>{t('scan.lead')}</Text>
        </View>

        <Card style={styles.progressCard}>
          <View style={styles.progressTop}>
            <MonoText medium style={styles.bigNumber}>
              {formatNumber(counts.total)}
            </MonoText>
            {scan.total ? (
              <MonoText style={styles.denominator}>/ {formatNumber(scan.total)}</MonoText>
            ) : null}
            {percent != null ? (
              <MonoText medium style={styles.percent}>
                {percent}%
              </MonoText>
            ) : null}
          </View>
          <ProgressBar percent={percent} running={running} label={t('scan.progressLabel')} />
          <View style={styles.statusLine}>
            {done ? (
              <>
                <Ionicons name="checkmark" size={14} color={colors.ink} />
                <MonoText style={styles.statusText}>{t('scan.done')}</MonoText>
              </>
            ) : failed ? null : (
              <>
                <View style={styles.liveDot} />
                <MonoText style={[styles.statusText, { color: colors.muted }]} numberOfLines={1}>
                  {scan.total
                    ? t('scan.reading', { source: sourceLabel })
                    : t('scan.readingCounted', {
                        n: formatNumber(scan.processed),
                        source: sourceLabel,
                      })}
                </MonoText>
              </>
            )}
          </View>
        </Card>

        {failed ? (
          <Notice tone="error">
            {scan.error?.code === 'access'
              ? t('scan.errorAccess')
              : scan.error?.code === 'unsupported'
                ? t('scan.unsupported')
                : t('scan.errorGeneric', { message: scan.error?.message ?? '' })}
          </Notice>
        ) : null}

        <View style={styles.grid}>
          <Stat
            icon={<Ionicons name="location-outline" size={16} color={colors.inkSoft} />}
            label={t('scan.withLocation')}
            value={counts.withGps}
            hint={t('scan.withLocationHint')}
          />
          <Stat
            icon={<HeadingGlyph known />}
            label={t('scan.withHeading')}
            value={counts.withHeading}
            hint={t('scan.withHeadingHint')}
          />
          <Stat
            icon={<HeadingGlyph known={false} />}
            label={t('scan.headingUnknown')}
            value={unknownHeading}
            hint={t('scan.headingUnknownHint')}
          />
          <Stat
            icon={<Ionicons name="location-outline" size={16} color={colors.inkSoft} />}
            label={t('scan.noLocation')}
            value={counts.withoutGps}
            hint={t('scan.noLocationHint')}
          />
        </View>

        {done && scan.kind === 'incremental' && scan.summary ? (
          <Text style={[text.caption, { textAlign: 'center' }]}>
            {t('scan.summary', {
              added: formatNumber(scan.summary.added),
              removed: formatNumber(scan.summary.removed),
              changed: formatNumber(scan.summary.changed),
            })}
          </Text>
        ) : null}

        {scan.cloudOnly > 0 ? (
          <Card inset style={styles.cloudNote}>
            <Ionicons name="cloud-outline" size={18} color={colors.ink} style={{ marginTop: 1 }} />
            <Text style={[text.small, { flex: 1 }]}>
              {t('scan.cloudOnly', { n: formatNumber(scan.cloudOnly) })}
            </Text>
          </Card>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
        {done ? (
          <PrimaryButton label={t('scan.openMap')} onPress={() => router.replace(routes.map)} />
        ) : failed ? (
          <>
            <PrimaryButton label={t('common:retry')} onPress={() => void startScan('manual')} />
            <OutlineButton label={t('scan.peek')} onPress={() => router.replace(routes.map)} />
          </>
        ) : (
          <OutlineButton label={t('scan.peek')} onPress={() => router.replace(routes.map)} />
        )}
      </View>
    </View>
  );
}

function Stat(props: { icon: React.ReactNode; label: string; value: number; hint: string }) {
  return (
    <Card style={styles.stat}>
      <View style={styles.statLabel}>
        {props.icon}
        <Text style={[text.small, { fontSize: 13 }]}>{props.label}</Text>
      </View>
      <MonoText medium style={styles.statValue}>
        {formatNumber(props.value)}
      </MonoText>
      <Text style={text.caption}>{props.hint}</Text>
    </Card>
  );
}

/** The two small marks beside the heading counts: a fan over a dot, and a dashed ring. */
function HeadingGlyph({ known }: { known: boolean }) {
  return known ? (
    <View style={styles.glyph}>
      <View style={styles.glyphFan} />
      <View style={styles.glyphDot} />
    </View>
  ) : (
    <View style={[styles.glyph, styles.glyphRing]}>
      <View style={styles.glyphDot} />
    </View>
  );
}

/** Determinate when the total is known, otherwise a sliding segment while running. */
function ProgressBar({
  percent,
  running,
  label,
}: {
  percent: number | null;
  running: boolean;
  label: string;
}) {
  const [slide] = useState(() => new Animated.Value(0));
  const indeterminate = percent == null && running;

  useEffect(() => {
    if (!indeterminate) return;
    const loop = Animated.loop(
      Animated.timing(slide, {
        toValue: 1,
        duration: 1400,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [indeterminate, slide]);

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={percent != null ? { min: 0, max: 100, now: percent } : undefined}
      style={styles.track}
    >
      {indeterminate ? (
        <Animated.View
          style={[
            styles.fill,
            {
              width: '35%',
              transform: [
                {
                  translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-120, 300] }),
                },
              ],
            },
          ]}
        />
      ) : (
        <View style={[styles.fill, { width: `${percent ?? 0}%` }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: 16, gap: spacing.lg },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  progressCard: { padding: 20, gap: 12, borderRadius: radii.hero },
  progressTop: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  bigNumber: { fontSize: 36, letterSpacing: -0.7 },
  denominator: { fontSize: 15, color: colors.muted },
  percent: { marginLeft: 'auto', fontSize: 15 },
  track: {
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
  },
  fill: { height: 8, borderRadius: radii.pill, backgroundColor: colors.ink },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 18 },
  statusText: { fontSize: 12, flexShrink: 1 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: { width: '48%', flexGrow: 1, gap: 6, borderRadius: radii.card },
  statLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statValue: { fontSize: 22 },
  cloudNote: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 12 },
  footer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: 8,
    gap: 10,
    backgroundColor: colors.ground,
  },
  glyph: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  glyphFan: {
    position: 'absolute',
    top: -1,
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'rgba(234, 88, 12, 0.6)',
  },
  glyphDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.card,
    marginTop: 3,
  },
  glyphRing: {
    borderRadius: 8,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#3E4641',
  },
});

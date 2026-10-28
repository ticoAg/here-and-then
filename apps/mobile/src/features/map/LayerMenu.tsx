import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import type { HeadingFilter } from '@hereandthen/db';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, text } from '@/ui/theme';

export type HeadingCounts = { all: number; known: number; unknown: number };

function Backdrop(props: BottomSheetBackdropProps) {
  return (
    <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.16} />
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <View style={[styles.radio, { borderColor: on ? colors.ink : colors.placeholder }]}>
      {on ? <View style={styles.radioDot} /> : null}
    </View>
  );
}

/**
 * 图层与筛选: the layer list and, under 我的照片, the heading filter. Public photos are a
 * later milestone (M3) and shown disabled. Opens as a bottom sheet (docs/tech-stack.md 3.1).
 */
export function LayerMenu({
  sheetRef,
  heading,
  onHeadingChange,
  counts,
}: {
  sheetRef: RefObject<BottomSheetModal | null>;
  heading: HeadingFilter;
  onHeadingChange: (value: HeadingFilter) => void;
  counts: HeadingCounts;
}) {
  const { t } = useTranslation('map');
  const options: { value: HeadingFilter; label: string; count: number }[] = [
    { value: 'any', label: t('menu.all'), count: counts.all },
    { value: 'known', label: t('menu.known'), count: counts.known },
    { value: 'unknown', label: t('menu.unknown'), count: counts.unknown },
  ];

  return (
    <BottomSheetModal
      ref={sheetRef}
      backdropComponent={Backdrop}
      backgroundStyle={styles.background}
      handleIndicatorStyle={styles.handle}
      accessibilityLabel={t('menu.button')}
    >
      <BottomSheetView style={styles.content}>
        <Text style={styles.section}>{t('menu.layers')}</Text>
        <View accessibilityState={{ selected: true }} style={styles.row}>
          <Radio on />
          <Text style={[styles.label, styles.labelOn]}>{t('menu.mine')}</Text>
          <View style={styles.sampleCircle} />
        </View>
        {/* Public photos arrive with the cloud in M3: the entry is shown but not active. */}
        <View
          accessibilityState={{ disabled: true }}
          style={[styles.row, { opacity: 0.6 }]}
          testID="layer-public"
        >
          <Radio on={false} />
          <Text style={styles.label}>{t('menu.public')}</Text>
          <Text style={styles.badge}>{t('menu.publicBadge')}</Text>
          <View style={styles.sampleSquare} />
        </View>

        <View style={styles.divider} />

        <Text style={styles.section}>{t('menu.heading')}</Text>
        {options.map((o) => (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: heading === o.value }}
            onPress={() => onHeadingChange(o.value)}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          >
            <Radio on={heading === o.value} />
            <Text style={[styles.label, heading === o.value && styles.labelOn]}>{o.label}</Text>
            <MonoText style={styles.count}>{formatNumber(o.count)}</MonoText>
          </Pressable>
        ))}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  background: { backgroundColor: colors.card, borderRadius: 22 },
  handle: { backgroundColor: colors.border, width: 36, height: 4 },
  content: { paddingBottom: 24 },
  section: { ...text.label, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 48,
    paddingHorizontal: 16,
  },
  label: { flex: 1, fontSize: 15, color: colors.ink },
  labelOn: { fontWeight: '700' },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.ink },
  count: { fontSize: 13, color: colors.muted },
  badge: {
    fontSize: 11,
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.chip,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  divider: { height: 1, backgroundColor: colors.divider, marginHorizontal: 16, marginVertical: 6 },
  sampleCircle: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.card,
    backgroundColor: '#B9CFD9',
    elevation: 1,
  },
  sampleSquare: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.card,
    backgroundColor: '#D9C49B',
    elevation: 1,
  },
});

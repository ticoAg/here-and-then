import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import type { PublicMapFilters } from '@hereandthen/core';
import type { HeadingFilter } from '@hereandthen/db';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, text } from '@/ui/theme';

export type HeadingCounts = { all: number; known: number; unknown: number };

/** Which layer the map tab shows: the user's own photos, or the public photos of everyone. */
export type MapLayer = 'mine' | 'public';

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
 * 图层与筛选: the layer list and, under it, the filters of the chosen layer: the heading filter
 * under 我的照片, and the three switches 只看近一年, 只看有朝向 and 叠加我的照片 under 公开照片.
 * Opens as a bottom sheet (docs/tech-stack.md 3.1).
 */
export function LayerMenu({
  sheetRef,
  layer,
  onLayerChange,
  heading,
  onHeadingChange,
  counts,
  publicFilters,
  onPublicFiltersChange,
}: {
  sheetRef: RefObject<BottomSheetModal | null>;
  layer: MapLayer;
  onLayerChange: (layer: MapLayer) => void;
  heading: HeadingFilter;
  onHeadingChange: (value: HeadingFilter) => void;
  counts: HeadingCounts;
  publicFilters: PublicMapFilters;
  onPublicFiltersChange: (filters: PublicMapFilters) => void;
}) {
  const { t } = useTranslation('map');
  const options: { value: HeadingFilter; label: string; count: number }[] = [
    { value: 'any', label: t('menu.all'), count: counts.all },
    { value: 'known', label: t('menu.known'), count: counts.known },
    { value: 'unknown', label: t('menu.unknown'), count: counts.unknown },
  ];
  const switches: { key: keyof PublicMapFilters; label: string }[] = [
    { key: 'recentOnly', label: t('menu.recent') },
    { key: 'headingOnly', label: t('menu.headingOnly') },
    { key: 'overlayMine', label: t('menu.overlayMine') },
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
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ selected: layer === 'mine' }}
          onPress={() => onLayerChange('mine')}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
        >
          <Radio on={layer === 'mine'} />
          <Text style={[styles.label, layer === 'mine' && styles.labelOn]}>{t('menu.mine')}</Text>
          <View style={styles.sampleCircle} />
        </Pressable>
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ selected: layer === 'public' }}
          onPress={() => onLayerChange('public')}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          testID="layer-public"
        >
          <Radio on={layer === 'public'} />
          <Text style={[styles.label, layer === 'public' && styles.labelOn]}>
            {t('menu.public')}
          </Text>
          <View style={styles.sampleSquare} />
        </Pressable>

        <View style={styles.divider} />

        {layer === 'mine' ? (
          <>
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
          </>
        ) : (
          <>
            <Text style={styles.section}>{t('menu.filters')}</Text>
            {switches.map((s) => (
              <View key={s.key} style={styles.row}>
                <Text style={styles.label}>{s.label}</Text>
                <Switch
                  accessibilityLabel={s.label}
                  value={publicFilters[s.key]}
                  onValueChange={(value) =>
                    onPublicFiltersChange({ ...publicFilters, [s.key]: value })
                  }
                  trackColor={{ false: colors.border, true: colors.ink }}
                  thumbColor={colors.card}
                />
              </View>
            ))}
          </>
        )}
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

import { PLACE_RANGES, TIME_SLOTS, type PlaceRange, type TimeSlot } from '@hereandthen/core';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, radii } from '@/ui/theme';

/**
 * The range control (最近 30 天 / 同一季节 / 全部) and the time-of-day chips (全部时段 / 清晨 /
 * 白天 / 日落 / 夜晚) of the place page.
 */
export function PlaceFilters({
  range,
  slot,
  onRange,
  onSlot,
}: {
  range: PlaceRange;
  slot: TimeSlot | null;
  onRange: (range: PlaceRange) => void;
  onSlot: (slot: TimeSlot | null) => void;
}) {
  const { t } = useTranslation('place');
  const slots: (TimeSlot | null)[] = [null, ...TIME_SLOTS];
  return (
    <View style={styles.wrap}>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t('range.label')}
        style={styles.segmented}
      >
        {PLACE_RANGES.map((r) => {
          const on = r === range;
          return (
            <Pressable
              key={r}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onRange(r)}
              style={[styles.segment, on && styles.segmentOn]}
            >
              <Text style={[styles.segmentText, on && styles.segmentTextOn]}>
                {t(`range.${r}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="radiogroup"
        accessibilityLabel={t('slot.label')}
        contentContainerStyle={styles.chips}
      >
        {slots.map((s) => {
          const on = s === slot;
          return (
            <Pressable
              key={s ?? 'all'}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onSlot(s)}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>
                {t(`slot.${s ?? 'all'}`)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.tile,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    flex: 1,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 13, fontWeight: '500', color: colors.ink },
  segmentTextOn: { fontWeight: '700' },
  chips: { gap: 6 },
  chip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 13, color: colors.ink },
  chipTextOn: { color: colors.onInk },
});

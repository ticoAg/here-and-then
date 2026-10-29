import { PLACE_RANGES, type PlaceRange } from '@hereandthen/core';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii } from '@/ui/theme';

/** The range control (最近 30 天 / 同一季节 / 全部) of the place page. */
export function PlaceFilters({
  range,
  onRange,
}: {
  range: PlaceRange;
  onRange: (range: PlaceRange) => void;
}) {
  const { t } = useTranslation('place');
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
});

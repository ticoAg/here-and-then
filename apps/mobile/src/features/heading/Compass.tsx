import { HEADING_SECTORS } from '@hereandthen/core';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors } from '@/ui/theme';

const SIZE = 320;
const C = SIZE / 2;
const BUTTON_W = 52;
const BUTTON_H = 40;
const BUTTON_RADIUS = 132;
const INNER_R = 14;
const OUTER_R = 96;
/** Half the angle a wedge spans: a bit under 22.5° so neighbours do not touch. */
const WEDGE_HALF_DEG = 19;

/** Point at `r` from the center, `deg` clockwise from up. */
function pt(r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return `${(C + r * Math.sin(a)).toFixed(1)} ${(C - r * Math.cos(a)).toFixed(1)}`;
}

/** An annular wedge centered on the sector's direction whose length is the sector's share. */
function wedgePath(index: number, share: number): string {
  const center = index * 45;
  const r = INNER_R + share * (OUTER_R - INNER_R);
  const rr = r.toFixed(1);
  return (
    `M${pt(INNER_R, center - WEDGE_HALF_DEG)} L${pt(r, center - WEDGE_HALF_DEG)} ` +
    `A${rr} ${rr} 0 0 1 ${pt(r, center + WEDGE_HALF_DEG)} ` +
    `L${pt(INNER_R, center + WEDGE_HALF_DEG)} ` +
    `A${INNER_R} ${INNER_R} 0 0 0 ${pt(INNER_R, center - WEDGE_HALF_DEG)} Z`
  );
}

const TICKS = Array.from({ length: 24 }, (_, k) => {
  const len = k % 6 === 0 ? 7 : 4;
  return `M${pt(104, k * 15)} L${pt(104 + len, k * 15)}`;
}).join(' ');

/**
 * The compass rose of 按朝向查看 (prototype 04): eight wedges, each as long as its share of the
 * most-photographed direction, and a labelled button per direction around the rose. Tapping a
 * button selects that sector.
 */
export function Compass({
  counts,
  selected,
  onSelect,
}: {
  /** Photos per sector, clockwise from north (see `headingStats`). */
  counts: readonly number[];
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  const { t } = useTranslation('heading');
  const max = Math.max(1, ...counts);

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t('compass.label')}
      style={styles.rose}
    >
      <Svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        style={StyleSheet.absoluteFill}
      >
        <Circle cx={C} cy={C} r={100} fill={colors.card} />
        <Circle cx={C} cy={C} r={40} fill="none" stroke={colors.tabBorder} />
        <Circle cx={C} cy={C} r={70} fill="none" stroke={colors.tabBorder} />
        <Path d={`M${C} 60 V260 M60 ${C} H260`} stroke={colors.tabBorder} />
        <Path d={TICKS} stroke={colors.placeholder} strokeWidth={1.25} />
        <Circle cx={C} cy={C} r={104} fill="none" stroke={colors.border} />
        {HEADING_SECTORS.map((name, i) => {
          const on = i === selected;
          return (
            <Path
              key={name}
              d={wedgePath(i, (counts[i] ?? 0) / max)}
              fill={on ? colors.link : '#B7BDB8'}
              stroke={on ? colors.link : '#7D847F'}
            />
          );
        })}
        <Circle cx={C} cy={C} r={6} fill={colors.ink} stroke={colors.card} strokeWidth={2} />
      </Svg>
      {HEADING_SECTORS.map((name, i) => {
        const on = i === selected;
        const a = (i * 45 * Math.PI) / 180;
        const n = counts[i] ?? 0;
        const label = t(`sectors.${name}`);
        return (
          <Pressable
            key={name}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t('compass.sector', { name: label, n: formatNumber(n) })}
            onPress={() => onSelect(i)}
            style={[
              styles.button,
              {
                left: Math.round(C + BUTTON_RADIUS * Math.sin(a) - BUTTON_W / 2),
                top: Math.round(C - BUTTON_RADIUS * Math.cos(a) - BUTTON_H / 2),
                backgroundColor: on ? colors.ink : colors.card,
                borderColor: on ? colors.ink : colors.borderSoft,
              },
            ]}
          >
            <Text style={[styles.name, { color: on ? colors.onInk : colors.ink }]}>{label}</Text>
            <MonoText style={[styles.count, { color: on ? colors.onInk : colors.ink }]}>
              {formatNumber(n)}
            </MonoText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rose: { width: SIZE, height: SIZE, alignSelf: 'center' },
  button: {
    position: 'absolute',
    width: BUTTON_W,
    height: BUTTON_H,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 12, fontWeight: '700', lineHeight: 15 },
  count: { fontSize: 11, lineHeight: 14 },
});

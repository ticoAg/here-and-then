import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import { colors, radii } from '@/ui/theme';

const WIDTH = 326;
const HEIGHT = 132;
const CX = WIDTH / 2;
const CY = HEIGHT / 2 + 2;
const INNER_R = 14;
const OUTER_R = 52;
/** Half the angle a fan spans: a little under 22.5° so neighbouring fans do not touch. */
const HALF_DEG = 20;

/** Point at `r` from the centre, `deg` clockwise from up (north). */
function pt(r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`;
}

/** A fan around the centre at sector `index` whose radius grows with its `length` (0 to 1). */
function fanPath(index: number, length: number): string {
  const center = index * 45;
  const r = INNER_R + length * (OUTER_R - INNER_R);
  const rr = r.toFixed(1);
  return `M0 0 L${pt(r, center - HALF_DEG)} A${rr} ${rr} 0 0 1 ${pt(r, center + HALF_DEG)} Z`;
}

/**
 * The 拍摄朝向分布 figure of the place page (prototype 21): one fan per sector around the place,
 * as long and as dark as the sector's share of the busiest one, on a neutral tile (there is no
 * map under it). `lengths` has 8 values from 0 to 1, clockwise from north (`headingFanLengths`).
 */
export function HeadingFigure({
  lengths,
  northLabel,
  accessibilityLabel,
}: {
  lengths: readonly number[];
  northLabel: string;
  accessibilityLabel: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={styles.tile}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <G transform={`translate(${CX} ${CY})`}>
          <Circle r={OUTER_R / 2 + 4} fill="none" stroke={colors.border} strokeOpacity={0.7} />
          <Circle r={OUTER_R + 4} fill="none" stroke={colors.border} strokeOpacity={0.7} />
          {lengths.map((length, i) =>
            length > 0 ? (
              <Path
                // The sector order is fixed, so the index is a stable key.
                key={i}
                d={fanPath(i, length)}
                fill={colors.accent}
                fillOpacity={0.14 + 0.46 * length}
              />
            ) : null,
          )}
          <Circle r={7} fill={colors.ink} stroke={colors.card} strokeWidth={2.5} />
        </G>
        <SvgText
          x={CX}
          y={10}
          fontSize={10}
          fill={colors.muted}
          textAnchor="middle"
          fontWeight="500"
        >
          {northLabel}
        </SvgText>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: '100%',
    aspectRatio: WIDTH / HEIGHT,
    borderRadius: radii.tile,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
});

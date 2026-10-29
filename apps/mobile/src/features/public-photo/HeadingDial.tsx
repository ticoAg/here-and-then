import Svg, { Circle, G, Path } from 'react-native-svg';

import { colors } from '@/ui/theme';

/**
 * The small dial next to 朝向 (prototype 23): an orange fan pointing where the camera looked, from
 * a grey disc with the camera as a dot. Without a heading it is a dashed disc and a grey dot
 * (方向未知). `headingDeg` is clockwise from north, which is up.
 */
export function HeadingDial({
  headingDeg,
  label,
  size = 36,
}: {
  headingDeg: number | null;
  /** Spoken description; the dial is decoration when empty. */
  label?: string;
  size?: number;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      accessible={!!label}
      accessibilityLabel={label}
      accessibilityRole={label ? 'image' : undefined}
    >
      <Circle
        cx={18}
        cy={18}
        r={17}
        fill={colors.ground}
        stroke={colors.tabBorder}
        strokeDasharray={headingDeg == null ? '3 3' : undefined}
      />
      {headingDeg == null ? (
        <Circle cx={18} cy={18} r={3} fill={colors.border} />
      ) : (
        <>
          <G transform={`rotate(${headingDeg} 18 18)`}>
            <Path
              d="M18 18 L9.5 3.5 A17 17 0 0 1 26.5 3.5 Z"
              fill={colors.accent}
              fillOpacity={0.6}
            />
          </G>
          <Circle cx={18} cy={18} r={3} fill={colors.ink} stroke={colors.card} strokeWidth={1.5} />
        </>
      )}
    </Svg>
  );
}

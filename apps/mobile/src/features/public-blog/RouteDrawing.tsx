import { projectRoute } from '@hereandthen/core';
import { useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Polyline, Text as SvgText } from 'react-native-svg';

import { colors, fonts, radii } from '@/ui/theme';

/** Past this many stops the names are left out of the drawing: they would overlap. */
const MAX_LABELLED_STOPS = 8;

export type DrawnStop = { name: string; lat: number; lng: number };

/**
 * A route as a static drawing (prototype 22): the stops as numbered dots joined by a line on a
 * plain background, north up. There is no base map: the public route has no GPS track, only its
 * stops, and a drawing needs no tiles, no gestures that fight the page's scrolling, and works
 * offline once the blog is loaded. The Web page draws the same with `renderRouteSvg` of
 * blog-schema. `numbers` are the stop numbers to print (default 1, 2, ...); pass them to keep a
 * day's drawing numbered like the whole route.
 */
export function RouteDrawing({
  stops,
  numbers,
  height = 200,
  width = 358,
  label,
  style,
}: {
  stops: readonly DrawnStop[];
  numbers?: readonly number[];
  height?: number;
  /** The width the drawing is laid out for; it scales to the width of its container. */
  width?: number;
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  const points = useMemo(() => projectRoute(stops, width, height, 32), [stops, width, height]);
  const labelled = stops.length <= MAX_LABELLED_STOPS;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.box, { aspectRatio: width / height }, style]}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
        {points.length > 1 ? (
          <>
            <Polyline
              points={points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={colors.card}
              strokeWidth={7}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Polyline
              points={points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={colors.ink}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : null}
        {points.map((p, i) => {
          return (
            <Circle
              key={`dot-${i}`}
              cx={p.x}
              cy={p.y}
              r={11}
              fill={colors.ink}
              stroke={colors.card}
              strokeWidth={2}
            />
          );
        })}
        {points.map((p, i) => (
          <SvgText
            key={`n-${i}`}
            x={p.x}
            y={p.y + 3.5}
            fontSize={10}
            fontFamily={fonts.monoMedium}
            fill={colors.onInk}
            textAnchor="middle"
          >
            {String(numbers?.[i] ?? i + 1)}
          </SvgText>
        ))}
        {labelled
          ? points.map((p, i) => {
              const stop = stops[i];
              if (!stop) return null;
              // Names go to the right of the dot, or to the left near the right edge.
              const left = p.x > width * 0.62;
              return (
                <SvgText
                  key={`l-${i}`}
                  x={left ? p.x - 16 : p.x + 16}
                  y={p.y + 4}
                  fontSize={11}
                  fill={colors.inkSoft}
                  textAnchor={left ? 'end' : 'start'}
                >
                  {stop.name}
                </SvgText>
              );
            })
          : null}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: '100%',
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
});

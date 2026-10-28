import { projectToBox, type RouteSegment } from '@hereandthen/core';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Text as SvgText } from 'react-native-svg';

const HEIGHT = 96;
const PADDING = 14;
const LABEL_SIZE = 10.5;

export type MiniPlace = { lat: number; lng: number; name: string | null };

type Box = { x0: number; x1: number; y0: number; y1: number };

/**
 * The miniature route of the active trip on the trips page (prototype 15): the days before today
 * in grey, today in orange, a dot per event and the names of a few places. Drawn in SVG from the
 * route and the events, scaled to fit; there is no map behind it.
 */
export function MiniRoute({
  segments,
  places,
  lastDay,
  empty,
}: {
  segments: readonly RouteSegment[];
  places: readonly MiniPlace[];
  /** Day drawn in orange. */
  lastDay: number;
  /** Shown when there is nothing to draw. */
  empty: string;
}) {
  const [width, setWidth] = useState(0);

  const drawing = useMemo(() => {
    if (width === 0) return null;
    const all = [...segments.flatMap((s) => s.points), ...places];
    if (all.length === 0) return null;
    const projected = projectToBox(all, { width, height: HEIGHT, padding: PADDING });
    let at = 0;
    const lines = segments.map((s) => {
      const pts = projected.slice(at, at + s.points.length);
      at += s.points.length;
      return {
        day: s.day,
        d: pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' '),
      };
    });
    const dots = projected.slice(at);
    return { lines, dots, labels: pickLabels(dots, places, width) };
  }, [segments, places, width]);

  return (
    <View
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={styles.box}
      accessibilityRole="image"
    >
      {drawing ? (
        <Svg width={width} height={HEIGHT}>
          {drawing.lines.map((l) => (
            <Path
              key={l.day}
              d={l.d}
              fill="none"
              stroke={l.day >= lastDay ? '#FB923C' : '#7D847F'}
              strokeWidth={l.day >= lastDay ? 3.5 : 3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {drawing.dots.map((p, i) => {
            const last = i === drawing.dots.length - 1;
            return last ? (
              <Circle
                key={i}
                cx={p.x}
                cy={p.y}
                r={6}
                fill="#FB923C"
                stroke="#131714"
                strokeWidth={2}
              />
            ) : (
              <Circle key={i} cx={p.x} cy={p.y} r={4} fill="#FFFFFF" />
            );
          })}
          {drawing.labels.map((l) => (
            <SvgText
              key={l.index}
              x={l.x}
              y={l.y}
              fontSize={LABEL_SIZE}
              fill={l.last ? '#FDBA74' : '#C9CEC8'}
            >
              {l.name}
            </SvgText>
          ))}
        </Svg>
      ) : width > 0 ? (
        <Text style={styles.empty}>{empty}</Text>
      ) : null}
    </View>
  );
}

/** Up to five names: the first and last place and some in between, skipping overlaps. */
function pickLabels(
  dots: readonly { x: number; y: number }[],
  places: readonly MiniPlace[],
  width: number,
) {
  const candidates = places
    .map((p, index) => ({ index, name: p.name }))
    .filter((c): c is { index: number; name: string } => !!c.name);
  if (candidates.length === 0) return [];
  const wanted = new Set<number>();
  const last = candidates.length - 1;
  wanted.add(last);
  wanted.add(0);
  for (const fraction of [0.5, 0.25, 0.75]) wanted.add(Math.round(last * fraction));
  const order = [last, 0, ...[...wanted].filter((i) => i !== 0 && i !== last)];

  const placed: { index: number; name: string; x: number; y: number; last: boolean; box: Box }[] =
    [];
  for (const ci of order) {
    const c = candidates[ci];
    if (!c || placed.some((p) => p.name === c.name)) continue;
    const dot = dots[c.index];
    if (!dot) continue;
    const w = [...c.name].length * LABEL_SIZE;
    const x = Math.max(2, Math.min(width - w - 2, dot.x - w / 2));
    const below = dot.y + 18 <= HEIGHT;
    const y = below ? dot.y + 16 : dot.y - 10;
    const box = { x0: x, x1: x + w, y0: y - LABEL_SIZE, y1: y + 2 };
    if (
      placed.some(
        (p) => p.box.x0 < box.x1 && box.x0 < p.box.x1 && p.box.y0 < box.y1 && box.y0 < p.box.y1,
      )
    ) {
      continue;
    }
    placed.push({ index: c.index, name: c.name, x, y, last: ci === last, box });
  }
  return placed;
}

const styles = StyleSheet.create({
  box: { height: HEIGHT, width: '100%', justifyContent: 'center' },
  empty: { color: '#7D847F', fontSize: 12, textAlign: 'center' },
});

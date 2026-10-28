import { StyleSheet, View, type ViewProps } from 'react-native';

import { colors, radii } from './theme';

/** A white rounded surface. `inset` is the grey variant for info boxes and hints. */
export function Card({ inset, style, ...props }: ViewProps & { inset?: boolean }) {
  return <View {...props} style={[inset ? styles.inset : styles.card, style]} />;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14 },
  inset: { backgroundColor: colors.surface2, borderRadius: radii.control, padding: 14 },
});

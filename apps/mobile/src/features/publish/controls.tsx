import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { colors, radii } from '@/ui/theme';

// The option rows of the publish page (prototype 14): a label on the left, a two-way segmented
// control or a switch on the right. Rows share one bordered card.

/** The bordered card that holds the option rows. */
export function OptionList({ children }: { children: ReactNode }) {
  return <View style={styles.list}>{children}</View>;
}

export function OptionRow({
  label,
  last,
  children,
}: {
  label: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={[styles.row, !last && styles.rowBorder]}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={styles.segmentText}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function OptionSwitch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ false: colors.border, true: colors.ink }}
      thumbColor={colors.onInk}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: 14,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
    backgroundColor: colors.card,
  },
  row: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  label: { flexShrink: 1, fontSize: 14, color: colors.ink },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.inset,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 7,
    justifyContent: 'center',
  },
  segmentSelected: { backgroundColor: colors.card },
  segmentText: { fontSize: 13, color: colors.ink },
});

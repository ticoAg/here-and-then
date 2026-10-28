import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radii, text } from './theme';

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** Full-width filled button (授权并开始扫描, 打开地图). Disabled it turns grey. */
export function PrimaryButton({ label, onPress, disabled, style }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.base,
        disabled ? styles.primaryDisabled : styles.primary,
        pressed && !disabled && styles.pressed,
        style,
      ]}
    >
      <Text style={[text.button, { color: disabled ? colors.inkSoft : colors.onInk }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Full-width outlined button (先看地图 · 扫描在后台继续). */
export function OutlineButton({ label, onPress, disabled, style }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.base, styles.outline, pressed && styles.pressed, style]}
    >
      <Text style={[text.button, { color: colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    height: 52,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.ink },
  primaryDisabled: { backgroundColor: colors.borderSoft },
  outline: { borderWidth: 1.5, borderColor: colors.ink },
  pressed: { opacity: 0.8 },
});

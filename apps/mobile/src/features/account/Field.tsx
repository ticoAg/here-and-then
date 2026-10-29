import { useState } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radii, text } from '@/ui/theme';

/** A labelled text input for the account forms: grey field on a white card, black outline when focused. */
export function Field({
  label,
  hint,
  style,
  onFocus,
  onBlur,
  ...input
}: TextInputProps & { label: string; hint?: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={text.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.placeholder}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[styles.input, focused && styles.inputFocused, style]}
      />
      {hint ? <Text style={text.caption}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: {
    height: 52,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    borderWidth: 1.5,
    borderColor: colors.borderSoft,
    backgroundColor: colors.ground,
    fontSize: 16,
    color: colors.ink,
  },
  inputFocused: { borderColor: colors.ink, backgroundColor: colors.card },
});

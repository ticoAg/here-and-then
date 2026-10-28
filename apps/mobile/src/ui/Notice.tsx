import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, text } from './theme';

const TONES = {
  neutral: { bg: colors.ground, dot: colors.ink },
  warn: { bg: colors.warnBg, dot: colors.warn },
  error: { bg: colors.errorBg, dot: colors.error },
} as const;

/**
 * A one-line status box inside a card: a coloured dot, a message and an optional action.
 * Used for "3 files deleted", "access revoked" and similar.
 */
export function Notice({
  tone = 'neutral',
  children,
  action,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
  action?: { label: string; onPress: () => void; filled?: boolean };
}) {
  const t = TONES[tone];
  return (
    <View style={[styles.box, { backgroundColor: t.bg }]}>
      <View style={[styles.dot, { backgroundColor: t.dot }]} />
      <Text style={[text.caption, styles.message]}>{children}</Text>
      {action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          style={action.filled ? styles.actionFilled : styles.actionLink}
        >
          <Text style={[styles.actionText, { color: action.filled ? colors.onInk : colors.link }]}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: radii.inset,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  message: { flex: 1, color: colors.inkSoft },
  actionLink: { paddingVertical: 8, paddingHorizontal: 4 },
  actionFilled: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: radii.chip,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { fontSize: 12, fontWeight: '500' },
});

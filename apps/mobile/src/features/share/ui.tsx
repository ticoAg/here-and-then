import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { routes } from '@/navigation/routes';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

// Small pieces the share screens have in common (prototype 10): the header with a back button,
// the segmented controls, switch rows, the progress bar and label / value rows.

/** Back one screen, or to `fallback` when the screen was opened directly (a link). */
export function goBack(fallback: Href = routes.map) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function ScreenHeader({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common:back')}
        onPress={onBack ?? (() => goBack())}
        hitSlop={8}
        style={styles.back}
      >
        <Ionicons name="chevron-back" size={24} color={colors.ink} />
      </Pressable>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.right}>{right}</View>
    </View>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  compact,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  /** The smaller variant used inside a row (传输质量). */
  compact?: boolean;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={[styles.segmented, compact && styles.segmentedCompact]}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[
              styles.segment,
              compact ? styles.segmentCompact : styles.segmentWide,
              on && styles.segmentOn,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[compact ? styles.segmentTextCompact : styles.segmentText, on && styles.bold]}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SwitchRow({
  label,
  value,
  onChange,
  last,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  last?: boolean;
}) {
  return (
    <View style={[styles.optionRow, !last && styles.optionDivider]}>
      <Text style={styles.optionLabel}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.ink }}
        thumbColor={colors.card}
      />
    </View>
  );
}

/** A thin bar for the share of a transfer that is done (0 to 1). */
export function ProgressBar({ fraction, thin }: { fraction: number; thin?: boolean }) {
  const width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%` as const;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      style={[styles.track, thin && styles.trackThin]}
    >
      <View style={[styles.fill, { width }]} />
    </View>
  );
}

/** `范围 ........ 北山街`: a label on the left, the value on the right. */
export function InfoRow({
  label,
  value,
  mono,
  last,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
}) {
  const Value = mono ? MonoText : Text;
  return (
    <View style={[styles.infoRow, !last && styles.optionDivider]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Value style={styles.infoValue} numberOfLines={2}>
        {value}
      </Value>
    </View>
  );
}

/** The grey box with the shield: sharing goes device to device, no server. */
export function SecurityNote({ children }: { children: string }) {
  return (
    <View style={styles.securityNote}>
      <Ionicons
        name="shield-checkmark-outline"
        size={18}
        color={colors.ink}
        style={{ marginTop: 1 }}
      />
      <Text style={styles.securityText}>{children}</Text>
    </View>
  );
}

/** A centred message with an optional action, for states without content. */
export function EmptyState({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body?: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Ionicons name={icon} size={26} color={colors.ink} />
      </View>
      <Text style={[text.cardTitle, { textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[text.body, { textAlign: 'center' }]}>{body}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.gutter,
    paddingBottom: 6,
    minHeight: 56,
  },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  right: { width: 44, alignItems: 'flex-end', justifyContent: 'center' },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: 12,
    backgroundColor: colors.tabBorder,
  },
  segmentedCompact: { borderRadius: radii.inset },
  segment: { alignItems: 'center', justifyContent: 'center' },
  segmentWide: { flex: 1, height: 36, borderRadius: 9 },
  segmentCompact: { height: 30, paddingHorizontal: 10, borderRadius: 7 },
  segmentOn: {
    backgroundColor: colors.card,
    shadowColor: colors.ink,
    shadowOpacity: 0.14,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  segmentText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  segmentTextCompact: { fontSize: 13, color: colors.ink },
  bold: { fontWeight: '700' },
  optionRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  optionDivider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  optionLabel: { flex: 1, fontSize: 14, color: colors.ink },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surface2, overflow: 'hidden' },
  trackThin: { height: 4, borderRadius: 2 },
  fill: { height: '100%', backgroundColor: colors.ink },
  infoRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  infoLabel: { fontSize: 14, color: colors.muted },
  infoValue: { flexShrink: 1, fontSize: 14, color: colors.ink, textAlign: 'right' },
  securityNote: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    padding: 12,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.surface2,
  },
  securityText: { flex: 1, fontSize: 13, lineHeight: 20, color: colors.inkSoft },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 40, paddingHorizontal: 24 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

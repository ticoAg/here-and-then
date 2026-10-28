import { batteryGuideBrand, BATTERY_GUIDE_BRANDS, type BatteryGuideBrand } from '@hereandthen/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card } from '@/ui/Card';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Notice } from '@/ui/Notice';
import { colors, radii, spacing, text } from '@/ui/theme';

import { openBatterySettings, useBatteryOptimization } from './battery';

/**
 * Battery optimization guide: whether the app is exempt, a button to the system list, and the
 * steps for the phone brand (preselected from the manufacturer). Opened from the "record the
 * route" flow through `routes.batteryGuide`.
 */
export function BatteryGuideScreen() {
  const { t } = useTranslation('track');
  const insets = useSafeAreaInsets();
  const optimization = useBatteryOptimization();
  const detected = batteryGuideBrand(optimization?.manufacturer ?? null);
  const [chosen, setChosen] = useState<BatteryGuideBrand | null>(null);
  const brand = chosen ?? detected;

  const status = optimization?.status ?? 'unknown';
  const steps = t(`guide.brands.${brand}.steps`, { returnObjects: true }) as string[];
  const common = t('guide.common', { returnObjects: true }) as string[];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]}
    >
      <Text style={text.body}>{t('guide.intro')}</Text>

      <Card style={styles.card}>
        <Notice tone={status === 'optimized' ? 'warn' : 'neutral'}>
          {t(`guide.status.${status}`)}
        </Notice>
        {status === 'exempt' ? (
          <OutlineButton label={t('guide.openSettings')} onPress={openBatterySettings} />
        ) : (
          <PrimaryButton label={t('guide.openSettings')} onPress={openBatterySettings} />
        )}
        <Text style={text.caption}>{t('guide.openSettingsHint')}</Text>
      </Card>

      <View style={styles.section}>
        <Text style={text.label}>{t('guide.brandLabel')}</Text>
        <View style={styles.chips}>
          {BATTERY_GUIDE_BRANDS.map((b) => (
            <Chip
              key={b}
              label={t(`guide.brands.${b}.name`)}
              selected={b === brand}
              onPress={() => setChosen(b)}
            />
          ))}
        </View>
        {brand === detected && optimization?.manufacturer ? (
          <Text style={text.caption}>
            {t('guide.brandDetected')}: {optimization.manufacturer}
          </Text>
        ) : null}
      </View>

      <Card style={styles.card}>
        <Text style={text.cardTitle}>{t(`guide.brands.${brand}.name`)}</Text>
        <Text style={text.caption}>{t(`guide.brands.${brand}.system`)}</Text>
        {steps.map((step, i) => (
          <View key={i} style={styles.step}>
            <Text style={styles.stepNumber}>{i + 1}</Text>
            <Text style={[text.small, styles.stepText]}>{step}</Text>
          </View>
        ))}
        <Text style={text.caption}>{t('guide.menuNote')}</Text>
      </Card>

      <Card inset style={styles.card}>
        <Text style={text.cardTitle}>{t('guide.commonTitle')}</Text>
        {common.map((item, i) => (
          <View key={i} style={styles.step}>
            <View style={styles.bullet} />
            <Text style={[text.small, styles.stepText]}>{item}</Text>
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: spacing.gutter, paddingTop: spacing.md, gap: spacing.md },
  card: { gap: spacing.md },
  section: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radii.chip,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 13, color: colors.ink },
  chipTextSelected: { color: colors.onInk },
  step: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  stepNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    overflow: 'hidden',
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 12,
    fontWeight: '700',
    color: colors.onInk,
    backgroundColor: colors.ink,
  },
  stepText: { flex: 1 },
  bullet: { width: 6, height: 6, borderRadius: 3, marginTop: 7, backgroundColor: colors.inkSoft },
});

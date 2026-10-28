import Ionicons from '@expo/vector-icons/Ionicons';
import { localDateParts, monthGrid, shiftMonth } from '@hereandthen/core';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { formatMonthTitle } from '@/features/timeline/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

export type PickedDate = { year: number; month: number; day: number };

const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * A month calendar in a sheet, for the range of a trip made after the fact. There is no native
 * date picker in the app's dependencies; picking whole days is all the trip range needs.
 * Dates are local calendar dates; the caller turns them into instants.
 */
export function DatePickerModal({
  visible,
  value,
  min,
  max,
  onSelect,
  onClose,
}: {
  visible: boolean;
  /** The selected date. */
  value: PickedDate;
  /** Days before this are disabled. */
  min?: PickedDate;
  /** Days after this are disabled. */
  max?: PickedDate;
  onSelect: (date: PickedDate) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('trips');
  const { t: tTimeline } = useTranslation('timeline');
  const [shown, setShown] = useState({ year: value.year, month: value.month });
  useEffect(() => {
    if (visible) setShown({ year: value.year, month: value.month });
  }, [visible, value.year, value.month]);

  const weeks = useMemo(() => monthGrid(shown.year, shown.month, 0), [shown]);
  const key = (d: PickedDate) => d.year * 10_000 + d.month * 100 + d.day;
  const disabled = (d: PickedDate) =>
    (min != null && key(d) < key(min)) || (max != null && key(d) > key(max));
  const today = localDateParts(Date.now(), -new Date().getTimezoneOffset());

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('common:cancel')} style={styles.scrim} onPress={onClose} />
      <View style={styles.sheet}>
        <Text style={text.cardTitle}>{t('new.datePickerTitle')}</Text>
        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('new.previousMonth')}
            hitSlop={10}
            onPress={() => setShown((s) => shiftMonth(s.year, s.month, -1))}
          >
            <Ionicons name="chevron-back" size={22} color={colors.ink} />
          </Pressable>
          <Text style={styles.monthTitle}>{formatMonthTitle(tTimeline, shown.year, shown.month)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('new.nextMonth')}
            hitSlop={10}
            onPress={() => setShown((s) => shiftMonth(s.year, s.month, 1))}
          >
            <Ionicons name="chevron-forward" size={22} color={colors.ink} />
          </Pressable>
        </View>
        <View style={styles.week}>
          {WEEK.map((d) => (
            <Text key={d} style={styles.weekday}>
              {tTimeline(`weekdays.${d}`)}
            </Text>
          ))}
        </View>
        {weeks.map((week, w) => (
          <View key={w} style={styles.week}>
            {week.map((d) => {
              const selected = key(d) === key(value);
              const off = disabled(d);
              return (
                <Pressable
                  key={`${d.month}-${d.day}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: off }}
                  disabled={off}
                  onPress={() => {
                    onSelect({ year: d.year, month: d.month, day: d.day });
                    onClose();
                  }}
                  style={[styles.day, selected && styles.daySelected]}
                >
                  <MonoText
                    style={[
                      styles.dayText,
                      !d.inMonth && styles.dayOutside,
                      off && styles.dayOff,
                      key(d) === key(today) && !selected && styles.dayToday,
                      selected && { color: colors.onInk },
                    ]}
                  >
                    {d.day}
                  </MonoText>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(19, 23, 20, 0.4)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 8,
    padding: spacing.gutter,
    paddingBottom: 28,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: colors.card,
  },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 12, color: colors.muted, paddingVertical: 4 },
  day: {
    flex: 1,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
  },
  daySelected: { backgroundColor: colors.ink },
  dayText: { fontSize: 14 },
  dayOutside: { color: colors.placeholder },
  dayOff: { color: colors.borderSoft },
  dayToday: { color: colors.accent },
});

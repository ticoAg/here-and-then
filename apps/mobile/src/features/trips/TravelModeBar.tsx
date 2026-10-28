import Ionicons from '@expo/vector-icons/Ionicons';
import { tripDayNumber } from '@hereandthen/core';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { routes } from '@/navigation/routes';
import { colors, radii } from '@/ui/theme';

import { useActiveTrip } from './active-trip';

/**
 * "旅行模式 · <trip> · 第 N 天": the pill that tells the user travel mode is on and opens the
 * trip when tapped. Renders nothing without an active trip, so screens can always include it.
 * The parent decides where it sits (the map screen positions it under the search box).
 */
export function TravelModeBar({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation('travel');
  const trip = useActiveTrip();
  // The day number changes at midnight; checking once a minute is enough.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!trip) return null;

  const day = trip.startAt == null ? 1 : tripDayNumber(trip.startAt, now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('bar.open', { name: trip.name })}
      onPress={() => router.push(routes.trip(trip.id))}
      style={[styles.bar, style]}
    >
      <View style={styles.dot} />
      <Text numberOfLines={1} style={styles.label}>
        {t('bar.label', { name: trip.name, day })}
      </Text>
      <Ionicons name="chevron-forward" size={14} color={colors.border} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    shadowColor: colors.ink,
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  // Orange dot with a soft halo.
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FB923C',
    borderWidth: 3,
    borderColor: 'rgba(251, 146, 60, 0.3)',
    boxSizing: 'content-box',
  },
  label: { flexShrink: 1, fontSize: 12, color: colors.onInk },
});

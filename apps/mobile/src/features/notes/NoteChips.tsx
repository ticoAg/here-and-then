import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

/** The trip the note is in, dark, with a ✕ that takes the note out of the trip. */
export function TripChip({ name, onLeave }: { name: string; onLeave?: () => void }) {
  const { t } = useTranslation('notes');
  return (
    <View style={styles.trip}>
      <Ionicons name="trail-sign-outline" size={14} color={colors.onInk} />
      <Text numberOfLines={1} style={styles.tripText}>
        {name}
      </Text>
      {onLeave ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('trip.leave')}
          onPress={onLeave}
          hitSlop={6}
          style={styles.tripClose}
        >
          <Ionicons name="close" size={14} color={colors.border} />
        </Pressable>
      ) : (
        <View style={styles.tripGap} />
      )}
    </View>
  );
}

/** Shown when the note is in no trip but there is one to join. */
export function JoinTripChip({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('notes');
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.join}>
      <Ionicons name="add" size={14} color={colors.ink} />
      <Text style={styles.joinText}>{t('trip.join')}</Text>
    </Pressable>
  );
}

export type PoiChipProps = {
  /** Name of the place, when one is set. */
  name: string | null;
  /** How it got there, and how far it is from the position, in meters. */
  source: 'auto' | 'manual' | null;
  distanceM: number | null;
  /** Looking for the position or the match. */
  busy?: boolean;
  /** The note will be matched to a place later (offline). */
  pending?: boolean;
  onPress: () => void;
};

/** The place of the note. Tapping opens the place picker. */
export function PoiChip({ name, source, distanceM, busy, pending, onPress }: PoiChipProps) {
  const { t } = useTranslation('notes');
  const empty = !name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name ? t('poi.change', { name }) : t('poi.add')}
      onPress={onPress}
      style={[styles.poi, empty && styles.poiEmpty]}
    >
      <Ionicons name="location-outline" size={14} color={colors.ink} />
      {name ? (
        <>
          <Text numberOfLines={1} style={styles.poiName}>
            {name}
          </Text>
          <Text style={styles.poiMeta}>
            {source === 'auto' ? t('poi.auto') : t('poi.manual')}
            {distanceM != null ? ' · ' : ''}
            {distanceM != null ? (
              <MonoText style={styles.poiMeta}>{formatDistance(distanceM)}</MonoText>
            ) : null}
          </Text>
        </>
      ) : (
        <Text style={styles.poiName}>
          {busy ? t('poi.locating') : pending ? t('poi.pending') : t('poi.add')}
        </Text>
      )}
      <Ionicons name="chevron-forward" size={14} color={colors.faint} />
    </Pressable>
  );
}

/** "A place nearby that is not sure enough to link by itself": one tap links it. */
export function PoiSuggestion({
  name,
  distanceM,
  onAccept,
}: {
  name: string;
  distanceM: number | null;
  onAccept: () => void;
}) {
  const { t } = useTranslation('notes');
  return (
    <Pressable accessibilityRole="button" onPress={onAccept} style={styles.suggest}>
      <Ionicons name="sparkles-outline" size={14} color={colors.link} />
      <Text numberOfLines={1} style={styles.suggestText}>
        {t('poi.suggest', { name })}
        {distanceM != null ? ` · ${formatDistance(distanceM)}` : ''}
      </Text>
    </Pressable>
  );
}

/** 35 m, 1.2 km. Plain meters below a kilometer. */
export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

const styles = StyleSheet.create({
  trip: {
    height: 32,
    maxWidth: '100%',
    paddingLeft: 10,
    paddingRight: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tripText: { flexShrink: 1, color: colors.onInk, fontSize: 13 },
  tripClose: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  tripGap: { width: 6 },
  join: {
    height: 32,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.placeholder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  joinText: { color: colors.ink, fontSize: 13 },
  poi: {
    height: 32,
    maxWidth: '100%',
    paddingLeft: 10,
    paddingRight: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  poiEmpty: { borderStyle: 'dashed', borderColor: colors.placeholder },
  poiName: { flexShrink: 1, color: colors.ink, fontSize: 13, fontWeight: '500' },
  poiMeta: { color: colors.muted, fontSize: 12 },
  suggest: {
    height: 32,
    maxWidth: '100%',
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.warnBg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  suggestText: { flexShrink: 1, color: colors.link, fontSize: 13 },
});

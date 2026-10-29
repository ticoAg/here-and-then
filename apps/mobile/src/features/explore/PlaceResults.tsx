import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, text } from '@/ui/theme';

import type { PlaceHit, PlaceSearch } from './usePlaceSearch';

/**
 * The places found for what is typed in the search box of the public layer. Shown under the box;
 * picking one moves the map there.
 */
export function PlaceResults({
  search,
  onPick,
}: {
  search: PlaceSearch;
  onPick: (hit: PlaceHit) => void;
}) {
  const { t } = useTranslation('explore');
  if (search.status === 'idle') return null;

  const message =
    search.status === 'off'
      ? t('search.off')
      : search.status === 'failed'
        ? t('search.failed')
        : search.status === 'ready' && search.hits.length === 0
          ? t('search.none')
          : null;

  return (
    <View style={styles.box}>
      {search.hits.map((hit) => (
        <Pressable
          key={hit.id}
          accessibilityRole="button"
          onPress={() => onPick(hit)}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
        >
          <Ionicons name="location-outline" size={18} color={colors.inkSoft} />
          <View style={styles.names}>
            <Text numberOfLines={1} style={styles.name}>
              {hit.name}
            </Text>
            {hit.subtitle ? (
              <Text numberOfLines={1} style={text.caption}>
                {hit.subtitle}
              </Text>
            ) : null}
          </View>
        </Pressable>
      ))}
      {search.status === 'loading' && search.hits.length === 0 ? (
        <View style={styles.row}>
          <ActivityIndicator size="small" />
          <Text style={text.small}>{t('search.loading')}</Text>
        </View>
      ) : null}
      {message ? (
        <View style={styles.row}>
          <Text style={text.small}>{message}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radii.control,
    backgroundColor: colors.card,
    paddingVertical: 4,
    shadowColor: colors.ink,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  names: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, color: colors.ink },
});

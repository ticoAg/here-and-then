import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { GalleryParams } from '@/navigation/routes';
import { colors, radii } from '@/ui/theme';

import { useSourceName } from './usePhotos';

/** Removes the `sourceId` / `status` params, which shows every photo again. */
export function clearScope() {
  router.setParams({ sourceId: undefined, status: undefined });
}

/**
 * The chip for the filter that arrived with the route (the 查看 link on a source card in 我的):
 * "来源：Sony_A7IV · 源文件已删除" with an x that clears it. Nothing if the route has no filter.
 */
export function ScopeChip({ scope }: { scope: GalleryParams }) {
  const { t } = useTranslation('gallery');
  const name = useSourceName(scope.sourceId);
  if (!scope.sourceId && !scope.status) return null;

  const parts = [
    scope.sourceId ? t('scope.source', { name: name ?? t('scope.sourceUnknown') }) : null,
    scope.status ? t(`scope.status.${scope.status}`) : null,
  ].filter((p): p is string => p !== null);
  const label = parts.join(' · ');

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('scope.clear', { label })}
        onPress={clearScope}
        style={styles.chip}
      >
        <Text style={styles.text} numberOfLines={1}>
          {label}
        </Text>
        <Ionicons name="close" size={16} color={colors.ink} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  chip: {
    maxWidth: '100%',
    height: 34,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  text: { flexShrink: 1, fontSize: 13, fontWeight: '500', color: colors.ink },
});

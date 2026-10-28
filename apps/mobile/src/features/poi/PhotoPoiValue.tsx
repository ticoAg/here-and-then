import Ionicons from '@expo/vector-icons/Ionicons';
import { poiByIdQuery, setPhotoPoi } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text } from 'react-native';

import { db } from '@/db';
import {
  consumePickerResult,
  newRequestId,
  usePickerResult,
  type PoiPickResult,
} from '@/navigation/picker-result';
import { routes } from '@/navigation/routes';
import { colors } from '@/ui/theme';

import { poiName } from './poi-service';

/**
 * The value side of the 地点 row on a photo's detail page: the linked place (or "not linked") and
 * a link to change it in the picker (19, purpose `photo`). The choice is written to the photo's
 * index row only (`poiId`, `poiSource: 'manual'`); clearing is a manual choice as well.
 */
export function PhotoPoiValue({
  photoId,
  poiId,
  lat,
  lng,
}: {
  photoId: string;
  poiId: string | null;
  /** The photo's effective position, if it has one: the picker lists places around it. */
  lat: number | null;
  lng: number | null;
}) {
  const { t } = useTranslation('poi');
  const [requestId] = useState(newRequestId);
  const picked = usePickerResult<PoiPickResult>(requestId);
  const { data } = useLiveQuery(poiByIdQuery(db, poiId ?? ''), [poiId]);
  const poi = poiId ? data[0] : undefined;

  useEffect(() => {
    if (!picked) return;
    consumePickerResult(requestId);
    void setPhotoPoi(db, { photoId, poiId: picked.poiId, source: 'manual', now: Date.now() });
  }, [picked, requestId, photoId]);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push(
          routes.pickPoi({
            purpose: 'photo',
            requestId,
            ...(lat != null && lng != null ? { lat, lng } : {}),
            ...(poiId ? { poiId } : {}),
          }),
        )
      }
      hitSlop={8}
      style={styles.value}
    >
      <Text style={poi ? styles.name : styles.none} numberOfLines={2}>
        {poi ? poiName(poi) : t('photo.none')}
      </Text>
      <Text style={styles.link}>{poi ? t('photo.change') : t('photo.pick')}</Text>
      <Ionicons name="chevron-forward" size={14} color={colors.link} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  value: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  name: { fontSize: 13, color: colors.ink, textAlign: 'right', flexShrink: 1 },
  none: { fontSize: 13, color: colors.muted, textAlign: 'right' },
  link: { fontSize: 13, fontWeight: '500', color: colors.link },
});

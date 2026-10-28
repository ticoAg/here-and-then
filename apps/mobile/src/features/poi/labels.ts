import type { Poi } from '@hereandthen/db';
import type { TFunction } from 'i18next';

/**
 * The type of a place as words in the UI language (`lake` becomes 湖泊). Types without a
 * translation show the OSM value with spaces (`ice rink`); custom places say so.
 */
export function poiTypeLabel(t: TFunction, poi: Pick<Poi, 'provider' | 'type'>): string {
  if (poi.provider === 'custom') return t('type.custom');
  if (!poi.type) return '';
  return t(`type.${poi.type}`, { defaultValue: poi.type.replace(/_/g, ' ') });
}

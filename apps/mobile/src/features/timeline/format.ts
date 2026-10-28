import type { GroupPlace } from '@hereandthen/core';
import type { TFunction } from 'i18next';

/** Texts come from the `timeline` namespace; `t` is `useTranslation('timeline').t`. */

/** "2026年10月" / "Oct 2026". */
export function formatMonthTitle(t: TFunction, year: number, month: number): string {
  return t('monthTitle', { year, month: t(`months.${month}`) });
}

/** "10月3日 周六" / "Sat, Oct 3". */
export function formatDayTitle(
  t: TFunction,
  d: { month: number; day: number; weekday: number },
): string {
  return t('dayTitle', {
    month: t(`months.${d.month}`),
    day: d.day,
    weekday: t(`weekdays.${d.weekday}`),
  });
}

/** A coarse position such as "N 30.2° E 120.1°" (the hemisphere words are localized). */
export function formatCoarseCoords(t: TFunction, lat: number, lng: number): string {
  const ns = lat >= 0 ? t('place.north') : t('place.south');
  const ew = lng >= 0 ? t('place.east') : t('place.west');
  return `${ns} ${Math.abs(lat).toFixed(1)}° ${ew} ${Math.abs(lng).toFixed(1)}°`;
}

/** The place line of a group, or null when no photo of it has a position or a name. */
export function formatPlace(t: TFunction, place: GroupPlace): string | null {
  if (place.kind === 'name') return place.name;
  if (place.kind === 'coords') {
    return t('place.coords', { coords: formatCoarseCoords(t, place.lat, place.lng) });
  }
  return null;
}

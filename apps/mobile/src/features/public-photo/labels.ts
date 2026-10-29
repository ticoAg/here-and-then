import {
  headingSector,
  publicSeason,
  publicSlot,
  type PublicPhotoDto,
  type Season,
  type TimeSlot,
} from '@hereandthen/core';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Words for the pure values of `@hereandthen/core` `public-photo.ts`: compass sectors, seasons and
 * times of day. The sector names are the ones of the heading view (`heading:sectors`).
 */
export function useLabels() {
  const { t } = useTranslation('publicPhoto');

  /** `W`, `西`, ...; empty without a heading. */
  const sector = useCallback(
    (deg: number | null): string => {
      const s = headingSector(deg);
      return s ? t(`heading:sectors.${s}`) : '';
    },
    [t],
  );

  const season = useCallback((s: Season | null) => (s ? t(`season.${s}`) : ''), [t]);
  const slot = useCallback((s: TimeSlot | null) => (s ? t(`slot.${s}`) : ''), [t]);

  /** `秋 · 日落`, `秋` when the time of day is not public, empty when neither is. */
  const seasonSlot = useCallback(
    (photo: Pick<PublicPhotoDto, 'lat' | 'lng' | 'takenAt' | 'takenOffsetMin' | 'takenDate'>) =>
      [season(publicSeason(photo)), slot(publicSlot(photo))].filter((x) => x !== '').join(' · '),
    [season, slot],
  );

  return { sector, season, slot, seasonSlot };
}

import type Ionicons from '@expo/vector-icons/Ionicons';
import { PRIVACY_ZONE_KINDS, type PrivacyZoneKind } from '@hereandthen/core';

export { PRIVACY_ZONE_KINDS };
export type { PrivacyZoneKind };

/** Icons of the zone kinds (prototype: 家 house, 公司 briefcase). */
export const ZONE_KIND_ICONS: Record<
  PrivacyZoneKind,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  home: 'home-outline',
  work: 'briefcase-outline',
  other: 'location-outline',
};

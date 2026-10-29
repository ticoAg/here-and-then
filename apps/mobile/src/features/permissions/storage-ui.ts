import type Ionicons from '@expo/vector-icons/Ionicons';
import type { StorageState } from '@hereandthen/core';
import type { PrivacyZoneKind } from '@hereandthen/db';
import type { ComponentProps } from 'react';

import { colors } from '@/ui/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** The icon of each storage state, as in the legend of the batch screen (13). */
export const STORAGE_ICON: Record<StorageState, IconName> = {
  localOnly: 'phone-portrait-outline',
  cloudPrivate: 'cloud-outline',
  cloudPublic: 'globe-outline',
};

/** Segment colours of the overview bar (12): lighter means less exposed. */
export const STORAGE_COLOR: Record<StorageState, string> = {
  localOnly: colors.border,
  cloudPrivate: colors.faint,
  cloudPublic: colors.ink,
};

export const ZONE_ICON: Record<PrivacyZoneKind, IconName> = {
  home: 'home-outline',
  work: 'briefcase-outline',
  other: 'location-outline',
};

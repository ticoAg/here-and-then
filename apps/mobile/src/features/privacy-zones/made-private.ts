import { enforcePrivacyZones, listPrivacyZonesQuery, toPrivacyZone } from '@hereandthen/db';
import type { SyncSqliteDb } from '@hereandthen/db';
import { Alert } from 'react-native';

import { getAccount, requestSignIn } from '@/features/account/account-store';
import { i18n } from '@/i18n';
import { tCount } from '@/i18n/count';
import { appConfig } from '@/platform/app-config';

// Zone enforcement (decision 6) outside the zone editor: whatever moves a photo's position (a
// correction, a rescan that finds new coordinates) must take it off the public map when it lands
// in a zone. The caller runs `enforceZones` in the transaction that changed the positions and
// tells the user with `tellMadePrivate` afterwards.

/**
 * Takes every public photo that lies inside a current privacy zone off the public map (Cloud
 * private, copy kept). Call it inside the transaction that wrote the positions. Returns how many
 * photos were made private.
 */
export function enforceZones(tx: SyncSqliteDb, now: number): number {
  const zones = listPrivacyZonesQuery(tx).all().map(toPrivacyZone);
  return enforcePrivacyZones(tx, zones, now);
}

/**
 * Tells the user that `count` public photos were made Cloud private because of a privacy zone
 * (`cause: 'zone'`: a zone was saved; `'moved'`: their position changed). Nothing is shown for
 * zero. Without an account the change is only local: the Worker does not hear of it until the
 * user signs in, so the message says so and offers sign-in. `onClose` runs once the user has
 * dismissed the message (or answered the sign-in).
 */
export function tellMadePrivate(
  count: number,
  cause: 'zone' | 'moved',
  onClose?: () => void,
): void {
  if (count <= 0) {
    onClose?.();
    return;
  }
  const t = i18n.getFixedT(null, 'privacyZones');
  const signedOut = getAccount().status !== 'signedIn';
  const base = tCount(t, cause === 'zone' ? 'enforced.message' : 'moved.message', count);
  const message = signedOut ? `${base}\n\n${t('enforced.signedOut')}` : base;
  const done = () => onClose?.();
  const buttons =
    signedOut && appConfig.features.cloud
      ? [
          { text: t('enforced.ok'), style: 'cancel' as const, onPress: done },
          {
            text: t('enforced.signIn'),
            onPress: () => {
              void requestSignIn('privacyZones').finally(done);
            },
          },
        ]
      : [{ text: t('enforced.ok'), onPress: done }];
  Alert.alert(t(cause === 'zone' ? 'enforced.title' : 'moved.title'), message, buttons, {
    cancelable: true,
    onDismiss: done,
  });
}

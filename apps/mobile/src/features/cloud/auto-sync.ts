import { autoSyncCandidatesQuery, changeOwnStorage, uuidV7Floor } from '@hereandthen/db';

import { db } from '@/db';
import { getAccount } from '@/features/account/account-store';
import { useSettings } from '@/features/sources/settings-store';
import { appConfig } from '@/platform/app-config';

/**
 * "新照片自动同步到 Cloud": photos a scan added since `scanStartedAt` (UTC ms) become Cloud private
 * when the setting is on and the user is signed in; the sync engine then uploads them. Never
 * publishes. Photos the scan only found again (older ids) and photos whose original cannot be read
 * are left alone. Failures are logged, never thrown: a finished scan must stay finished.
 * Returns how many photos were queued.
 */
export function autoSyncNewPhotos(scanStartedAt: number, now: number = Date.now()): number {
  try {
    if (!appConfig.features.cloud || getAccount().status !== 'signedIn') return 0;
    const settings = useSettings.getState();
    if (!settings.cloudAutoSync) return 0;
    const ids = autoSyncCandidatesQuery(db, uuidV7Floor(scanStartedAt))
      .all()
      .map((row) => row.id);
    if (ids.length === 0) return 0;
    // Photos of another account on this phone stay local: the engine only syncs the signed-in one.
    const { plan } = db.transaction((tx) =>
      changeOwnStorage(tx, {
        ids,
        target: 'cloudPrivate',
        zones: [],
        replicaQuality: settings.cloudReplicaQuality,
        now,
        ownerId: getAccount().user?.userId ?? null,
      }),
    );
    return plan.summary.total;
  } catch (error) {
    console.warn('Automatic Cloud sync of new photos failed', error);
    return 0;
  }
}

import { eq } from 'drizzle-orm';
import type { AnySqliteDb, Mode } from './db-types';
import {
  appSettings,
  type PublicLocation,
  type ReplicaQuality,
  PUBLIC_LOCATIONS,
  REPLICA_QUALITIES,
} from './schema';

/** Typed app settings. Stored as JSON in `app_settings`, one row per key. */
export type AppSettings = {
  /** "打开 App 时自动扫描": run an incremental scan when the app opens. */
  autoScan: boolean;
  /** The first-run flow (choose sources, start the first scan) has been completed. */
  onboardingComplete: boolean;
  /** Album permission state at the last scan; a change means previously hidden photos may be visible. */
  albumPermissionSeen: string | null;

  // Cloud (M3). Local mode never reads these; they only matter once the user is signed in.
  /** "新照片自动同步到 Cloud": new photos become Cloud private (never public). */
  cloudAutoSync: boolean;
  /** "仅在 Wi-Fi 下上传": the upload queue waits for Wi-Fi. */
  cloudWifiOnly: boolean;
  /** "Cloud 副本画质" for photos uploaded from now on: the replica, not what the public sees. */
  cloudReplicaQuality: ReplicaQuality;
  /** Location precision the publish confirmation starts with. */
  publicDefaultLocation: PublicLocation;
  /** The publish confirmation starts with device and camera information hidden. */
  publicHideDevice: boolean;

  // P2P share (M5). Local only.
  /**
   * The name a P2P receiver sees when the user is not signed in (decision 3 of 7.5); null =
   * use the device model. Edited in 我的.
   */
  p2pNickname: string | null;

  // Sync bookkeeping, owned by the sync engine. The cursors belong to the account in
  // `syncOwnerId`; when another account signs in the engine resets them.
  /** The account the cursors below were made for. */
  syncOwnerId: string | null;
  /** Opaque cursor returned by the last pull (`SyncPullResponse.cursor`). */
  syncPullCursor: string | null;
  /** Rows with `updated_at` up to this value (UTC ms) have been pushed. */
  syncPushedAt: number;
};

export const DEFAULT_SETTINGS: AppSettings = {
  autoScan: true,
  onboardingComplete: false,
  albumPermissionSeen: null,
  cloudAutoSync: false,
  cloudWifiOnly: true,
  cloudReplicaQuality: 'original',
  publicDefaultLocation: 'exact',
  publicHideDevice: true,
  p2pNickname: null,
  syncOwnerId: null,
  syncPullCursor: null,
  syncPushedAt: 0,
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];

const isBoolean = (v: unknown) => typeof v === 'boolean';
const isNullableString = (v: unknown) => v === null || typeof v === 'string';
const isNonNegativeNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const oneOf = (list: readonly string[]) => (v: unknown) =>
  typeof v === 'string' && list.includes(v);

/** Whether a parsed value has the right type (and range) for its key. */
const VALID: { [K in keyof AppSettings]: (v: unknown) => boolean } = {
  autoScan: isBoolean,
  onboardingComplete: isBoolean,
  albumPermissionSeen: isNullableString,
  cloudAutoSync: isBoolean,
  cloudWifiOnly: isBoolean,
  cloudReplicaQuality: oneOf(REPLICA_QUALITIES),
  publicDefaultLocation: oneOf(PUBLIC_LOCATIONS),
  publicHideDevice: isBoolean,
  p2pNickname: isNullableString,
  syncOwnerId: isNullableString,
  syncPullCursor: isNullableString,
  syncPushedAt: isNonNegativeNumber,
};

/** Folds stored rows over the defaults. Unknown keys and unparsable or wrongly typed values are ignored. */
export function settingsFromRows(rows: readonly { key: string; value: string }[]): AppSettings {
  const out: AppSettings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    try {
      const parsed: unknown = JSON.parse(value);
      if (VALID[key as keyof AppSettings](parsed)) {
        (out as Record<string, unknown>)[key] = parsed;
      }
    } catch {
      // keep the default
    }
  }
  return out;
}

export function settingsQuery<M extends Mode>(db: AnySqliteDb<M>) {
  return db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings);
}

export function readSettingQuery<M extends Mode>(db: AnySqliteDb<M>, key: keyof AppSettings) {
  return db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key));
}

/** Insert-or-replace one setting. */
export function writeSettingQuery<M extends Mode, K extends keyof AppSettings>(
  db: AnySqliteDb<M>,
  key: K,
  value: AppSettings[K],
  now: number,
) {
  const json = JSON.stringify(value);
  return db
    .insert(appSettings)
    .values({ key, value: json, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: json, updatedAt: now } });
}

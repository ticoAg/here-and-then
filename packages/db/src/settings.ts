import { eq } from 'drizzle-orm';
import type { AnySqliteDb, Mode } from './db-types';
import { appSettings } from './schema';

/** Typed app settings. Stored as JSON in `app_settings`, one row per key. */
export type AppSettings = {
  /** "打开 App 时自动扫描": run an incremental scan when the app opens. */
  autoScan: boolean;
  /** The first-run flow (choose sources, start the first scan) has been completed. */
  onboardingComplete: boolean;
  /** Album permission state at the last scan; a change means previously hidden photos may be visible. */
  albumPermissionSeen: string | null;
};

export const DEFAULT_SETTINGS: AppSettings = {
  autoScan: true,
  onboardingComplete: false,
  albumPermissionSeen: null,
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];

/** Folds stored rows over the defaults. Unknown keys and unparsable values are ignored. */
export function settingsFromRows(rows: readonly { key: string; value: string }[]): AppSettings {
  const out: AppSettings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    try {
      const parsed: unknown = JSON.parse(value);
      const expected = typeof DEFAULT_SETTINGS[key as keyof AppSettings];
      if (parsed === null && key === 'albumPermissionSeen') {
        out.albumPermissionSeen = null;
      } else if (
        key === 'albumPermissionSeen' ? typeof parsed === 'string' : typeof parsed === expected
      ) {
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

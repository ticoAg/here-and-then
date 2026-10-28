import {
  DEFAULT_SETTINGS,
  settingsFromRows,
  settingsQuery,
  writeSettingQuery,
  type AppSettings,
} from '@hereandthen/db';
import { create } from 'zustand';

import { db } from '@/db';

type SettingsState = AppSettings & {
  /** False until the stored settings were read once after the migrations ran. */
  hydrated: boolean;
};

/**
 * App settings: the "scan when the app opens" switch, whether onboarding is done. The store is
 * the synchronous source for screens; writes go through `updateSetting`, which also persists.
 */
export const useSettings = create<SettingsState>()(() => ({
  ...DEFAULT_SETTINGS,
  hydrated: false,
}));

/** Reads the stored settings into the store. Call once after the migrations. */
export function hydrateSettings() {
  useSettings.setState({ ...settingsFromRows(settingsQuery(db).all()), hydrated: true });
}

export function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
  writeSettingQuery(db, key, value, Date.now()).run();
  useSettings.setState({ [key]: value } as Pick<AppSettings, K>);
}

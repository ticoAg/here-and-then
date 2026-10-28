import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, settingsFromRows, settingsQuery, writeSettingQuery } from '../src';
import { builder, openMigrated, rows, run } from './helpers';

describe('settingsFromRows', () => {
  it('starts from the defaults: auto-scan on, onboarding not complete', () => {
    expect(settingsFromRows([])).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.autoScan).toBe(true);
    expect(DEFAULT_SETTINGS.onboardingComplete).toBe(false);
  });

  it('parses stored JSON and ignores unknown keys and wrongly typed values', () => {
    expect(
      settingsFromRows([
        { key: 'autoScan', value: 'false' },
        { key: 'onboardingComplete', value: '"yes"' },
        { key: 'albumPermissionSeen', value: '"limited"' },
        { key: 'nope', value: '1' },
        { key: 'broken', value: '{' },
      ]),
    ).toEqual({ autoScan: false, onboardingComplete: false, albumPermissionSeen: 'limited' });
  });
});

describe('writeSettingQuery', () => {
  it('inserts, then replaces, and round-trips through settingsFromRows', () => {
    const db = openMigrated();
    run(db, writeSettingQuery(builder, 'autoScan', false, 1));
    run(db, writeSettingQuery(builder, 'onboardingComplete', true, 2));
    run(db, writeSettingQuery(builder, 'autoScan', true, 3));
    run(db, writeSettingQuery(builder, 'albumPermissionSeen', 'full', 4));
    run(db, writeSettingQuery(builder, 'albumPermissionSeen', null, 5));
    const stored = rows(db, settingsQuery(builder)).map(([key, value]) => ({
      key: key as string,
      value: value as string,
    }));
    expect(stored).toHaveLength(3);
    expect(settingsFromRows(stored)).toEqual({
      autoScan: true,
      onboardingComplete: true,
      albumPermissionSeen: null,
    });
  });
});

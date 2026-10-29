import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, settingsFromRows, settingsQuery, writeSettingQuery } from '../src';
import { builder, openMigrated, rows, run } from './helpers';

describe('settingsFromRows', () => {
  it('starts from the defaults: auto-scan on, onboarding not complete', () => {
    expect(settingsFromRows([])).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      cloudAutoSync: false,
      cloudWifiOnly: true,
      cloudReplicaQuality: 'original',
      publicDefaultLocation: 'exact',
      publicHideDevice: true,
      syncOwnerId: null,
      syncPullCursor: null,
      syncPushedAt: 0,
    });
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
    ).toEqual({
      ...DEFAULT_SETTINGS,
      autoScan: false,
      onboardingComplete: false,
      albumPermissionSeen: 'limited',
    });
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
      ...DEFAULT_SETTINGS,
      autoScan: true,
      onboardingComplete: true,
      albumPermissionSeen: null,
    });
  });
});

describe('Cloud settings', () => {
  it('round-trips the Cloud keys and the sync cursors', () => {
    const db = openMigrated();
    run(db, writeSettingQuery(builder, 'cloudAutoSync', true, 1));
    run(db, writeSettingQuery(builder, 'cloudReplicaQuality', 'long2048', 2));
    run(db, writeSettingQuery(builder, 'publicDefaultLocation', 'approx500m', 3));
    run(db, writeSettingQuery(builder, 'syncOwnerId', 'user-1', 4));
    run(db, writeSettingQuery(builder, 'syncPullCursor', '42', 5));
    run(db, writeSettingQuery(builder, 'syncPushedAt', 1_760_000_000_000, 6));
    const stored = rows(db, settingsQuery(builder)).map(([key, value]) => ({
      key: key as string,
      value: value as string,
    }));
    expect(settingsFromRows(stored)).toEqual({
      ...DEFAULT_SETTINGS,
      cloudAutoSync: true,
      cloudReplicaQuality: 'long2048',
      publicDefaultLocation: 'approx500m',
      syncOwnerId: 'user-1',
      syncPullCursor: '42',
      syncPushedAt: 1_760_000_000_000,
    });
  });

  it('ignores stored values outside the allowed set', () => {
    expect(
      settingsFromRows([
        { key: 'cloudReplicaQuality', value: '"huge"' },
        { key: 'publicDefaultLocation', value: '"nowhere"' },
        { key: 'syncPushedAt', value: '-1' },
        { key: 'cloudWifiOnly', value: '"yes"' },
        { key: 'syncPullCursor', value: '7' },
      ]),
    ).toEqual(DEFAULT_SETTINGS);
  });
});

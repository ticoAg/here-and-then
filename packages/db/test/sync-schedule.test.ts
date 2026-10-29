import { createUuidV7 } from '@hereandthen/core';
import { describe, expect, it } from 'vitest';
import {
  createPushProgress,
  REPLICA_MAX_ATTEMPTS,
  replicaFailureOutcome,
  replicaResizePlan,
  replicaRetryDelayMs,
  resizeToFit,
  syncBackoffMs,
  uploadGate,
  uuidV7Floor,
} from '../src';

describe('syncBackoffMs', () => {
  it('doubles from 5 seconds and stops at 5 minutes', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 8, 50].map((n) => syncBackoffMs(n));
    expect(delays).toEqual([5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000, 300000]);
  });

  it('spreads by 20 percent around the delay', () => {
    expect(syncBackoffMs(3, 0)).toBe(16000);
    expect(syncBackoffMs(3, 1)).toBe(24000);
    expect(syncBackoffMs(0)).toBe(5000);
  });
});

describe('replica retries', () => {
  it('waits longer after each failure, up to half an hour', () => {
    expect([1, 2, 3, 4, 20].map(replicaRetryDelayMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 1_800_000,
    ]);
  });

  it('retries transient failures until the cap and gives up at once for the others', () => {
    expect(replicaFailureOutcome(0, 'transient')).toEqual({ attempts: 1, state: 'pendingUpload' });
    expect(replicaFailureOutcome(REPLICA_MAX_ATTEMPTS - 2, 'transient').state).toBe(
      'pendingUpload',
    );
    expect(replicaFailureOutcome(REPLICA_MAX_ATTEMPTS - 1, 'transient')).toEqual({
      attempts: REPLICA_MAX_ATTEMPTS,
      state: 'failed',
    });
    expect(replicaFailureOutcome(0, 'unavailable')).toEqual({ attempts: 1, state: 'failed' });
    expect(replicaFailureOutcome(0, 'rejected')).toEqual({ attempts: 1, state: 'failed' });
  });
});

describe('uploadGate', () => {
  it('waits for a connection, and for Wi-Fi when the user asked for it', () => {
    const offline = { connected: false, wifi: false };
    const mobile = { connected: true, wifi: false };
    const wifi = { connected: true, wifi: true };
    expect(uploadGate({ wifiOnly: false, network: offline })).toBe('offline');
    expect(uploadGate({ wifiOnly: true, network: offline })).toBe('offline');
    expect(uploadGate({ wifiOnly: true, network: mobile })).toBe('waitingForWifi');
    expect(uploadGate({ wifiOnly: false, network: mobile })).toBe('ok');
    expect(uploadGate({ wifiOnly: true, network: wifi })).toBe('ok');
  });
});

describe('createPushProgress', () => {
  it('moves up to the last settled row of a finished pass, but not into the pass itself', () => {
    const p = createPushProgress({ pushedAt: 100, passStartedAt: 1000 });
    p.settled(200);
    p.settled(300);
    expect(p.pushedAt(null)).toBe(300);
    // A row written in the millisecond the pass started is pushed again next time.
    p.settled(1000);
    expect(p.pushedAt(null)).toBe(999);
  });

  it('never goes back, and stays put when nothing was settled', () => {
    const p = createPushProgress({ pushedAt: 500, passStartedAt: 1000 });
    expect(p.pushedAt(null)).toBe(500);
    p.settled(300);
    expect(p.pushedAt(null)).toBe(500);
  });

  it('stops below a row the server did not settle', () => {
    const p = createPushProgress({ pushedAt: 0, passStartedAt: 10_000 });
    p.settled(100);
    p.unsettled(200); // clock skew: pushed again next time
    p.settled(300);
    expect(p.pushedAt(null)).toBe(199);
  });

  it('does not pass the last row of a full page: more rows may share its time', () => {
    const p = createPushProgress({ pushedAt: 0, passStartedAt: 10_000 });
    p.settled(100);
    p.settled(200);
    expect(p.pushedAt(200)).toBe(199);
    p.settled(250);
    expect(p.pushedAt(null)).toBe(250);
  });
});

describe('replicaResizePlan', () => {
  it('keeps pictures that fit and resizes the long side of the others', () => {
    const plan = (width: number | null, height: number | null, orientation: number | null) =>
      replicaResizePlan({ width, height, orientation });
    expect(plan(2048, 1536, 1)).toEqual({ kind: 'keep' });
    expect(plan(4000, 3000, 1)).toEqual({ kind: 'resize', width: 2048 });
    expect(plan(3000, 4000, null)).toEqual({ kind: 'resize', height: 2048 });
    // Turned by EXIF: a 4000 x 3000 file shown upright is 3000 wide and 4000 high.
    expect(plan(4000, 3000, 6)).toEqual({ kind: 'resize', height: 2048 });
    expect(plan(null, 3000, 1)).toEqual({ kind: 'unknown' });
    expect(plan(0, 0, 1)).toEqual({ kind: 'unknown' });
  });

  it('resizeToFit looks at a decoded size', () => {
    expect(resizeToFit(2000, 1500)).toBeNull();
    expect(resizeToFit(4000, 3000)).toEqual({ width: 2048 });
    expect(resizeToFit(3000, 4000)).toEqual({ height: 2048 });
    expect(resizeToFit(5000, 5000)).toEqual({ width: 2048 });
  });
});

describe('uuidV7Floor', () => {
  it('separates ids made before and from a time', () => {
    let clock = 1_800_000_000_000;
    const make = createUuidV7({ now: () => clock, random: (b) => b.fill(255) });
    const before = make();
    clock += 1;
    const floor = uuidV7Floor(clock);
    const after = make();
    clock += 60_000;
    const later = make();
    expect(before < floor).toBe(true);
    expect(after >= floor).toBe(true);
    expect(later >= floor).toBe(true);
    expect(floor).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7000-8000-0{12}$/);
  });
});

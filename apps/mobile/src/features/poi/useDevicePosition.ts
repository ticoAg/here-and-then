import type { LatLng } from '@hereandthen/core';
import { useCallback, useEffect, useState } from 'react';

import { locationProvider } from '@/platform/location';

export type DevicePosition =
  | { state: 'loading' }
  | { state: 'ok'; at: LatLng; accuracyM: number | null }
  /** Permission not granted (`canAsk`: the system dialog can still be shown). */
  | { state: 'denied'; canAsk: boolean }
  /** Location is off, unsupported, or no fix came in time. */
  | { state: 'none' };

async function resolvePosition(): Promise<DevicePosition> {
  const permission = await locationProvider.getPermission();
  if (!locationProvider.isSupported()) return { state: 'none' };
  if (permission.state !== 'granted') return { state: 'denied', canAsk: permission.canAskAgain };
  const fix = await locationProvider.getCurrentPosition({ maxAgeMs: 60_000, timeoutMs: 8000 });
  return fix
    ? { state: 'ok', at: { lat: fix.lat, lng: fix.lng }, accuracyM: fix.accuracyM }
    : { state: 'none' };
}

/**
 * The device position while `enabled`, read once (a cached fix up to a minute old is fine for
 * listing nearby places). `request` shows the permission dialog and reads again.
 */
export function useDevicePosition(enabled: boolean): {
  position: DevicePosition;
  request: () => Promise<void>;
} {
  const [position, setPosition] = useState<DevicePosition>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void resolvePosition().then((next) => {
      if (!cancelled) setPosition(next);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, attempt]);

  const request = useCallback(async () => {
    setPosition({ state: 'loading' });
    await locationProvider.requestPermission();
    setAttempt((n) => n + 1);
  }, []);

  return { position, request };
}

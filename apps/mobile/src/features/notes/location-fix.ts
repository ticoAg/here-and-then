import { locationProvider, type LocationFix } from '@/platform/location';

export type FixStatus =
  /** A usable fix. */
  | 'ok'
  /** Reported by a mock-location source; never used for a note. */
  | 'mocked'
  /** No location permission. */
  | 'denied'
  /** The system location switch is off. */
  | 'off'
  /** Nothing within the timeout, or this build has no location module. */
  | 'none';

export type FixResult = { status: FixStatus; fix: LocationFix | null };

/**
 * One device position for a note. Asks for the permission once when `ask` is set and the system
 * has not been asked yet. It never throws. A mocked fix is reported as such and not returned:
 * a note never stores a faked position.
 */
export async function acquireFix(options: {
  ask: boolean;
  maxAgeMs: number;
  timeoutMs: number;
}): Promise<FixResult> {
  if (!locationProvider.isSupported()) return { status: 'none', fix: null };
  try {
    let permission = await locationProvider.getPermission();
    if (permission.state === 'undetermined' && options.ask) {
      permission = await locationProvider.requestPermission();
    }
    if (permission.state !== 'granted') return { status: 'denied', fix: null };
    if (!(await locationProvider.hasServicesEnabled())) return { status: 'off', fix: null };
    const fix = await locationProvider.getCurrentPosition({
      maxAgeMs: options.maxAgeMs,
      timeoutMs: options.timeoutMs,
    });
    if (!fix) return { status: 'none', fix: null };
    if (fix.mocked) return { status: 'mocked', fix: null };
    return { status: 'ok', fix };
  } catch {
    return { status: 'none', fix: null };
  }
}

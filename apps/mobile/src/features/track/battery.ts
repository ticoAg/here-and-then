import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { trackRecorder, type BatteryOptimization } from '@/platform/track-recorder';

const UNKNOWN: BatteryOptimization = { status: 'unknown', manufacturer: null };

/**
 * Whether the system keeps this app out of battery optimization, read again whenever the app
 * returns to the foreground (the user changes it in the system settings and comes back).
 * `null` while the first answer is pending.
 */
export function useBatteryOptimization(): BatteryOptimization | null {
  const [state, setState] = useState<BatteryOptimization | null>(null);
  const read = useCallback(() => {
    trackRecorder.getBatteryOptimization().then(setState, () => setState(UNKNOWN));
  }, []);

  useEffect(() => {
    read();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') read();
    });
    return () => subscription.remove();
  }, [read]);

  return state;
}

export function openBatterySettings(): void {
  trackRecorder.openBatteryOptimizationSettings().catch(() => {});
}

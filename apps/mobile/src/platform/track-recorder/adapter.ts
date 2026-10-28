import type { TrackRecorder } from './types';

/**
 * Placeholder until the `track-recorder` module lands (M2, issue #19). The feature that builds
 * the module replaces this file with its adapter and nothing else in the app changes.
 */
export const trackRecorder: TrackRecorder = {
  isSupported: () => false,
  start: () => Promise.reject(new Error('TrackRecorder is not supported in this build.')),
  stop: () => Promise.resolve(),
  getStatus: () =>
    Promise.resolve({
      state: 'idle',
      tripId: null,
      startedAt: null,
      pointCount: 0,
      lastPointAt: null,
    }),
  onPoints: () => () => {},
  drainPoints: () => Promise.resolve([]),
  getBatteryOptimization: () => Promise.resolve({ status: 'unknown', manufacturer: null }),
  openBatteryOptimizationSettings: () => Promise.resolve(),
};

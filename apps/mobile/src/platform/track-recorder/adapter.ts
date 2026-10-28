import { nativeTrackRecorder } from '../../../modules/track-recorder';
import type {
  BatteryLevel,
  TrackRecorder,
  TrackRecorderStartOptions,
  TrackRecorderStatus,
} from './types';

// Adapter over the local Expo module `modules/track-recorder` (Android foreground service).
// docs/tech-stack.md 3.5. Without the native module every call degrades to "nothing recorded".

const DEFAULT_MIN_INTERVAL_MS = 10_000;
const DEFAULT_MIN_DISTANCE_M = 10;
const DEFAULT_MAX_ACCURACY_M = 150;
const DEFAULT_HEARTBEAT_MS = 300_000;

const IDLE: TrackRecorderStatus = {
  state: 'idle',
  tripId: null,
  startedAt: null,
  pointCount: 0,
  lastPointAt: null,
  interrupted: false,
  restartCount: 0,
};

const NO_BATTERY: BatteryLevel = { level: null, charging: false };

export const trackRecorder: TrackRecorder = {
  isSupported: () => nativeTrackRecorder != null,

  async start(tripId: string, options: TrackRecorderStartOptions) {
    if (!nativeTrackRecorder) throw new Error('TrackRecorder is not supported in this build.');
    await nativeTrackRecorder.start(
      tripId,
      options.notificationTitle,
      options.notificationText,
      options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS,
      options.minDistanceM ?? DEFAULT_MIN_DISTANCE_M,
      options.maxAccuracyM ?? DEFAULT_MAX_ACCURACY_M,
      options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS,
    );
  },

  async stop() {
    await nativeTrackRecorder?.stop();
  },

  async getStatus() {
    return (await nativeTrackRecorder?.getStatus()) ?? IDLE;
  },

  onPoints(listener) {
    if (!nativeTrackRecorder) return () => {};
    const subscription = nativeTrackRecorder.addListener('onPoints', (e) =>
      listener(e.tripId, e.points),
    );
    return () => subscription.remove();
  },

  async drainPoints() {
    return (await nativeTrackRecorder?.drainPoints()) ?? [];
  },

  async acknowledgePoints(tripId, upToT) {
    await nativeTrackRecorder?.acknowledgePoints(tripId, upToT);
  },

  async requestNotificationPermission() {
    return (await nativeTrackRecorder?.requestNotificationPermission()) ?? false;
  },

  async getBattery() {
    return (await nativeTrackRecorder?.getBattery()) ?? NO_BATTERY;
  },

  async getDeviceInfo() {
    return (
      (await nativeTrackRecorder?.getDeviceInfo()) ?? {
        manufacturer: null,
        model: null,
        apiLevel: 0,
      }
    );
  },

  async getBatteryOptimization() {
    return (
      (await nativeTrackRecorder?.getBatteryOptimization()) ?? {
        status: 'unknown',
        manufacturer: null,
      }
    );
  },

  async openBatteryOptimizationSettings() {
    await nativeTrackRecorder?.openBatteryOptimizationSettings();
  },
};

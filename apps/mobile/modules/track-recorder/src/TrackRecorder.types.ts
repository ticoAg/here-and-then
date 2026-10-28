/**
 * Shape of the native `TrackRecorder` module as the Kotlin side exposes it. Features never use
 * this: they go through the `TrackRecorder` capability in `src/platform/track-recorder`, whose
 * adapter wraps this module. A future iOS module must expose the same functions.
 */

export type NativeTrackPoint = {
  /** UTC milliseconds of the fix. */
  t: number;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
};

export type NativeTrackStatus = {
  state: 'idle' | 'recording';
  /** The trip of the wanted session; also set when `interrupted`. Null when recording was stopped. */
  tripId: string | null;
  startedAt: number | null;
  pointCount: number;
  lastPointAt: number | null;
  /** Recording is wanted but the service is not running: killed by the system or its restart was refused. */
  interrupted: boolean;
  /** Times the system restarted the service after killing it, in the current session. */
  restartCount: number;
};

export type NativeBattery = {
  /** 0 to 1; null when the system does not say. */
  level: number | null;
  charging: boolean;
};

export type TrackRecorderNativeModule = {
  /**
   * Starts (or restarts) the foreground service. Rejects with code `ERR_LOCATION_PERMISSION`
   * without the foreground location permission. The numbers are clamped natively.
   */
  start(
    tripId: string,
    notificationTitle: string,
    notificationText: string,
    minIntervalMs: number,
    minDistanceM: number,
    maxAccuracyM: number,
    heartbeatMs: number,
  ): Promise<void>;
  stop(): Promise<void>;
  getStatus(): Promise<NativeTrackStatus>;
  /** Every buffered point not yet acknowledged, per trip. */
  drainPoints(): Promise<{ tripId: string; points: NativeTrackPoint[] }[]>;
  /** Removes the buffered points of a trip recorded at or before `upToT`. */
  acknowledgePoints(tripId: string, upToT: number): Promise<void>;
  /** Asks for POST_NOTIFICATIONS on Android 13+; resolves with whether notifications are allowed. */
  requestNotificationPermission(): Promise<boolean>;
  getBattery(): Promise<NativeBattery>;
  getBatteryOptimization(): Promise<{
    status: 'exempt' | 'optimized' | 'unknown';
    manufacturer: string | null;
  }>;
  openBatteryOptimizationSettings(): Promise<void>;
  getDeviceInfo(): Promise<{ manufacturer: string | null; model: string | null; apiLevel: number }>;
  addListener(
    event: 'onPoints',
    listener: (e: { tripId: string; points: NativeTrackPoint[] }) => void,
  ): { remove(): void };
};

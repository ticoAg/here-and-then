// Contract of the TrackRecorder capability (docs/tech-stack.md 3.5): records the route of a trip
// in a foreground service while travel mode is on. The native module `modules/track-recorder`
// implements it; this file is the platform contract it must satisfy.
//
// Persistence: the service keeps running when the JS side is not. It buffers the points it
// records; JS drains them (`onPoints` while the app is alive, `drainPoints` after a restart) and
// writes them to `track_points`, the only writer of the database. Buffered points stay buffered
// until JS acknowledges them (`acknowledgePoints`), so a crash between writing and acknowledging
// delivers them again; the insert-or-ignore on (trip, time) makes that harmless.

/** One recorded fix. WGS-84 degrees; `t` is UTC milliseconds of the fix. */
export type TrackPoint = {
  t: number;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  /** Meters per second. */
  speedMps: number | null;
};

export type TrackRecorderStartOptions = {
  /** Text of the persistent notification (already translated). */
  notificationTitle: string;
  notificationText: string;
  /** Minimum time between points. Default 10 000. */
  minIntervalMs?: number;
  /** Minimum movement between points. Default 10. */
  minDistanceM?: number;
  /**
   * Fixes less accurate than this are dropped (unless nothing else arrived for `heartbeatMs`).
   * Default 150; 0 keeps every fix.
   */
  maxAccuracyM?: number;
  /** While standing still, one point is still recorded this often. Default 300 000. */
  heartbeatMs?: number;
};

export type TrackRecorderState = 'idle' | 'recording';

export type TrackRecorderStatus = {
  state: TrackRecorderState;
  /** The trip being recorded; null when idle. */
  tripId: string | null;
  startedAt: number | null;
  /** Points recorded since `start`, drained or not. */
  pointCount: number;
  lastPointAt: number | null;
  /**
   * Recording is wanted but the service is not running: the system killed it, or refused to
   * restart it. `tripId` is then still the trip that was being recorded; call `start` with it to
   * resume (counters continue).
   */
  interrupted: boolean;
  /** Times the system restarted the service after killing it since `start`. */
  restartCount: number;
};

/** What the S5 benchmark records about the phone it ran on. */
export type DeviceInfo = {
  /** `Build.MANUFACTURER`, lowercase. */
  manufacturer: string | null;
  model: string | null;
  /** Android API level. */
  apiLevel: number;
};

/** The device battery, for the S5 benchmark. */
export type BatteryLevel = {
  /** 0 to 1; null when the system does not say. */
  level: number | null;
  charging: boolean;
};

/**
 * Whether the system keeps the app out of battery optimization, which is what lets the service
 * run for hours. `unknown` when the system cannot tell (or the module is missing).
 */
export type BatteryOptimization = {
  status: 'exempt' | 'optimized' | 'unknown';
  /** `Build.MANUFACTURER`, lowercase (`xiaomi`, `huawei`, `oppo`, `google`...), for brand-specific help. */
  manufacturer: string | null;
};

export interface TrackRecorder {
  /** False when the native module is not part of this build. All other calls then do nothing. */
  isSupported(): boolean;
  /**
   * Starts recording for a trip and shows the notification. Call it from the foreground, on the
   * user's action. Needs the foreground location permission (`LocationProvider.requestPermission`)
   * first; rejects without it. Starting while recording for another trip switches to the new
   * trip; starting for the trip that is being recorded or was interrupted continues its counters.
   * Never needs the background location permission.
   */
  start(tripId: string, options: TrackRecorderStartOptions): Promise<void>;
  /** Stops the service and removes the notification. Buffered points stay available to drain. */
  stop(): Promise<void>;
  getStatus(): Promise<TrackRecorderStatus>;
  /** Subscribes to new points while the app is alive. Returns the unsubscribe function. */
  onPoints(listener: (tripId: string, points: TrackPoint[]) => void): () => void;
  /**
   * Returns the buffered points that were not acknowledged yet, per trip. They are not removed:
   * write them, then call `acknowledgePoints`.
   */
  drainPoints(): Promise<{ tripId: string; points: TrackPoint[] }[]>;
  /** Drops the buffered points of the trip recorded at or before `upToT` (UTC ms). */
  acknowledgePoints(tripId: string, upToT: number): Promise<void>;
  /**
   * Asks for the notification permission where the system requires one (Android 13+) and says
   * whether notifications are allowed afterwards. Recording works when they are not: the
   * service runs, only its notification is hidden. Warn the user.
   */
  requestNotificationPermission(): Promise<boolean>;
  getBattery(): Promise<BatteryLevel>;
  getDeviceInfo(): Promise<DeviceInfo>;
  getBatteryOptimization(): Promise<BatteryOptimization>;
  /** Opens the system screen where the user exempts the app from battery optimization. */
  openBatteryOptimizationSettings(): Promise<void>;
}

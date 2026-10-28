// Contract of the TrackRecorder capability (docs/tech-stack.md 3.5): records the route of a trip
// in a foreground service while travel mode is on. The native module `modules/track-recorder`
// implements it; this file is the platform contract it must satisfy.
//
// Persistence: the service keeps running when the JS side is not. It buffers the points it
// records; JS drains them (`onPoints` while the app is alive, `drainPoints` after a restart) and
// writes them to `track_points`, the only writer of the database.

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
  /** Minimum time between points. Default 5 000. */
  minIntervalMs?: number;
  /** Minimum movement between points. Default 10. */
  minDistanceM?: number;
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
   * Starts recording for a trip and shows the notification. Needs the foreground location
   * permission (`LocationProvider.requestPermission`) first; rejects without it. Starting while
   * recording for another trip stops that recording first.
   */
  start(tripId: string, options: TrackRecorderStartOptions): Promise<void>;
  /** Stops the service and removes the notification. Buffered points stay available to drain. */
  stop(): Promise<void>;
  getStatus(): Promise<TrackRecorderStatus>;
  /** Subscribes to new points while the app is alive. Returns the unsubscribe function. */
  onPoints(listener: (tripId: string, points: TrackPoint[]) => void): () => void;
  /** Returns and clears the points buffered while no listener was attached. */
  drainPoints(): Promise<{ tripId: string; points: TrackPoint[] }[]>;
  getBatteryOptimization(): Promise<BatteryOptimization>;
  /** Opens the system screen where the user exempts the app from battery optimization. */
  openBatteryOptimizationSettings(): Promise<void>;
}

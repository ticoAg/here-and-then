// Contract of the LocationProvider capability (docs/tech-stack.md 3.5 and section 5): one-shot
// foreground position and the location permission. Continuous route recording is a different
// capability, see ../track-recorder.

export type LocationPermissionState = 'granted' | 'denied' | 'undetermined';

export type LocationPermission = {
  state: LocationPermissionState;
  /** False once the system will not show the permission dialog again: send the user to settings. */
  canAskAgain: boolean;
  /** Only an approximate location is granted. */
  approximate: boolean;
};

/** One position fix. WGS-84 degrees; `timestamp` is UTC milliseconds of the fix itself. */
export type LocationFix = {
  lat: number;
  lng: number;
  /** Horizontal accuracy radius in meters. */
  accuracyM: number | null;
  altitudeM: number | null;
  timestamp: number;
  /** Reported by a mock-location source. Check-ins must not count it as on site. */
  mocked: boolean;
};

export type CurrentPositionOptions = {
  /** A cached fix younger than this is returned at once. Default 30 000. */
  maxAgeMs?: number;
  /** How long to wait for a new fix. Default 10 000. */
  timeoutMs?: number;
};

export interface LocationProvider {
  /** False when the native module is not part of this build. All other calls then do nothing. */
  isSupported(): boolean;
  /** Reads the permission without asking. */
  getPermission(): Promise<LocationPermission>;
  /** Shows the system dialog while the permission is undetermined, then returns the result. */
  requestPermission(): Promise<LocationPermission>;
  /** Whether the system location switch is on. */
  hasServicesEnabled(): Promise<boolean>;
  /**
   * One position, or null when there is none: no permission, location off, unsupported, or no fix
   * within the timeout. It never prompts and never throws.
   */
  getCurrentPosition(options?: CurrentPositionOptions): Promise<LocationFix | null>;
}

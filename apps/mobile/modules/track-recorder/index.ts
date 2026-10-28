import native from './src/TrackRecorderModule';

export type * from './src/TrackRecorder.types';

/** The native module, or null when it is not part of this build. Use `@/platform/track-recorder`. */
export const nativeTrackRecorder = native;

/** The `code` of the error `start` rejects with when the location permission is missing. */
export const LOCATION_PERMISSION_ERROR = 'ERR_LOCATION_PERMISSION';

export function isLocationPermissionError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === LOCATION_PERMISSION_ERROR
  );
}

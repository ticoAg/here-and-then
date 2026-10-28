/**
 * Platform contract of the media-index module (docs/tech-stack.md, section 5). The Android
 * implementation lives in ../android. A future iOS implementation must satisfy this file as is.
 */

/** `limited` is Android 14 partial access and iOS limited library. */
export type PermissionState = 'full' | 'limited' | 'denied' | 'notDetermined';

export type PermissionStatus = {
  state: PermissionState;
  /** Whether unredacted GPS can be read from originals. Always true where the OS has no such gate. */
  canReadLocation: boolean;
};

export type SourceKind = 'mediastore' | 'photokit';

/** One photo as found in the library, with the EXIF fields the index keeps. Null means absent. */
export type ScannedPhoto = {
  sourceKind: SourceKind;
  /** Platform identity, never a URI. mediastore: `<volume>:<_ID>`; photokit: `localIdentifier`. */
  sourceId: string;
  /** WGS-84 degrees. */
  lat: number | null;
  lng: number | null;
  /** GPSImgDirection: camera heading, degrees clockwise from north, in [0, 360). */
  headingDeg: number | null;
  /** UTC milliseconds since epoch. */
  takenAt: number | null;
  /** OffsetTimeOriginal in minutes east of UTC; null when the file does not record it. */
  takenOffsetMin: number | null;
  make: string | null;
  model: string | null;
  focalLengthMm: number | null;
  width: number | null;
  height: number | null;
  /** EXIF Orientation, 1 to 8. */
  orientation: number | null;
};

export type ScanOptions = {
  /**
   * Opaque cursor returned by an earlier scan. Absent or null: full scan. Present: incremental
   * scan returning only items added or changed since. Deletions are not reported.
   */
  cursor?: string | null;
  /** Photos per batch. Default 500. */
  batchSize?: number;
  /**
   * Called once per batch, in order. The scan does not finish before every call has finished,
   * so the caller may write to its database inside this callback.
   */
  onBatch: (photos: ScannedPhoto[]) => void | Promise<void>;
};

export type ScanSummary = {
  /** Store this and pass it as `cursor` next time. Opaque. */
  nextCursor: string;
  /** Photos delivered across all batches. */
  count: number;
  /** Time spent in the native scan, including waiting on nothing in JS. */
  nativeElapsedMs: number;
};

export type MediaIndexNativeModule = {
  getPermission(): Promise<PermissionStatus>;
  requestPermission(): Promise<PermissionStatus>;
  scan(
    scanId: string,
    cursor: string | null,
    batchSize: number,
  ): Promise<{ nextCursor: string; count: number; nativeElapsedMs: number }>;
  getThumbnailUri(sourceId: string, maxSizePx: number): Promise<string>;
  addListener(
    event: 'onBatch',
    listener: (e: { scanId: string; photos: ScannedPhoto[] }) => void,
  ): { remove(): void };
};

export type MediaIndex = {
  /** False when the native module is not part of this build or platform. Features must degrade. */
  isSupported(): boolean;
  getPermission(): Promise<PermissionStatus>;
  requestPermission(): Promise<PermissionStatus>;
  scan(options: ScanOptions): Promise<ScanSummary>;
  /** A `file://` URI of a cached JPEG thumbnail no larger than `maxSizePx` on its long side. */
  getThumbnailUri(sourceId: string, maxSizePx?: number): Promise<string>;
};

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

/**
 * Where a photo is read from. `mediastore` and `photokit` are the system photo library of the
 * platform; `folder` is a directory the user granted access to.
 */
export type SourceKind = 'mediastore' | 'folder' | 'photokit';

/** The identity of an original. Enough to ask for a thumbnail. */
export type PhotoRef = {
  sourceKind: SourceKind;
  sourceId: string;
};

/** One photo as found in the library, with the EXIF fields the index keeps. Null means absent. */
export type ScannedPhoto = PhotoRef & {
  /**
   * Platform identity, never a URI.
   * mediastore: `<volume>:<_ID>`; folder: `<provider authority>/<document id>`; photokit: `localIdentifier`.
   */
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
  /**
   * Opaque change token of the original (folders: size and modification time). Pass the stored
   * tokens back to `scanFolder` as `known` to skip unchanged files. Null where not used.
   */
  fingerprint: string | null;
};

export type ScanOptions = {
  /**
   * Opaque cursor returned by an earlier scan. Absent or null: full scan. Present: incremental
   * scan returning only items added or changed since. Deletions are not reported: use `listIds`.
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

/** A folder the user granted access to. */
export type FolderInfo = {
  /**
   * The persisted access grant (a SAF tree URI on Android, a bookmark on iOS). It is the identity
   * of a folder source: store it, and pass it back to every folder call. Opaque to JS.
   */
  folderRef: string;
  /** Folder name for display. */
  name: string;
  /** Path below the storage volume, `/`-separated, for display. Empty for a volume root. */
  path: string;
};

export type PickFolderOptions = {
  /** Open the picker at this folder (for re-granting a revoked one). A hint; the user may pick anything. */
  initialFolderRef?: string;
};

export type FolderScanOptions = {
  folderRef: string;
  /**
   * `sourceId` to `fingerprint` of files already indexed. Files with an unchanged fingerprint are
   * not read again and not delivered, but their ids are still in `seenIds`.
   */
  known?: Record<string, string>;
  /** Photos per batch. Default 500. */
  batchSize?: number;
  onBatch: (photos: ScannedPhoto[]) => void | Promise<void>;
};

export type FolderScanSummary = {
  /** Photos delivered across all batches. */
  count: number;
  /** Files skipped because their fingerprint matched `known`. */
  skipped: number;
  /** Ids of every image found in the folder, delivered or skipped: the complete current set. */
  seenIds: string[];
  nativeElapsedMs: number;
};

export type MediaIndexNativeModule = {
  getPermission(): Promise<PermissionStatus>;
  requestPermission(): Promise<PermissionStatus>;
  reselectLimitedPhotos(): Promise<PermissionStatus>;
  scan(
    scanId: string,
    cursor: string | null,
    batchSize: number,
  ): Promise<{ nextCursor: string; count: number; nativeElapsedMs: number }>;
  listIds(): Promise<string[]>;
  pickFolder(initialFolderRef: string | null): Promise<FolderInfo | null>;
  listPersistedFolders(): Promise<FolderInfo[]>;
  hasFolderAccess(folderRef: string): Promise<boolean>;
  releaseFolder(folderRef: string): Promise<void>;
  scanFolder(
    scanId: string,
    folderRef: string,
    known: Record<string, string>,
    batchSize: number,
  ): Promise<FolderScanSummary>;
  getThumbnailUri(sourceKind: SourceKind, sourceId: string, maxSizePx: number): Promise<string>;
  addListener(
    event: 'onBatch',
    listener: (e: { scanId: string; photos: ScannedPhoto[] }) => void,
  ): { remove(): void };
};

export type MediaIndex = {
  /** False when the native module is not part of this build or platform. Features must degrade. */
  isSupported(): boolean;
  /** The `sourceKind` of this platform's photo library: `mediastore` on Android, `photokit` on iOS. */
  libraryKind: Extract<SourceKind, 'mediastore' | 'photokit'>;
  getPermission(): Promise<PermissionStatus>;
  /** Asks for photo access (and, on Android, photo location). Resolves with the new state. */
  requestPermission(): Promise<PermissionStatus>;
  /**
   * With `limited` access: shows the system picker again so the user can change which photos the
   * app may see. Photos that become visible are not reported by an incremental scan: run a full one.
   */
  reselectLimitedPhotos(): Promise<PermissionStatus>;
  scan(options: ScanOptions): Promise<ScanSummary>;
  /** Ids of every photo the library currently shows the app. The complete set, cheap to read. */
  listIds(): Promise<string[]>;
  /** Shows the system folder picker and keeps access across restarts. Null if the user cancelled. */
  pickFolder(options?: PickFolderOptions): Promise<FolderInfo | null>;
  /** Folders the app still has access to. */
  listPersistedFolders(): Promise<FolderInfo[]>;
  /** Whether the folder is still granted and readable (not revoked, moved, renamed or deleted). */
  hasFolderAccess(folderRef: string): Promise<boolean>;
  /** Gives up the grant of a folder the app no longer uses. */
  releaseFolder(folderRef: string): Promise<void>;
  /** Rejects with an error whose `code` is `FOLDER_ACCESS_ERROR` (see `isFolderAccessError`) when the folder cannot be read: its grant was revoked, or it was moved, renamed or deleted. */
  scanFolder(options: FolderScanOptions): Promise<FolderScanSummary>;
  /** A `file://` URI of a cached JPEG thumbnail no larger than `maxSizePx` on its long side. */
  getThumbnailUri(photo: PhotoRef, maxSizePx?: number): Promise<string>;
};

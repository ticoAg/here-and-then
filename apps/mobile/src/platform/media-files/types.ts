// Contract of the MediaFiles capability: the app's own files (recordings, videos, thumbnails and
// transcription models). Everything is addressed by a path relative to the app's document
// directory, `/`-separated and without a leading slash: that is what `notes.media_ref` stores,
// because `file://` URIs change between runs and installs (docs/tech-stack.md 3.2).

export interface MediaFiles {
  /** The `file://` URI of a relative path. It does not check that the file exists. */
  uriOf(relPath: string): string;
  /** The path relative to the document directory of a `file://` URI inside it; null if outside. */
  relativeTo(uri: string): string | null;
  /** Creates the directory and its parents. Nothing happens if it exists. */
  ensureDir(relDir: string): void;
  exists(relPath: string): boolean;
  /** Size in bytes; 0 when the file does not exist. */
  size(relPath: string): number;
  /**
   * Moves a file from anywhere the app can read (a cache `file://` URI from the camera or the
   * picker) to `relPath`, creating parent directories and replacing a file already there.
   */
  moveInto(sourceUri: string, relPath: string): Promise<void>;
  /** Deletes a file; nothing happens if it is not there. */
  remove(relPath: string): void;
  /** Deletes a directory with everything in it; nothing happens if it is not there. */
  removeDir(relDir: string): void;
  /** The entries directly in a directory (names only); empty when it does not exist. */
  list(relDir: string): { name: string; isDirectory: boolean }[];
  /** Reads a small text file given by a URI (used for `/proc` readings). Null when unreadable. */
  readText(uri: string): string | null;
  /** The first `length` bytes of a file given by a URI, or fewer if it is shorter. Null when unreadable. */
  readBytes(uri: string, length: number): Uint8Array | null;
  /** Size in bytes of a file given by a URI; 0 when it does not exist. */
  sizeOfUri(uri: string): number;
  /**
   * Opens the system document picker and copies the chosen file into the app cache, because the
   * picked location may not be readable by native code. Resolves to the cache file's `file://`
   * URI, or null when the user cancels.
   */
  pickFileToCache(options: { mimeTypes: string[] }): Promise<string | null>;
}

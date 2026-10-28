// Contract of the MediaPicker capability (docs/tech-stack.md 3.3): the system picker for photos
// and videos that the user chooses on purpose, as opposed to the index of the whole library.
// On Android it is the system photo picker, which needs no storage permission.

export type PickedImage = {
  /** `file://` URI of a copy in the app cache. Not the original. */
  uri: string;
  /**
   * The id of the photo in the system library (the MediaStore `_ID` on Android), when the picker
   * reports one. It is how a pick is matched to the index. Null when the user browsed the file
   * system or the library is only partly shared.
   */
  assetId: string | null;
  width: number;
  height: number;
};

export type PickedVideo = {
  /** `file://` URI of a copy in the app cache. Move it into the document directory to keep it. */
  uri: string;
  durationMs: number | null;
  width: number;
  height: number;
};

export interface MediaPicker {
  /** Opens the picker for photos. Resolves to an empty list when the user cancels. */
  pickImages(options: { limit: number }): Promise<PickedImage[]>;
  /** Opens the picker for one video. Resolves to null when the user cancels. */
  pickVideo(): Promise<PickedVideo | null>;
}

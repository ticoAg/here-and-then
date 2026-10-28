// Where a note keeps its media: `notes/<noteId>/` below the document directory. `media_ref` and
// `media_thumb_ref` store these relative paths (docs/tech-stack.md 3.2), never URIs.

export const noteDir = (noteId: string) => `notes/${noteId}`;

/** The voice recording; one file per note, appended to when the user records again. */
export const voiceRel = (noteId: string) => `${noteDir(noteId)}/voice.wav`;

/**
 * A fresh name for the video and its thumbnail each time one is staged, so that a retake never
 * shows the previous picture from the image cache.
 */
export const videoRel = (noteId: string, stamp: number) => `${noteDir(noteId)}/video-${stamp}.mp4`;
export const videoThumbRel = (noteId: string, stamp: number) =>
  `${noteDir(noteId)}/thumb-${stamp}.jpg`;

// Types shared by the editor (a DOM component, it runs in a WebView) and the native screen that
// hosts it. Everything crossing the boundary is plain JSON: the DOM component receives props that
// are serializable values and calls async functions of the native side (docs/tech-stack.md 3.6).
// This file has types only, so both sides can import it.

/** A JSON value: the arguments of the methods the native side calls on a DOM component. */
export type Json = boolean | number | string | null | Json[] | { [key: string]: Json | undefined };

/** A place the user picked for a poiCard (from the place picker, `pois` row). */
export type PlaceChoice = {
  provider: 'osm' | 'custom';
  providerId: string;
  name: string;
  lat: number;
  lng: number;
  kind: string | null;
};

/** A quick note of the trip, as the noteQuote block keeps it. */
export type NoteChoice = {
  noteId: string;
  text: string;
  kind: 'voice' | 'text';
  time: number;
  offsetMin: number;
  place: string | null;
  lat: number | null;
  lng: number | null;
};

/**
 * Result of `regenerate`: the merged document with the sentence for the banner, the meta line,
 * the title and the cover that now hold; or `ok: false` with the sentence that says why nothing
 * changed (the blog stays as it was).
 */
export type RegenerateResult =
  | { ok: true; doc: string; banner: string; meta: string; title: string; cover: string | null }
  | { ok: false; message: string };

/**
 * What `onDoc` answers: the document is saved, or it is not (a limit was hit) and `message` says
 * which. The editor keeps its text and tries again at the next change or when it is closed.
 */
export type DocSaveResult = { ok: true } | { ok: false; message: string };

/**
 * The texts of the editor. The native side words them with i18next (`blog` namespace) and passes
 * the table; `{n}` and similar placeholders are filled in the editor (`fill`).
 */
export type EditorStrings = {
  titlePlaceholder: string;
  regenerate: string;
  regenerating: string;
  changeCover: string;
  addCover: string;
  insertText: string;
  insertPhoto: string;
  insertPlace: string;
  insertRoute: string;
  insertNote: string;
  insertBar: string;
  onSite: string;
  photoMissing: string;
  captionPlaceholder: string;
  quotePlaceholder: string;
  voiceQuote: string;
  textQuote: string;
  moveUp: string;
  moveDown: string;
  remove: string;
  expandDay: string;
  collapseDay: string;
  dayTitlePlaceholder: string;
  routeAll: string;
  /** `{n}` = day number. */
  routeDay: string;
  routeEmpty: string;
  /** Day header: `{n}` places, photos, notes. */
  dayPlaces: string;
  dayPlacesOne: string;
  dayPhotos: string;
  dayPhotosOne: string;
  dayNotes: string;
  dayNotesOne: string;
  dayEmpty: string;
  /** Banner of a public blog: `{n}` photos are not public yet. */
  unpublished: string;
  unpublishedOne: string;
  publishNow: string;
  dismiss: string;
};

export type EditorProps = {
  /** The document as JSON text; read once, later changes come from `regenerate`. */
  initialDoc: string;
  initialTitle: string;
  /** Dates, route and length under the title; empty when nothing is known. */
  meta: string;
  coverPhotoId: string | null;
  /** The sentence of the draft banner; empty for a blog written from scratch (no banner). */
  banner: string;
  strings: EditorStrings;
  /** Words for the kinds of places (`lake`), from the `poi` namespace. */
  kindLabels: Record<string, string>;
  /** Safe-area inset below the insert bar, in CSS px. */
  bottomInset: number;
  /** Receives the document (JSON text) after the user changed it, debounced. */
  onDoc: (doc: string) => Promise<DocSaveResult>;
  onTitle: (title: string) => Promise<void>;
  /** Thumbnails as data URIs by photo id; null for a photo that cannot be shown. */
  loadImages: (ids: string[]) => Promise<Record<string, string | null>>;
  /** Opens the photo picker of the trip; resolves with the chosen ids (empty = cancelled). */
  pickPhotos: () => Promise<string[]>;
  /** Opens the cover picker; resolves with the new cover id, or null when cancelled. */
  pickCover: () => Promise<string | null>;
  pickPlace: () => Promise<PlaceChoice | null>;
  pickNote: () => Promise<NoteChoice | null>;
  /** Merges a fresh draft of the trip into the document (the last `onDoc` has arrived). */
  regenerate: () => Promise<RegenerateResult>;
  /**
   * The editor answers `flush()` of its handle with this once everything it had is handed over.
   * `saved` is false when the document could not be saved (the text is only in the editor).
   */
  onFlushed: (saved: boolean) => Promise<void>;
  /**
   * How many of these photos (the ones the document shows) a public blog cannot show yet because
   * they are not public: 0 for a blog that is not public. The editor asks after changes.
   */
  countUnpublished: (photoIds: string[]) => Promise<number>;
  /** Opens the publish page (26), from the banner about photos that are not public yet. */
  openPublish: () => Promise<void>;
};

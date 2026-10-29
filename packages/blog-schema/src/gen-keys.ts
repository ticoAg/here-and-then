import type { StopProvider } from './doc';

// The stable keys the generator puts in `attrs.genKey`. Regeneration matches the blocks of the new
// draft to the blocks of the current document by these keys (merge.ts), so a key must name the
// same thing every time the draft is generated: the same day, the same place, the same photo.
// The day number comes first, so a key is unique within a document. A POI visited twice in one
// day gets `withOccurrence(key, 2)` for the second visit.
//
// Keys may contain local ids (note ids). They never leave the device in the public document:
// `toPublicDoc` clears every `genKey`.

export const genKeys = {
  day: (day: number) => `d${day}`,
  /** The generated intro paragraph of a day. */
  summary: (day: number) => `d${day}:summary`,
  poi: (day: number, provider: StopProvider, providerId: string) =>
    `d${day}:poi:${provider}/${providerId}`,
  photo: (day: number, photoId: string) => `d${day}:photo:${photoId}`,
  /** A group of photos, named by its first photo. */
  photoGrid: (day: number, firstPhotoId: string) => `d${day}:grid:${firstPhotoId}`,
  note: (day: number, noteId: string) => `d${day}:note:${noteId}`,
  /** The route map of one day, or of the whole trip when `day` is null. */
  route: (day: number | null) => (day === null ? 'route:all' : `d${day}:route`),
} as const;

/** The key for the n-th (from 1) occurrence of the same thing in a day; the first has no suffix. */
export function withOccurrence(key: string, n: number): string {
  return n <= 1 ? key : `${key}#${n}`;
}

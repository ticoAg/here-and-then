import type { NoteTripChoice } from '@hereandthen/core';
import {
  insertNote,
  notePoiUsedQuery,
  type LinkSource,
  type LocationSource,
  type NoteKind,
  type StorageState,
} from '@hereandthen/db';

import { db } from '@/db';

import { afterNoteTripChanged } from './trip-link';

export type NotePosition = {
  lat: number;
  lng: number;
  source: LocationSource;
  /** Horizontal accuracy in meters; only a device fix has one. */
  accuracyM: number | null;
};

export type SaveNoteInput = {
  /** Made when the form opened: the media files already live under it. */
  id: string;
  kind: NoteKind;
  /** The text, or the caption of an image-and-text note. Empty text is stored as null. */
  body: string;
  voice?: { mediaRef: string; durationMs: number; transcript: string; transcriptLang: string | null };
  video?: { mediaRef: string; mediaThumbRef: string | null; durationMs: number | null };
  photoIds: readonly string[];
  trip: NoteTripChoice;
  /** `trips.defaultVisibility` of the trip the note is in; `localOnly` when it is in none. */
  visibility: StorageState;
  poi: { id: string; source: LinkSource } | null;
  position: NotePosition | null;
  checkIn: { on: boolean; onSite: boolean; distanceM: number | null };
  /** Saved before the POI could be matched (offline): the pending pass settles it later. */
  poiMatchPending: boolean;
  now: number;
};

/** Writes the note, its photo links and the "place used" stamp in one transaction. */
export function saveNote(input: SaveNoteInput): void {
  const { voice, video, position, poi, checkIn, trip } = input;
  const body = input.body.trim();
  db.transaction((tx) => {
    insertNote(tx, {
      now: input.now,
      photoIds: input.kind === 'photoText' ? input.photoIds : [],
      note: {
        id: input.id,
        kind: input.kind,
        body: body === '' || input.kind === 'voice' || input.kind === 'video' ? null : body,
        mediaRef: voice?.mediaRef ?? video?.mediaRef ?? null,
        mediaThumbRef: video?.mediaThumbRef ?? null,
        durationMs: voice?.durationMs ?? video?.durationMs ?? null,
        transcript: voice && voice.transcript.trim() !== '' ? voice.transcript.trim() : null,
        transcriptLang: voice && voice.transcript.trim() !== '' ? voice.transcriptLang : null,
        checkIn: checkIn.on,
        onSite: checkIn.on && checkIn.onSite,
        checkInDistanceM: checkIn.on ? checkIn.distanceM : null,
        poiId: poi?.id ?? null,
        poiSource: poi?.source ?? null,
        poiMatchPending: poi == null && input.poiMatchPending,
        lat: position?.lat ?? null,
        lng: position?.lng ?? null,
        locationSource: position?.source ?? null,
        locationAccuracyM: position?.accuracyM ?? null,
        tripId: trip.tripId,
        tripSource: trip.tripId ? (trip.tripSource ?? 'manual') : null,
        excludedTripId: trip.excludedTripId,
        storageState: input.visibility,
        createdAt: input.now,
        updatedAt: input.now,
      },
    });
    if (poi) notePoiUsedQuery(tx, { poiId: poi.id, now: input.now }).run();
  });
  afterNoteTripChanged({ noteId: input.id, joinedTripId: trip.tripId, leftTripId: null });
}

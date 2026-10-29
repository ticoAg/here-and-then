import { parseManifestItem, receivedDir, receivedRelPath } from '@hereandthen/core';
import {
  deleteReceivedPhotos,
  deleteReceivedSession,
  insertReceivedPhotos,
  markSavedToLibraryQuery,
  receivedItemIdsQuery,
  type NewReceivedPhoto,
  type ReceivedPhotoRow,
} from '@hereandthen/db';

import { db } from '@/db';
import { newId } from '@/platform/ids';
import { mediaFiles } from '@/platform/media-files';
import type { P2pJoinResult, P2pReceivedItem } from '@/platform/p2p';

import { itemPosition } from './candidates';
import { transport } from './transport';

// The photos received through P2P: rows in `received_photos` and files under `p2p/<session>/` in
// the document directory (docs/tech-stack.md 7.5). Nothing here touches `photo_records`.

/**
 * Records one file the module stored. The item is checked again (the module validates the
 * manifest too) and the row is written with the path relative to the document directory. A file
 * that was already recorded (a resumed download delivers it again) is left as it is. Returns
 * false when the item is not valid, and the file is then removed.
 */
export function storeReceivedItem(args: {
  join: P2pJoinResult;
  item: P2pReceivedItem;
  uri: string;
  now: number;
}): boolean {
  const { join, uri, now } = args;
  const item = parseManifestItem(args.item, join.metadata);
  const relative = mediaFiles.relativeTo(uri);
  if (!item) {
    if (relative) mediaFiles.remove(relative);
    return false;
  }
  const position = itemPosition(item);
  const row: NewReceivedPhoto = {
    id: newId(),
    sessionId: join.sessionId,
    itemId: item.id,
    senderName: join.senderName,
    receivedAt: now,
    filePath: relative ?? receivedRelPath(join.sessionId, item),
    originalName: item.name,
    width: item.width,
    height: item.height,
    bytes: item.bytes,
    mime: item.mime,
    takenAt: item.takenAt,
    takenOffsetMin: item.offsetMin,
    lat: position.lat,
    lng: position.lng,
    headingDeg: item.heading ?? null,
    savedToLibraryAt: null,
  };
  db.transaction((tx) => insertReceivedPhotos(tx, [row]));
  return true;
}

/** Item ids of a session that are already stored: a resumed download skips them. */
export function storedItemIds(sessionId: string): string[] {
  return receivedItemIdsQuery(db, sessionId)
    .all()
    .map((r) => r.itemId);
}

/** The `file://` URI of a received photo. */
export const receivedUri = (row: Pick<ReceivedPhotoRow, 'filePath'>) =>
  mediaFiles.uriOf(row.filePath);

/** Deletes received photos: the rows first, then the files. */
export function deleteReceived(ids: readonly string[]): void {
  const paths = db.transaction((tx) => deleteReceivedPhotos(tx, ids));
  for (const path of paths) mediaFiles.remove(path);
}

/** Deletes a whole share: its rows, its files and its folder. */
export function deleteShare(sessionId: string): void {
  const paths = db.transaction((tx) => deleteReceivedSession(tx, sessionId));
  for (const path of paths) mediaFiles.remove(path);
  mediaFiles.removeDir(receivedDir(sessionId));
}

/**
 * Copies a photo into the system photo library (the receiver's explicit action, decision 1). The
 * app's own copy stays; the library copy is an ordinary photo that the next scan indexes.
 */
export async function saveToLibrary(row: ReceivedPhotoRow): Promise<void> {
  const name = row.originalName && row.originalName !== '' ? row.originalName : `${row.itemId}.jpg`;
  await transport().saveToLibrary(receivedUri(row), name, row.mime);
  markSavedToLibraryQuery(db, row.id, Date.now()).run();
}

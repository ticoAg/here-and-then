import {
  isStoredFileName,
  parseManifestItem,
  receivedDir,
  receivedStoredPath,
} from '@hereandthen/core';
import {
  deleteReceivedPhotos,
  deleteReceivedSession,
  insertReceivedPhotos,
  markSavedToLibraryQuery,
  receivedItemIdsQuery,
  receivedPhotosOfSessionQuery,
  receivedPhotosQuery,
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
 * Records one file the module stored. `name` is the file's name inside the share's folder as the
 * module reports it: the path is built from it, not read back from the `file://` URI, whose
 * spelling of the app's folder (`/data/data/<package>` or `/data/user/0/<package>`) can differ
 * from the document directory's. The item is checked again (the module validates the manifest
 * too) and the row is written with the path relative to the document directory. A file that was
 * already recorded (a resumed download delivers it again) is left as it is. Returns false when
 * the item is not valid, and the file is then removed.
 */
export function storeReceivedItem(args: {
  join: P2pJoinResult;
  item: P2pReceivedItem;
  name: string;
  now: number;
}): boolean {
  const { join, name, now } = args;
  const item = parseManifestItem(args.item, join.metadata);
  // The file to forget if it is not valid: by its name, which is all the module needs to tell us.
  const reported = isStoredFileName(name) ? `${receivedDir(join.sessionId)}/${name}` : null;
  const relative = item ? receivedStoredPath(join.sessionId, name, item) : null;
  if (!item || relative === null) {
    if (reported) mediaFiles.remove(reported);
    return false;
  }
  const position = itemPosition(item);
  const row: NewReceivedPhoto = {
    id: newId(),
    sessionId: join.sessionId,
    itemId: item.id,
    senderName: join.senderName,
    receivedAt: now,
    filePath: relative,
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

// ---- leftovers ---------------------------------------------------------------------------------

/**
 * Removes what a receive left in a share's folder that no row points to: `.part` files of
 * downloads that were cut off, and files stored but never recorded. Call it once the module's
 * download has settled (it may still be writing before that). A folder that ends up empty with
 * no rows goes too.
 */
export function cleanupReceivedSession(sessionId: string): void {
  const dir = receivedDir(sessionId);
  const kept = new Set(
    receivedPhotosOfSessionQuery(db, sessionId)
      .all()
      .map((r) => r.filePath),
  );
  for (const entry of mediaFiles.list(dir)) {
    if (!entry.isDirectory && !kept.has(`${dir}/${entry.name}`)) {
      mediaFiles.remove(`${dir}/${entry.name}`);
    }
  }
  if (kept.size === 0) mediaFiles.removeDir(dir);
}

export type ReceivedOrphan = { path: string; directory: boolean };

/**
 * Files under `p2p/` that no received photo points to: leftovers of a session that was cut off
 * by a crash or by leaving the app, in any share's folder; a share folder with no rows at all
 * is one orphan (a directory). `except` is a session that is receiving right now.
 */
export function receivedOrphans(except: string | null = null): ReceivedOrphan[] {
  const root = 'p2p';
  const rows = receivedPhotosQuery(db).all();
  const known = new Set(rows.map((r) => r.filePath));
  const sessionsWithRows = new Set(rows.map((r) => r.sessionId));
  const orphans: ReceivedOrphan[] = [];
  for (const entry of mediaFiles.list(root)) {
    const path = `${root}/${entry.name}`;
    if (!entry.isDirectory) {
      orphans.push({ path, directory: false });
    } else if (entry.name !== except) {
      if (!sessionsWithRows.has(entry.name)) {
        orphans.push({ path, directory: true });
        continue;
      }
      for (const file of mediaFiles.list(path)) {
        const filePath = `${path}/${file.name}`;
        if (file.isDirectory) orphans.push({ path: filePath, directory: true });
        else if (!known.has(filePath)) orphans.push({ path: filePath, directory: false });
      }
    }
  }
  return orphans;
}

/** Deletes `receivedOrphans`; returns how many went. */
export function deleteReceivedOrphans(except: string | null = null): number {
  const orphans = receivedOrphans(except);
  for (const orphan of orphans) {
    if (orphan.directory) mediaFiles.removeDir(orphan.path);
    else mediaFiles.remove(orphan.path);
  }
  return orphans.length;
}

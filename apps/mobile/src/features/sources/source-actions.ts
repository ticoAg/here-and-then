import { Linking } from 'react-native';

import { db } from '@/db';
import { newId } from '@/platform/ids';
import { mediaIndex, type FolderInfo, type PermissionStatus } from '@/platform/media-index';

import { startScan } from './scan-store';
import { syncSourceAccess } from './scan-session';
import {
  ensureAlbumSource,
  ensureFolderSource,
  setAccess,
  updateFolderGrant,
  type Source,
} from './sources-repo';

const deps = () => ({ db, mediaIndex, newId, now: Date.now });

/** True when the photo library can be read, fully or in part. */
export const canReadLibrary = (p: PermissionStatus) => p.state === 'full' || p.state === 'limited';

/** Adds the platform's photo library as a source (idempotent). */
export function addAlbumSource(): Source {
  return ensureAlbumSource({ kind: mediaIndex.libraryKind, newId, now: Date.now() });
}

/** Adds the picked folders as sources (idempotent per folder). */
export function addFolderSources(folders: readonly FolderInfo[]): Source[] {
  return folders.map((folder) => ensureFolderSource({ folder, newId, now: Date.now() }));
}

/**
 * The user lost access to the photo library and wants it back: ask again, and when the system
 * will not ask any more send them to the app settings. On success the index is linked to the
 * originals again and a scan settles what changed in the meantime.
 */
export async function regrantAlbum(source: Source): Promise<'restored' | 'denied'> {
  const permission = await mediaIndex.requestPermission();
  if (!canReadLibrary(permission)) {
    await Linking.openSettings();
    return 'denied';
  }
  setAccess(source.id, 'ok', Date.now());
  void startScan('manual', { forceFull: true });
  return 'restored';
}

/** Limited access: show the system picker again so the user can choose other photos. */
export async function reselectLimitedPhotos(): Promise<PermissionStatus> {
  const permission = await mediaIndex.reselectLimitedPhotos();
  if (canReadLibrary(permission)) {
    // Photos that became visible are not reported by a cursor scan.
    void startScan('manual', { forceFull: true });
  }
  return permission;
}

/**
 * The user grants a folder again. They may pick the same folder (same grant) or, after a move or
 * rename, the folder at its new place: the source keeps its identity and takes the new grant, and
 * the scan then matches photos by their ids.
 */
export async function regrantFolder(source: Source): Promise<'restored' | 'cancelled'> {
  const folder = await mediaIndex.pickFolder({ initialFolderRef: source.grantRef ?? undefined });
  if (!folder) return 'cancelled';
  if (folder.folderRef !== source.grantRef) {
    updateFolderGrant({ sourceId: source.id, folder, now: Date.now() });
  }
  setAccess(source.id, 'ok', Date.now());
  void startScan('manual');
  return 'restored';
}

let appOpenHandled = false;

/**
 * Work to do once per app launch, after onboarding: notice lost access (always), then scan if
 * "scan when the app opens" is on. Safe to call repeatedly.
 */
export async function runAppOpenTasks(autoScan: boolean, hasSources: boolean) {
  if (appOpenHandled) return;
  appOpenHandled = true;
  if (!mediaIndex.isSupported() || !hasSources) return;
  try {
    await syncSourceAccess(deps());
  } catch {
    // Access is checked again by the scan itself.
  }
  if (autoScan) await startScan('auto');
}

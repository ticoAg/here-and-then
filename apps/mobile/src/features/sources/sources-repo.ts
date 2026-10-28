import { sources, setSourceAccess, type AccessState } from '@hereandthen/db';
import { and, eq, isNull } from 'drizzle-orm';

import { db, type Db } from '@/db';
import type { FolderInfo, SourceKind } from '@/platform/media-index';

export type Source = typeof sources.$inferSelect;

/** Name stored for the system photo library; screens show a translated label for album sources. */
export const ALBUM_SOURCE_NAME = 'Device gallery';

export const isAlbumKind = (kind: SourceKind) => kind === 'mediastore' || kind === 'photokit';

const active = isNull(sources.deletedAt);

/** Album first, then folders by name. */
export function listSources(handle: Db = db): Source[] {
  return handle
    .select()
    .from(sources)
    .where(active)
    .all()
    .sort(
      (a, b) =>
        Number(isAlbumKind(b.kind)) - Number(isAlbumKind(a.kind)) || a.name.localeCompare(b.name),
    );
}

export function getSource(id: string, handle: Db = db): Source | undefined {
  return handle
    .select()
    .from(sources)
    .where(and(eq(sources.id, id), active))
    .get();
}

/** The one source for the platform's photo library, created on first use. */
export function ensureAlbumSource(args: {
  kind: SourceKind;
  newId: () => string;
  now: number;
  handle?: Db;
}): Source {
  const handle = args.handle ?? db;
  const existing = handle
    .select()
    .from(sources)
    .where(and(eq(sources.kind, args.kind), active))
    .get();
  if (existing) return existing;
  const row = { id: args.newId(), kind: args.kind, name: ALBUM_SOURCE_NAME, updatedAt: args.now };
  handle.insert(sources).values(row).run();
  return getSource(row.id, handle)!;
}

/** Adds a folder, or returns the existing source for the same grant. */
export function ensureFolderSource(args: {
  folder: FolderInfo;
  newId: () => string;
  now: number;
  handle?: Db;
}): Source {
  const handle = args.handle ?? db;
  const existing = handle
    .select()
    .from(sources)
    .where(and(eq(sources.grantRef, args.folder.folderRef), active))
    .get();
  if (existing) return existing;
  const row = {
    id: args.newId(),
    kind: 'folder' as const,
    name: args.folder.name,
    grantRef: args.folder.folderRef,
    displayPath: args.folder.path,
    updatedAt: args.now,
  };
  handle.insert(sources).values(row).run();
  return getSource(row.id, handle)!;
}

/** The user picked the folder again (re-grant). It may be a new grant for the same folder. */
export function updateFolderGrant(args: { sourceId: string; folder: FolderInfo; now: number }) {
  db.update(sources)
    .set({
      grantRef: args.folder.folderRef,
      name: args.folder.name,
      displayPath: args.folder.path,
      updatedAt: args.now,
    })
    .where(eq(sources.id, args.sourceId))
    .run();
}

export function setAccess(sourceId: string, access: AccessState, now: number) {
  db.transaction((tx) => setSourceAccess(tx, { sourceId, access, now }));
}

export function setScanCursor(sourceId: string, cursor: string | null, now: number) {
  db.update(sources)
    .set({ scanCursor: cursor, updatedAt: now })
    .where(eq(sources.id, sourceId))
    .run();
}

import { Directory, File, Paths } from 'expo-file-system';

import type { MediaFiles } from './types';

const segments = (relPath: string) => relPath.split('/').filter(Boolean);

const fileAt = (relPath: string) => new File(Paths.document, ...segments(relPath));
const dirAt = (relDir: string) => new Directory(Paths.document, ...segments(relDir));

/** expo-file-system implementation (Android and iOS). */
export const mediaFiles: MediaFiles = {
  uriOf: (relPath) => fileAt(relPath).uri,

  relativeTo(uri) {
    const root = Paths.document.uri.endsWith('/') ? Paths.document.uri : `${Paths.document.uri}/`;
    return uri.startsWith(root) ? decodeURI(uri.slice(root.length)) : null;
  },

  ensureDir(relDir) {
    dirAt(relDir).create({ intermediates: true, idempotent: true });
  },

  exists: (relPath) => fileAt(relPath).exists,

  size: (relPath) => {
    const file = fileAt(relPath);
    return file.exists ? file.size : 0;
  },

  async moveInto(sourceUri, relPath) {
    const target = fileAt(relPath);
    target.parentDirectory.create({ intermediates: true, idempotent: true });
    if (target.exists) target.delete();
    await new File(sourceUri).move(target);
  },

  remove(relPath) {
    const file = fileAt(relPath);
    if (file.exists) file.delete();
  },

  removeDir(relDir) {
    const dir = dirAt(relDir);
    if (dir.exists) dir.delete();
  },

  list(relDir) {
    const dir = dirAt(relDir);
    if (!dir.exists) return [];
    return dir
      .list()
      .map((entry) => ({ name: entry.name, isDirectory: entry instanceof Directory }));
  },

  readText(uri) {
    try {
      return new File(uri).textSync();
    } catch {
      return null;
    }
  },

  readBytes(uri, length) {
    try {
      const handle = new File(uri).open();
      try {
        return handle.readBytesSync(length);
      } finally {
        handle.close();
      }
    } catch {
      return null;
    }
  },

  sizeOfUri(uri) {
    try {
      const file = new File(uri);
      return file.exists ? file.size : 0;
    } catch {
      return 0;
    }
  },

  async pickFileToCache({ mimeTypes }) {
    const picked = await File.pickFileAsync({ mimeTypes });
    if (picked.canceled) return null;
    const target = new File(Paths.cache, `picked-${Date.now()}-${picked.result.name}`);
    picked.result.copySync(target);
    return target.uri;
  },
};

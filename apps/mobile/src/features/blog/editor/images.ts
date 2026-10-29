import { useEffect, useSyncExternalStore } from 'react';

// The pictures of the editor. The editor runs in a WebView and has no access to the phone's
// photo library or to the app's cache folder: a `file://` address of a cached thumbnail cannot be
// loaded by a page the dev server serves, and may not be by the bundled one either. So the native
// side hands over small JPEG thumbnails as `data:` addresses (about 15 to 40 KB each), on request
// and a few at a time (`loadImages`). Node views ask for the pictures they show by photo id with
// `useImage`; this store remembers the answers and batches the requests.

export type ImageEntry =
  { status: 'loading' } | { status: 'ready'; uri: string } | { status: 'failed' };

type Loader = (ids: string[]) => Promise<Record<string, string | null>>;

/** Photos asked for in one call to the native side. */
const BATCH = 6;
/** Wait for the node views of one render to ask before the first request goes out. */
const BATCH_DELAY_MS = 25;

const LOADING: ImageEntry = { status: 'loading' };
const FAILED: ImageEntry = { status: 'failed' };

const entries = new Map<string, ImageEntry>();
const listeners = new Set<() => void>();
const wanted: string[] = [];
let loader: Loader | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

function notify() {
  for (const listener of listeners) listener();
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (wanted.length > 0 && loader) {
      const ids = wanted.splice(0, BATCH);
      try {
        const result = await loader(ids);
        for (const id of ids) {
          const uri = result[id];
          entries.set(id, uri ? { status: 'ready', uri } : FAILED);
        }
      } catch {
        for (const id of ids) entries.set(id, FAILED);
      }
      notify();
    }
  } finally {
    running = false;
  }
}

function schedule() {
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    void drain();
  }, BATCH_DELAY_MS);
}

/** The function that fetches pictures from the native side. Call it on every render of the editor. */
export function setImageLoader(next: Loader) {
  loader = next;
  if (wanted.length > 0) schedule();
}

function request(id: string) {
  if (entries.has(id)) return;
  entries.set(id, LOADING);
  wanted.push(id);
  schedule();
}

/** Forgets failures so the pictures are asked for again (the page came back to the foreground). */
export function retryFailedImages() {
  let any = false;
  for (const [id, entry] of entries) {
    if (entry.status === 'failed') {
      entries.delete(id);
      any = true;
    }
  }
  if (any) notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The picture of a photo: `loading` until the native side answered. A null id has no picture. */
export function useImage(id: string | null): ImageEntry | null {
  // Asks again when a failed picture was forgotten (`retryFailedImages`), which changes the status.
  const status = id ? entries.get(id)?.status : undefined;
  useEffect(() => {
    if (id) request(id);
  }, [id, status]);
  return useSyncExternalStore(
    subscribe,
    () => (id ? (entries.get(id) ?? LOADING) : null),
    () => null,
  );
}

/** For tests and the S3 tool: forget everything. */
export function resetImages() {
  entries.clear();
  wanted.length = 0;
  notify();
}

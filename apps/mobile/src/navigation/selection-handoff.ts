import { newId } from '@/platform/ids';

/**
 * Hands a list of photo ids from one screen to the next. A selection can be thousands of ids,
 * which must not go into a URL, so the caller puts it here and passes only the key as a param:
 *
 *   const requestId = putSelection(ids);
 *   router.push(routes.publish({ requestId }));
 *
 * The receiving screen reads it once when it opens:
 *
 *   const [ids] = useState(() => takeSelection(requestId) ?? []);
 *
 * `takeSelection` removes the entry. A screen that may be rebuilt (state restoration, hot
 * reload) uses `peekSelection` instead, which leaves it in place; it then calls `dropSelection`
 * when it is done. The store lives in memory only: after the app was killed a selection is gone
 * and the receiver gets `undefined`, which it treats as "nothing selected".
 */

/** Selections nobody took are forgotten oldest first beyond this many. */
const MAX_PENDING = 8;

const selections = new Map<string, readonly string[]>();

/** Stores a copy of `ids` and returns the key to pass as `requestId`. */
export function putSelection(ids: readonly string[]): string {
  const requestId = newId();
  selections.set(requestId, [...ids]);
  while (selections.size > MAX_PENDING) {
    const oldest = selections.keys().next().value;
    if (oldest === undefined) break;
    selections.delete(oldest);
  }
  return requestId;
}

/** The ids stored under `requestId`, or undefined. Leaves them in place. */
export function peekSelection(requestId: string | undefined): readonly string[] | undefined {
  return requestId ? selections.get(requestId) : undefined;
}

/** The ids stored under `requestId`, removed; undefined when absent or already taken. */
export function takeSelection(requestId: string | undefined): readonly string[] | undefined {
  if (!requestId) return undefined;
  const ids = selections.get(requestId);
  selections.delete(requestId);
  return ids;
}

/** Forgets a selection. */
export function dropSelection(requestId: string | undefined): void {
  if (requestId) selections.delete(requestId);
}

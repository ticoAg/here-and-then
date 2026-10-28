import { create } from 'zustand';

import { newId } from '@/platform/ids';

/**
 * How a picker screen returns its choice to the screen that opened it. Router params can only
 * carry strings in one direction, so the result goes through this small store, keyed by a request id.
 *
 * Caller:
 *   const requestId = useRef(newRequestId()).current;
 *   router.push(routes.pickPoi({ requestId, purpose: 'note', lat, lng }));
 *   const picked = usePickerResult<PoiPickResult>(requestId);   // undefined until the picker answers
 *   useEffect(() => { if (picked) { apply(picked); consumePickerResult(requestId); } }, [picked]);
 * Picker:
 *   resolvePickerResult<PoiPickResult>(requestId, { poiId });
 *   router.back();
 *
 * Leaving the picker without choosing resolves nothing: the caller keeps what it had.
 */

/** The result of `/poi/pick`. The picker has already stored the place in `pois`. */
export type PoiPickResult = {
  /** `pois.id` of the chosen place, or null when the user cleared the place. */
  poiId: string | null;
};

type PickerState = {
  results: Record<string, unknown>;
};

export const usePickerResults = create<PickerState>()(() => ({ results: {} }));

/** A fresh key for one picker round trip. */
export function newRequestId(): string {
  return newId();
}

/** Called by the picker with the user's choice. */
export function resolvePickerResult<T>(requestId: string, value: T): void {
  if (!requestId) return;
  usePickerResults.setState((s) => ({ results: { ...s.results, [requestId]: value } }));
}

/** The answer for `requestId`, reactive; undefined until the picker resolves it. */
export function usePickerResult<T>(requestId: string | undefined): T | undefined {
  return usePickerResults((s) => (requestId ? (s.results[requestId] as T | undefined) : undefined));
}

/** Removes the answer once the caller has applied it. */
export function consumePickerResult(requestId: string): void {
  usePickerResults.setState((s) => {
    if (!(requestId in s.results)) return s;
    const { [requestId]: _consumed, ...rest } = s.results;
    return { results: rest };
  });
}

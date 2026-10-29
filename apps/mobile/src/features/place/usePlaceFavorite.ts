import type { PublicPlaceDto } from '@hereandthen/core';
import { useCallback, useState } from 'react';

import { requestSignIn } from '@/features/account/account-store';

import { setPlaceFavorite, type PlaceRef } from './place-api';

export type PlaceFavorite = {
  favorited: boolean;
  count: number;
  /** A change is on its way to the server. */
  busy: boolean;
  /** The last change did not go through and was undone. */
  failed: boolean;
  toggle: () => void;
};

/**
 * The 收藏 toggle of the place page. It starts from the page's answer (`favoriteCount`, and
 * `viewer.favorited` when signed in); once the user has changed it, their change (as the server
 * confirmed it) is what shows. Tapping it signed out asks for an account first and only then sets
 * the favorite; the change shows at once and is undone when the server refuses.
 */
export function usePlaceFavorite(ref: PlaceRef | null, page: PublicPlaceDto | null): PlaceFavorite {
  const [changed, setChanged] = useState<{ favorited: boolean; count: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const favorited = changed?.favorited ?? page?.viewer?.favorited ?? false;
  const count = changed?.count ?? page?.favoriteCount ?? 0;

  const provider = ref?.provider;
  const providerId = ref?.providerId;

  const toggle = useCallback(() => {
    if (!provider || !providerId || busy) return;
    setBusy(true);
    setFailed(false);
    void (async () => {
      try {
        if (!(await requestSignIn('account'))) return;
        const next = !favorited;
        setChanged({ favorited: next, count: Math.max(0, count + (next ? 1 : -1)) });
        try {
          const result = await setPlaceFavorite({ provider, providerId }, next);
          setChanged({ favorited: result.favorited, count: result.count });
        } catch {
          setChanged({ favorited, count });
          setFailed(true);
        }
      } finally {
        setBusy(false);
      }
    })();
  }, [provider, providerId, busy, favorited, count]);

  return { favorited, count, busy, failed, toggle };
}

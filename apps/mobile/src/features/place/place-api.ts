import {
  placeTarget,
  publicPlacePath,
  publicPlaceQueryString,
  SOCIAL_FAVORITES_PATH,
  type FavoriteBody,
  type FavoriteResponse,
  type PlacePhotoFilter,
  type PlaceProvider,
  type PublicPlaceDto,
  type PublicPlaceQuery,
} from '@hereandthen/core';

import { getContent, postContent } from '@/features/public-content';

// The two calls of the place page (docs/tech-stack.md 7.4): the page itself
// (`GET /public/places/:provider/:providerId`, no login, `viewer` filled in when signed in) and
// the favorite toggle (`POST /social/favorites`, signed in).

/** Photos asked for per page: ten rows of the three-column grid. */
export const PLACE_PAGE_LIMIT = 30;

export type PlaceRef = { provider: PlaceProvider; providerId: string };

/** A first guess of where a place is and what it is called, for a place the server may not know. */
export type PlaceHint = { lat: number; lng: number; name: string | null };

export function fetchPlacePage(
  ref: PlaceRef,
  filter: PlacePhotoFilter,
  options: { hint: PlaceHint | null; cursor?: string; signal?: AbortSignal },
): Promise<PublicPlaceDto> {
  const query: PublicPlaceQuery = {
    range: filter.range,
    slot: filter.slot,
    limit: PLACE_PAGE_LIMIT,
  };
  if (options.cursor) query.cursor = options.cursor;
  if (options.hint) {
    query.hint = { lat: options.hint.lat, lng: options.hint.lng };
    if (options.hint.name) query.hint.name = options.hint.name;
  }
  return getContent<PublicPlaceDto>(
    `${publicPlacePath(ref.provider, ref.providerId)}?${publicPlaceQueryString(query)}`,
    { signal: options.signal, auth: 'optional' },
  );
}

/** Sets whether the signed-in user has the place as a favorite; repeating it changes nothing. */
export function setPlaceFavorite(ref: PlaceRef, favorited: boolean): Promise<FavoriteResponse> {
  const body: FavoriteBody = {
    kind: 'place',
    target: placeTarget(ref.provider, ref.providerId),
    favorited,
  };
  return postContent<FavoriteResponse>(SOCIAL_FAVORITES_PATH, body);
}

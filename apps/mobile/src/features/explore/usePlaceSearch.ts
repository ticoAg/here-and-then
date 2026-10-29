import { poiDisplayName, resolveLanguage } from '@hereandthen/core';
import { useEffect, useRef, useState } from 'react';

import { i18n } from '@/i18n';
import { poiProvider } from '@/platform/poi-provider';

// Place search of the public layer: any place in the world, through the Worker's POI search
// (the same provider as the place picker). Nothing is stored: the result only moves the camera.

const DEBOUNCE_MS = 400;
const TIMEOUT_MS = 6000;
const MIN_LENGTH = 2;
const MAX_HITS = 6;

export type PlaceHit = {
  id: string;
  name: string;
  subtitle: string | null;
  lat: number;
  lng: number;
};

/** `off`: no server configured. `failed`: offline or a server error. */
export type PlaceSearchStatus = 'idle' | 'loading' | 'ready' | 'failed' | 'off';

export type PlaceSearch = { status: PlaceSearchStatus; hits: readonly PlaceHit[] };

const IDLE: PlaceSearch = { status: 'idle', hits: [] };

async function searchPlaces(
  query: string,
  near: { lat: number; lng: number } | null,
): Promise<PlaceHit[]> {
  const language = i18n.language || 'en';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
  });
  let results;
  try {
    results = await Promise.race([
      poiProvider.search(query, near, resolveLanguage([language])),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
  return results.slice(0, MAX_HITS).map((r) => ({
    id: `${r.provider}:${r.providerId}`,
    name: poiDisplayName(r.names, language),
    subtitle: r.subtitle,
    lat: r.lat,
    lng: r.lng,
  }));
}

type Answer = { query: string; status: 'ready' | 'failed'; hits: readonly PlaceHit[] };

/**
 * Places matching what the user typed, once they stop typing. `near` (the map centre) only ranks
 * the answer; changing it does not search again. Typing replaces an unanswered search, and the
 * previous hits stay listed until the new answer arrives.
 */
export function usePlaceSearch(
  text: string,
  enabled: boolean,
  near: { lat: number; lng: number } | null,
): PlaceSearch {
  const [answer, setAnswer] = useState<Answer>({ query: '', status: 'ready', hits: [] });
  const nearRef = useRef(near);
  useEffect(() => {
    nearRef.current = near;
  });

  const query = text.trim();
  const active = enabled && query.length >= MIN_LENGTH;
  const supported = poiProvider.isSupported();
  useEffect(() => {
    if (!active || !supported) return;
    let current = true;
    const timer = setTimeout(() => {
      searchPlaces(query, nearRef.current).then(
        (hits) => current && setAnswer({ query, status: 'ready', hits }),
        () => current && setAnswer({ query, status: 'failed', hits: [] }),
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [active, supported, query]);

  if (!active) return IDLE;
  if (!supported) return { status: 'off', hits: [] };
  if (answer.query !== query) return { status: 'loading', hits: answer.hits };
  return answer;
}

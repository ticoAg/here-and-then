import { useLocalSearchParams } from 'expo-router';

import { PlaceScreen } from '@/features/place';
import { parsePlaceParams } from '@/navigation/routes';

/**
 * 21 地点 (#29). `provider` and `providerId` identify the place; `lat`, `lng`, `name` are optional
 * hints for a place the server has not cached yet.
 */
export default function PlaceRoute() {
  const { place, hint } = parsePlaceParams(useLocalSearchParams());
  return <PlaceScreen place={place} hint={hint} />;
}

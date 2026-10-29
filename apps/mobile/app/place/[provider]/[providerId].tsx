import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePlaceParams } from '@/navigation/routes';

/**
 * 21 地点 (#29). `provider` and `providerId` identify the place; `lat`, `lng`, `name` are optional
 * hints for a first render. Placeholder until the place page lands.
 */
export default function PlaceRoute() {
  const { place } = parsePlaceParams(useLocalSearchParams());
  return <Placeholder title={place ? `Place ${place.provider}/${place.providerId}` : 'Place'} />;
}

import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseTripParams } from '@/navigation/routes';

// Placeholder for screen 17 (旅程详情). Owned by the trips feature (#20).
export default function TripRoute() {
  const { id } = parseTripParams(useLocalSearchParams());
  return <Placeholder title={`Trip ${id}`} />;
}

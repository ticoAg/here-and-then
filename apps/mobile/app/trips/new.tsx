import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseNewTripParams } from '@/navigation/routes';

// Placeholder for screen 16 (开始旅程). Owned by the trips feature (#18).
export default function NewTripRoute() {
  const { backfill } = parseNewTripParams(useLocalSearchParams());
  return <Placeholder title={backfill ? 'New trip (backfill)' : 'New trip'} />;
}

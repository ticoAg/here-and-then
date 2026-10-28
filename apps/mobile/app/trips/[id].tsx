import { useLocalSearchParams } from 'expo-router';

import { TripDetailScreen } from '@/features/trips/TripDetailScreen';
import { parseTripParams } from '@/navigation/routes';

export default function TripRoute() {
  const { id, day, view } = parseTripParams(useLocalSearchParams());
  return <TripDetailScreen id={id} initialDay={day} initialView={view} />;
}

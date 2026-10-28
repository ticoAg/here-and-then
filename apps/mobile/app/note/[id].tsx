import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';

// Placeholder for a saved note. Owned by the notes feature (#21).
export default function NoteRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Placeholder title={`Note ${id}`} />;
}

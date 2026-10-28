import { useLocalSearchParams } from 'expo-router';

import { NewNoteScreen } from '@/features/notes/NewNoteScreen';
import { parseNewNoteParams } from '@/navigation/routes';

// Screen 18 (随手记), shown as a modal. The feature lives in src/features/notes (#21).
export default function NewNoteRoute() {
  const params = parseNewNoteParams(useLocalSearchParams());
  return <NewNoteScreen {...params} />;
}

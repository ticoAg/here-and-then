import { useLocalSearchParams } from 'expo-router';

import { NoteDetailScreen } from '@/features/notes/NoteDetailScreen';

// A saved note (text, voice, image-and-text, video, or a check-in). The feature lives in
// src/features/notes (#21).
export default function NoteRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <NoteDetailScreen id={id} />;
}

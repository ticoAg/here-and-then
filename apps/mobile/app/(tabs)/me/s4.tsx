import { Stack } from 'expo-router';

import { S4BenchmarkScreen } from '@/features/notes/S4BenchmarkScreen';

export default function S4Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S4: voice transcription' }} />
      <S4BenchmarkScreen />
    </>
  );
}

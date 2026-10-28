import { Stack } from 'expo-router';

import { S5BenchmarkScreen } from '@/features/track/S5BenchmarkScreen';

export default function S5Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S5: track recorder' }} />
      <S5BenchmarkScreen />
    </>
  );
}

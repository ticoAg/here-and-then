import { Stack } from 'expo-router';

import { S1BenchmarkScreen } from '@/features/sources/S1BenchmarkScreen';

export default function S1Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S1: media index' }} />
      <S1BenchmarkScreen />
    </>
  );
}

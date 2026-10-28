import { Stack } from 'expo-router';

import { S7BenchmarkScreen } from '@/features/poi/S7BenchmarkScreen';

export default function S7Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S7: POI service' }} />
      <S7BenchmarkScreen />
    </>
  );
}

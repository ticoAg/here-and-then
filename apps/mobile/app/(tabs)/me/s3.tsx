import { Stack } from 'expo-router';

import { S3BenchmarkScreen } from '@/features/blog/S3BenchmarkScreen';

/**
 * S3 editor test tool (#28): TipTap in an Expo DOM component on a real phone (docs/tech-stack.md
 * section 9). Linked from 我的 next to S4, S5 and S7.
 */
export default function S3Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S3: blog editor' }} />
      <S3BenchmarkScreen />
    </>
  );
}

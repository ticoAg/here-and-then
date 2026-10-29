import { Stack } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';

/**
 * S3 editor test tool (#28): TipTap in an Expo DOM component on a real phone (docs/tech-stack.md
 * section 9). Placeholder until the tool lands; link it from 我的 next to S4, S5 and S7.
 */
export default function S3Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S3: blog editor' }} />
      <Placeholder title="S3: blog editor" />
    </>
  );
}

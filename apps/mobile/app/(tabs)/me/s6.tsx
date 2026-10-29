import { Stack } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';

/**
 * S6 test tool (#7): two phones, 100 photos of 2048 px over the local-only hotspot; reports
 * success rate and time. Placeholder until `src/features/share` provides the screen.
 */
export default function S6Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S6: P2P hotspot' }} />
      <Placeholder title="S6: P2P hotspot" />
    </>
  );
}

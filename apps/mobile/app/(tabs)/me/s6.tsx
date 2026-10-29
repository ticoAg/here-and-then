import { Stack } from 'expo-router';

import { S6Screen } from '@/features/share';

/**
 * S6 test tool (#7): two phones, 100 photos of 2048 px over the local-only hotspot; reports
 * success rate, time and throughput.
 */
export default function S6Route() {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'S6: P2P hotspot' }} />
      <S6Screen />
    </>
  );
}

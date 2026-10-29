import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseShareJoinParams } from '@/navigation/routes';

/**
 * Join a share (#33): scan the sender's QR or enter the 8-digit code. Also the target of the QR
 * link when the phone's camera app opens it (`parseShareJoinParams` decodes `link`).
 * Placeholder until `src/features/share` replaces the body.
 */
export default function ShareJoinRoute() {
  const { tab } = parseShareJoinParams(useLocalSearchParams());
  return <Placeholder title={`加入共享 · ${tab}`} />;
}

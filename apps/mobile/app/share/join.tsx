import { useLocalSearchParams } from 'expo-router';

import { JoinScreen } from '@/features/share';
import { parseShareJoinParams } from '@/navigation/routes';

/**
 * Join a share (#33): scan the sender's QR or enter the 8-digit code. Also the target of the QR
 * link when the phone's camera app opens it (`parseShareJoinParams` decodes `link`).
 */
export default function ShareJoinRoute() {
  const params = parseShareJoinParams(useLocalSearchParams());
  return <JoinScreen params={params} />;
}

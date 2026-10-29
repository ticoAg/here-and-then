import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseShareReceiveParams } from '@/navigation/routes';

/**
 * The receiver's progress (#33): connecting, waiting for approval, downloading. Param:
 * `sessionId`. Placeholder until `src/features/share` replaces the body.
 */
export default function ShareReceiveRoute() {
  const { sessionId } = parseShareReceiveParams(useLocalSearchParams());
  return <Placeholder title={`接收中 ${sessionId}`} />;
}

import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseReceivedShareParams } from '@/navigation/routes';

/**
 * One received share (#33). Param: `id`, the P2P session id. Placeholder until
 * `src/features/share` replaces the body.
 */
export default function ReceivedShareRoute() {
  const { sessionId } = parseReceivedShareParams(useLocalSearchParams());
  return <Placeholder title={`收到的共享 ${sessionId}`} />;
}

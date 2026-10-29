import { useLocalSearchParams } from 'expo-router';

import { ReceivedShareScreen } from '@/features/share';
import { parseReceivedShareParams } from '@/navigation/routes';

/** One received share (#33). Param: `id`, the P2P session id. */
export default function ReceivedShareRoute() {
  const { sessionId } = parseReceivedShareParams(useLocalSearchParams());
  return <ReceivedShareScreen sessionId={sessionId} />;
}

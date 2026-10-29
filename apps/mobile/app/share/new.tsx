import { useLocalSearchParams } from 'expo-router';

import { CreateShareScreen } from '@/features/share';
import { parseShareNewParams } from '@/navigation/routes';

/**
 * 10 创建共享 (#33): choose the scope (map area / time range / manual pick) and the options,
 * then start the session. Params: `scope`, `bbox`, `from`, `to`, `requestId` (see
 * `parseShareNewParams`). Open it with `routes.shareNew(...)`.
 */
export default function ShareNewRoute() {
  const params = parseShareNewParams(useLocalSearchParams());
  // A new set of params is a new share: the screen starts again from them.
  const key = `${params.scope}|${params.bbox ? Object.values(params.bbox).join(',') : ''}|${params.from}|${params.to}|${params.requestId}`;
  return <CreateShareScreen key={key} params={params} />;
}

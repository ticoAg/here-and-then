import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseShareNewParams } from '@/navigation/routes';

/**
 * 10 创建共享 (#33): choose the scope (map area / time range / manual pick) and the options,
 * then start the session. Params: `scope`, `bbox`, `from`, `to`, `requestId` (see
 * `parseShareNewParams`). Open it with `routes.shareNew(...)`. Placeholder until the share
 * feature (`src/features/share`) replaces the body.
 */
export default function ShareNewRoute() {
  const params = parseShareNewParams(useLocalSearchParams());
  return <Placeholder title={`10 共享 · ${params.scope}`} />;
}

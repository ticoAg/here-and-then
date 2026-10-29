import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseBatchParams } from '@/navigation/routes';

/** 13 批量设置 (#25). `requestId` carries the preselected photos (selection-handoff). */
export default function BatchRoute() {
  const { requestId } = parseBatchParams(useLocalSearchParams());
  return <Placeholder title={`Batch settings ${requestId}`} />;
}

import { useLocalSearchParams } from 'expo-router';

import { BatchScreen } from '@/features/permissions/BatchScreen';
import { parseBatchParams } from '@/navigation/routes';

/** 13 批量设置 (#25). `requestId` carries the preselected photos (selection-handoff). */
export default function BatchRoute() {
  const { requestId } = parseBatchParams(useLocalSearchParams());
  return <BatchScreen requestId={requestId} />;
}

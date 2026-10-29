import { useLocalSearchParams } from 'expo-router';

import { PublishScreen } from '@/features/publish/PublishScreen';
import { parsePublishParams } from '@/navigation/routes';

/** 14 公开确认 (#26), a modal. `requestId` carries the photos to publish (selection-handoff). */
export default function PublishRoute() {
  const { requestId } = parsePublishParams(useLocalSearchParams());
  return <PublishScreen requestId={requestId} />;
}

import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseReceivedPhotoParams } from '@/navigation/routes';

/**
 * One received photo (#33), with save to the photo library and delete. Param: `id`,
 * `received_photos.id`. Placeholder until `src/features/share` replaces the body.
 */
export default function ReceivedPhotoRoute() {
  const { id } = parseReceivedPhotoParams(useLocalSearchParams());
  return <Placeholder title={`收到的照片 ${id}`} />;
}

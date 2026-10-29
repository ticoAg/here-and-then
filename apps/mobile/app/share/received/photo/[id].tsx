import { useLocalSearchParams } from 'expo-router';

import { ReceivedPhotoScreen } from '@/features/share';
import { parseReceivedPhotoParams } from '@/navigation/routes';

/**
 * One received photo (#33), with save to the photo library and delete. Param: `id`,
 * `received_photos.id`.
 */
export default function ReceivedPhotoRoute() {
  const { id } = parseReceivedPhotoParams(useLocalSearchParams());
  return <ReceivedPhotoScreen id={id} />;
}

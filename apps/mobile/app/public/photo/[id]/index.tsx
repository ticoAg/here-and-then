import { useLocalSearchParams } from 'expo-router';

import { PublicPhotoScreen } from '@/features/public-photo';
import { parsePublicPhotoParams } from '@/navigation/routes';

/** 23 公开照片详情 (#32). `id` is the public photo id. */
export default function PublicPhotoRoute() {
  const { id } = parsePublicPhotoParams(useLocalSearchParams());
  return <PublicPhotoScreen key={id} id={id} />;
}

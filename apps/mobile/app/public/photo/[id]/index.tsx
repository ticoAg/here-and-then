import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePublicPhotoParams } from '@/navigation/routes';

/** 23 公开照片详情 (#32). `id` is the public photo id. Placeholder until the detail lands. */
export default function PublicPhotoRoute() {
  const { id } = parsePublicPhotoParams(useLocalSearchParams());
  return <Placeholder title={`Public photo ${id}`} />;
}

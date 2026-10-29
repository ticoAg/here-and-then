import { useLocalSearchParams } from 'expo-router';

import { SameSpotScreen } from '@/features/public-photo';
import { parsePublicPhotoParams } from '@/navigation/routes';

/** 25 同机位对比 (#32). `id` is the base photo. */
export default function SameSpotRoute() {
  const { id } = parsePublicPhotoParams(useLocalSearchParams());
  return <SameSpotScreen key={id} id={id} />;
}

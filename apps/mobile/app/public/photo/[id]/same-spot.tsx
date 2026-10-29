import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePublicPhotoParams } from '@/navigation/routes';

/** 25 同机位对比 (#32). `id` is the base photo. Placeholder until the comparison lands. */
export default function SameSpotRoute() {
  const { id } = parsePublicPhotoParams(useLocalSearchParams());
  return <Placeholder title={`Same spot as ${id}`} />;
}

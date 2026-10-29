import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePublicUserParams } from '@/navigation/routes';

/** 24 拍摄者主页 (#32). `id` is the photographer's user id. Placeholder until the profile lands. */
export default function PublicUserRoute() {
  const { id } = parsePublicUserParams(useLocalSearchParams());
  return <Placeholder title={`Photographer ${id}`} />;
}

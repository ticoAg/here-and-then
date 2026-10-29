import { useLocalSearchParams } from 'expo-router';

import { PublicUserScreen } from '@/features/public-photo';
import { parsePublicUserParams } from '@/navigation/routes';

/** 24 拍摄者主页 (#32). `id` is the photographer's user id. */
export default function PublicUserRoute() {
  const { id } = parsePublicUserParams(useLocalSearchParams());
  return <PublicUserScreen key={id} id={id} />;
}

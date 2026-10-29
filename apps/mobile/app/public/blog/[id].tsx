import { useLocalSearchParams } from 'expo-router';

import { PublicBlogScreen } from '@/features/public-blog';
import { parsePublicBlogParams } from '@/navigation/routes';

/** 22 他人的游记 (#30). `id` is the public blog id. */
export default function PublicBlogRoute() {
  const { id } = parsePublicBlogParams(useLocalSearchParams());
  return <PublicBlogScreen id={id} />;
}

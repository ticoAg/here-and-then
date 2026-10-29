import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePublicBlogParams } from '@/navigation/routes';

/** 22 他人的游记 (#30). `id` is the public blog id. Placeholder until the reader lands. */
export default function PublicBlogRoute() {
  const { id } = parsePublicBlogParams(useLocalSearchParams());
  return <Placeholder title={`Public blog ${id}`} />;
}

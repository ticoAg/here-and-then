import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseBlogParams } from '@/navigation/routes';

/** 20 游记编辑 (#28). `id` is a blog id, or `new` with `tripId`. Placeholder until the editor lands. */
export default function BlogRoute() {
  const { blogId, tripId } = parseBlogParams(useLocalSearchParams());
  return <Placeholder title={`Blog ${blogId ?? `new (trip ${tripId})`}`} />;
}

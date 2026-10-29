import { useLocalSearchParams } from 'expo-router';

import { BlogEditorScreen } from '@/features/blog/BlogEditorScreen';
import { parseBlogParams } from '@/navigation/routes';

/** 20 游记编辑 (#28). `id` is a blog id, or `new` with `tripId`: the trip's blog is opened or made. */
export default function BlogRoute() {
  const { blogId, tripId } = parseBlogParams(useLocalSearchParams());
  return <BlogEditorScreen blogId={blogId} tripId={tripId} />;
}

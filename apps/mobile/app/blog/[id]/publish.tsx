import { useLocalSearchParams } from 'expo-router';

import { BlogPublishScreen } from '@/features/blog/BlogPublishScreen';
import { parseBlogPublishParams } from '@/navigation/routes';

/** 26 游记发布确认 (#28), a modal. */
export default function BlogPublishRoute() {
  const { blogId } = parseBlogPublishParams(useLocalSearchParams());
  return <BlogPublishScreen blogId={blogId} />;
}

import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseBlogPublishParams } from '@/navigation/routes';

/** 26 游记发布确认 (#28), a modal. Placeholder until the publish page lands. */
export default function BlogPublishRoute() {
  const { blogId } = parseBlogPublishParams(useLocalSearchParams());
  return <Placeholder title={`Publish blog ${blogId}`} />;
}

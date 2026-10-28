import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';

/**
 * Reserved for 07 照片详情 (#15). Param: `id`, a `photo_records.id`. Open it with `routes.photo(id)`
 * from `@/navigation/routes`. Replace this placeholder; keep the file path and param name.
 */
export default function PhotoDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Placeholder title={`Photo ${id}`} />;
}

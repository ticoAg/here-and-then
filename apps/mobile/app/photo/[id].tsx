import { useLocalSearchParams } from 'expo-router';

import { PhotoDetailScreen } from '@/features/photo/PhotoDetailScreen';

/** 07 照片详情 (#15). Param: `id`, a `photo_records.id`. Open it with `routes.photo(id)`. */
export default function PhotoDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PhotoDetailScreen id={id} />;
}

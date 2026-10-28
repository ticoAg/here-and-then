import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseGalleryParams } from '@/navigation/routes';

/**
 * Reserved for 06 图库 and 05 时间轴 (#13, #14; the timeline is a toggle in this screen's top right).
 * Search params, read with `parseGalleryParams`: `sourceId` (a `sources.id`) and `status` (a
 * `SourceStatus`, for example `missing` for deleted originals). They map onto `PhotoFilter`
 * (`dataSourceId`, `statuses`) of `@hereandthen/db`. The 我的 screen links here with both.
 * Replace this placeholder; keep the file path.
 */
export default function GalleryRoute() {
  const filter = parseGalleryParams(useLocalSearchParams());
  return <Placeholder title={`Gallery ${filter.sourceId ?? ''} ${filter.status ?? ''}`.trim()} />;
}

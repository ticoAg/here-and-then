import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseFixIds } from '@/navigation/routes';

/**
 * Reserved for 08 补充位置与朝向 (#16), shown as a modal. Param: `ids`, comma-separated
 * `photo_records.id`s (one or several photos fixed together). Open it with `routes.fix(ids)`.
 * Replace this placeholder; keep the file path and param name.
 */
export default function FixRoute() {
  const ids = parseFixIds(useLocalSearchParams());
  return <Placeholder title={`Fix ${ids.length} photo(s)`} />;
}

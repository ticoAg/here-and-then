import { useLocalSearchParams } from 'expo-router';

import { FixScreen } from '@/features/fix/FixScreen';
import { parseFixIds } from '@/navigation/routes';

/**
 * 08 补充位置与朝向 (#16), shown as a modal. Param: `ids`, comma-separated `photo_records.id`s
 * (one or several photos fixed together). Open it with `routes.fix(ids)`.
 */
export default function FixRoute() {
  const ids = parseFixIds(useLocalSearchParams());
  // Keyed by the ids so a different selection starts from a clean state.
  return <FixScreen key={ids.join(',')} ids={ids} />;
}

import { useLocalSearchParams } from 'expo-router';

import { PoiPickerScreen } from '@/features/poi/PoiPickerScreen';
import { parsePoiPickParams } from '@/navigation/routes';

/**
 * 19 选择地点 (#22), shown as a modal. Open it with `routes.pickPoi(...)`; the choice comes back
 * through `src/navigation/picker-result.ts` under `requestId` (see `PoiPickResult`).
 */
export default function PoiPickRoute() {
  const { at, purpose, requestId, poiId } = parsePoiPickParams(useLocalSearchParams());
  // Keyed by the request so a second opening starts from a clean state.
  return (
    <PoiPickerScreen
      key={requestId || 'none'}
      at={at}
      purpose={purpose}
      requestId={requestId}
      poiId={poiId}
    />
  );
}

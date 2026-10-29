import { useLocalSearchParams } from 'expo-router';

import { ZoneEditorScreen } from '@/features/privacy-zones/ZoneEditorScreen';
import { parsePrivacyZoneParams } from '@/navigation/routes';

/** 隐私区域 (#26): add (`id` = `new`) or edit a zone. */
export default function PrivacyZoneRoute() {
  const { zoneId } = parsePrivacyZoneParams(useLocalSearchParams());
  return <ZoneEditorScreen key={zoneId ?? 'new'} zoneId={zoneId} />;
}

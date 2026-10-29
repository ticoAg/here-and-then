import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parsePrivacyZoneParams } from '@/navigation/routes';

/** 隐私区域 (#26): add (`id` = `new`) or edit a zone. Placeholder until the feature lands. */
export default function PrivacyZoneRoute() {
  const { zoneId } = parsePrivacyZoneParams(useLocalSearchParams());
  return <Placeholder title={zoneId ? `Privacy zone ${zoneId}` : 'New privacy zone'} />;
}

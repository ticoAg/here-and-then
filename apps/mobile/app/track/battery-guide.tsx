import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { BatteryGuideScreen } from '@/features/track/BatteryGuideScreen';

export default function BatteryGuideRoute() {
  const { t } = useTranslation('track');
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('guide.title') }} />
      <BatteryGuideScreen />
    </>
  );
}

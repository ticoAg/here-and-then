import { useTranslation } from 'react-i18next';

import { Placeholder } from '@/features/Placeholder';

export default function AddScreen() {
  const { t } = useTranslation('tabs');
  return <Placeholder title={t('addLabel')} />;
}

import { Crumb } from '@/components/chrome/Crumb';
import { crumbTranslator } from '@/components/chrome/crumb-text';
import { ACCOUNT_SETTINGS_PATH } from '@/lib/organizer-paths';

export default async function ConnectedAppsCrumb() {
  const t = await crumbTranslator();
  if (!t) return null;
  return (
    <>
      <Crumb href={ACCOUNT_SETTINGS_PATH}>{t('settings')}</Crumb>
      <Crumb>{t('connectedApps')}</Crumb>
    </>
  );
}

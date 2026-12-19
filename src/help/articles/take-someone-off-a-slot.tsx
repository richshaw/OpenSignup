import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { Bullets, HelpSection, Screenshot, Step, Steps, Ui } from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, UI } from './take-someone-off-a-slot.ui';

export { UI };

/**
 * The size of the confirmation's screenshot in each language, in CSS pixels:
 * half the file's, which `pnpm help:screenshots` takes at 2x.
 */
const CONFIRM_SIZE: Record<CatalogLocale, { width: number; height: number }> = {
  en: { width: 416, height: 184 },
  sv: { width: 416, height: 184 },
  de: { width: 416, height: 184 },
  fr: { width: 416, height: 204 },
};

/** "Take someone off a slot", in `locale`: its text is `site.help.articles.takeSomeoneOffASlot`. */
export function TakeSomeoneOffASlot({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.takeSomeoneOffASlot');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  return (
    <>
      <p>{t('intro')}</p>

      <HelpSection title={t('remove.heading')}>
        <p>{t('remove.lead')}</p>
        <Steps>
          <Step>
            <p>{t.rich('remove.chooseSignup', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
          <Step>
            <p>{t.rich('remove.chooseResponses', { ui, responses: names.responses })}</p>
          </Step>
          <Step>
            <p>{t.rich('remove.chooseRemove', { ui, remove: names.remove })}</p>
            <p>{t('remove.onlySignedUp')}</p>
          </Step>
          <Step>
            <p>{t.rich('remove.confirm', { ui, yesRemove: names.yesRemove, keep: names.keep })}</p>
            <Screenshot
              src={helpImagePath(locale, 'take-someone-off-a-slot', 'confirm')}
              alt={t('remove.confirmAlt', { keep: names.keep, yesRemove: names.yesRemove })}
              {...CONFIRM_SIZE[locale]}
            />
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('next.heading')}>
        <Bullets>
          <li>{t('next.spotOpens')}</li>
          <li>
            {t.rich('next.staysListed', {
              ui,
              responses: names.responses,
              removed: names.removed,
            })}
          </li>
          <li>{t('next.noEmail')}</li>
          <li>{t.rich('next.theirLink', { ui, removedPage: names.removedPage })}</li>
        </Bullets>
      </HelpSection>
    </>
  );
}

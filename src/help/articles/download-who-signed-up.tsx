import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { Bullets, HelpSection, Note, Screenshot, Step, Steps, Ui } from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, UI } from './download-who-signed-up.ui';

export { UI };

/**
 * The size of the Responses tab's screenshot in each language, in CSS pixels:
 * half the file's, which `pnpm help:screenshots` takes at 2x.
 */
const RESPONSES_SIZE: Record<CatalogLocale, { width: number; height: number }> = {
  en: { width: 1083, height: 238 },
  sv: { width: 1083, height: 238 },
  de: { width: 1083, height: 238 },
};

/** "Download a list of who signed up", in `locale`: its text is `site.help.articles.downloadWhoSignedUp`. */
export function DownloadWhoSignedUp({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.downloadWhoSignedUp');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  return (
    <>
      <p>{t('intro')}</p>
      <p>{t('slots')}</p>

      <HelpSection title={t('download.heading')}>
        <p>{t('download.private')}</p>
        <Steps>
          <Step>
            <p>{t.rich('download.chooseSignup', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
          <Step>
            <p>{t.rich('download.chooseResponses', { ui, responses: names.responses })}</p>
          </Step>
          <Step>
            <p>{t.rich('download.chooseDownload', { ui, downloadCsv: names.downloadCsv })}</p>
            <Screenshot
              src={helpImagePath(locale, 'download-who-signed-up', 'responses')}
              alt={t('download.alt', {
                responses: names.responses,
                downloadCsv: names.downloadCsv,
              })}
              {...RESPONSES_SIZE[locale]}
            />
          </Step>
          <Step>
            <p>{t('download.open')}</p>
          </Step>
        </Steps>
        <p>{t('download.again')}</p>
      </HelpSection>

      <HelpSection title={t('count.heading')}>
        <p>
          {t.rich('count.status', {
            ui,
            status: names.status,
            confirmed: names.confirmed,
            cancelled: names.cancelled,
            removed: names.removed,
          })}
        </p>
        <p>
          {t.rich('count.confirmedOnly', { ui, confirmed: names.confirmed, spots: names.spots })}
        </p>
        <Note>{t.rich('count.held', { ui, held: names.held })}</Note>
      </HelpSection>

      <HelpSection title={t('inside.heading')}>
        <Bullets>
          <li>{t('inside.rows')}</li>
          <li>{t.rich('inside.fields', { ui, what: names.what, date: names.date })}</li>
          <li>
            {t.rich('inside.person', {
              ui,
              name: names.name,
              email: names.email,
              status: names.status,
              spots: names.spots,
              notes: names.notes,
            })}
          </li>
          <li>{t.rich('inside.signedUp', { ui, signedUp: names.signedUp })}</li>
          <li>{t('inside.site')}</li>
          <li>{t('inside.emptySlots')}</li>
        </Bullets>
      </HelpSection>
    </>
  );
}

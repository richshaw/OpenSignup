import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { Bullets, HelpSection, Screenshot, Step, Steps, Ui } from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, PICTURED_SLOTS, UI } from './close-or-reopen-a-signup.ui';

export { UI };

const SLUG = 'close-or-reopen-a-signup';

/**
 * Each screenshot's size in each language, in CSS pixels: half the file's,
 * which `pnpm help:screenshots` takes at 2x.
 */
type Size = { width: number; height: number };
const SIZES: Record<
  CatalogLocale,
  Record<'closeQuestion' | 'whatPeopleSee' | 'reopenButton', Size>
> = {
  en: {
    closeQuestion: { width: 336, height: 195 },
    whatPeopleSee: { width: 390, height: 371 },
    reopenButton: { width: 260, height: 68 },
  },
  sv: {
    closeQuestion: { width: 336, height: 216 },
    whatPeopleSee: { width: 390, height: 355 },
    reopenButton: { width: 358, height: 68 },
  },
  de: {
    closeQuestion: { width: 336, height: 216 },
    whatPeopleSee: { width: 390, height: 355 },
    reopenButton: { width: 297, height: 68 },
  },
  fr: {
    closeQuestion: { width: 336, height: 216 },
    whatPeopleSee: { width: 390, height: 371 },
    reopenButton: { width: 251, height: 68 },
  },
};

/** "Close or reopen a signup", in `locale`: its text is `site.help.articles.closeOrReopenASignup`. */
export function CloseOrReopenASignup({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.closeOrReopenASignup');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  const size = SIZES[locale];
  const [first, second] = PICTURED_SLOTS[locale];
  return (
    <>
      <p>{t('intro')}</p>
      <p>{t('slots')}</p>

      <HelpSection title={t('close.heading')}>
        <p>{t('close.lead')}</p>
        <Steps>
          <Step>
            <p>{t.rich('close.chooseSignup', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
          <Step>
            <p>{t.rich('close.chooseDots', { ui, share: names.share })}</p>
          </Step>
          <Step>
            <p>{t.rich('close.chooseClose', { ui, closeSignup: names.closeSignup })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('close.confirm', {
                ui,
                closeSignup: names.closeSignup,
                notYet: names.notYet,
              })}
            </p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'close-question')}
              alt={t('close.questionAlt', {
                notYet: names.notYet,
                closeSignup: names.closeSignup,
              })}
              {...size.closeQuestion}
            />
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('whileClosed.heading')}>
        <Bullets>
          <li>
            {t.rich('whileClosed.marked', {
              ui,
              closed: names.closed,
              signupClosed: names.signupClosed,
            })}
          </li>
          <li>
            {t.rich('whileClosed.peopleSee', {
              ui,
              closedForPeople: names.closedForPeople,
              closedOnSlot: names.closedOnSlot,
            })}
          </li>
          <li>{t('whileClosed.keepSpot')}</li>
          <li>{t('whileClosed.reminders')}</li>
          <li>{t('whileClosed.nothingDeleted')}</li>
        </Bullets>
        <Screenshot
          src={helpImagePath(locale, SLUG, 'what-people-see')}
          alt={t('whileClosed.peopleSeeAlt', {
            closedForPeople: names.closedForPeople,
            closedOnSlot: names.closedOnSlot,
            first,
            second,
          })}
          {...size.whatPeopleSee}
        />
      </HelpSection>

      <HelpSection title={t('reopen.heading')}>
        <p>{t.rich('reopen.lead', { ui, reopenSignup: names.reopenSignup })}</p>
        <Steps>
          <Step>
            <p>{t.rich('reopen.chooseSignup', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('reopen.chooseReopen', {
                ui,
                reopenSignup: names.reopenSignup,
                preview: names.preview,
              })}
            </p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'reopen-button')}
              alt={t('reopen.buttonAlt', {
                preview: names.preview,
                reopenSignup: names.reopenSignup,
              })}
              {...size.reopenButton}
            />
          </Step>
        </Steps>
        <p>{t.rich('reopen.markedOpen', { ui, open: names.open })}</p>
        <p>{t.rich('reopen.closingTime', { ui, closed: names.closed })}</p>
      </HelpSection>
    </>
  );
}

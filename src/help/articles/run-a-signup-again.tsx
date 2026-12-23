import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { TIME_ZONE } from '@/i18n/time-zone';
import { OVER_HOURS_AFTER_LAST_SLOT } from '@/lib/run-again';
import { ArticleLink, Bullets, HelpSection, Screenshot, Step, Steps, Ui } from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, PICTURED, PICTURED_DATES, UI } from './run-a-signup-again.ui';

export { UI };

const SLUG = 'run-a-signup-again';

/**
 * Each screenshot's size in each language, in CSS pixels: half the file's,
 * which `pnpm help:screenshots` takes at 2x.
 */
type Size = { width: number; height: number };
const SIZES: Record<CatalogLocale, Record<'useItAgain', Size>> = {
  en: { useItAgain: { width: 358, height: 456 } },
  sv: { useItAgain: { width: 358, height: 476 } },
  de: { useItAgain: { width: 358, height: 516 } },
  fr: { useItAgain: { width: 358, height: 496 } },
};

/** A YYYY-MM-DD day in `locale`, in words, with its weekday when `weekday` is set. */
function longDate(locale: CatalogLocale, day: string, weekday = false): string {
  return new Intl.DateTimeFormat(locale, {
    ...(weekday ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(new Date(`${day}T00:00:00Z`));
}

/** "Run a signup again", in `locale`: its text is `site.help.articles.runASignupAgain`. */
export function RunASignupAgain({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.runASignupAgain');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  const size = SIZES[locale];
  const firstSignup = (chunks: React.ReactNode) => (
    <ArticleLink locale={locale} slug="create-and-publish-a-signup">
      {chunks}
    </ArticleLink>
  );
  const connectAnAssistant = (chunks: React.ReactNode) => (
    <ArticleLink locale={locale} slug="connect-an-ai-assistant">
      {chunks}
    </ArticleLink>
  );
  return (
    <>
      <p>{t('intro')}</p>
      <p>{t('terms')}</p>

      <HelpSection title={t('copy.heading')}>
        <p>{t('copy.lead')}</p>
        <Steps>
          <Step>
            <p>{t.rich('copy.chooseSignup', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('copy.chooseSettings', {
                ui,
                settings: names.settings,
                deleteThisSignup: names.deleteThisSignup,
                runItAgain: names.runItAgain,
              })}
            </p>
          </Step>
          <Step>
            <p>{t.rich('copy.title', { ui, title: names.title })}</p>
          </Step>
          <Step>
            <p>{t.rich('copy.firstDate', { ui, firstDate: names.firstDate })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'use-it-again')}
              alt={t('copy.formAlt', {
                runItAgain: names.runItAgain,
                settings: names.settings,
                newTitle: PICTURED[locale].nextTitle,
                newDate: longDate(locale, PICTURED_DATES.moved),
                oldDate: longDate(locale, PICTURED_DATES.first, true),
                makeACopy: names.makeACopy,
              })}
              {...size.useItAgain}
            />
          </Step>
          <Step>
            <p>{t.rich('copy.makeACopy', { ui, makeACopy: names.makeACopy })}</p>
          </Step>
        </Steps>
        <p>
          {t.rich('copy.afterwards', {
            ui,
            link: firstSignup,
            build: names.build,
            draft: names.draft,
          })}
        </p>
        <p>{t.rich('copy.assistant', { link: connectAnAssistant })}</p>
      </HelpSection>

      <HelpSection title={t('over.heading')}>
        <p>
          {t.rich('over.lead', {
            ui,
            runItAgainLink: names.runItAgainLink,
            runItAgain: names.runItAgain,
            settings: names.settings,
          })}
        </p>
        <p>{t.rich('over.signupPage', { ui, preview: names.preview })}</p>
        <p>{t('over.afterLastSlot', { hours: OVER_HOURS_AFTER_LAST_SLOT })}</p>
        <p>{t('over.assistant')}</p>
      </HelpSection>

      <HelpSection title={t('dates.heading')}>
        <Bullets>
          <li>{t('dates.earliest')}</li>
          <li>{t('dates.weekday')}</li>
          <li>{t('dates.passed')}</li>
          <li>{t.rich('dates.passedRefused', { ui, makeACopy: names.makeACopy })}</li>
          <li>{t('dates.onlyDateFields')}</li>
          <li>{t.rich('dates.onlyWithDates', { ui, firstDate: names.firstDate })}</li>
          <li>{t('dates.reminders')}</li>
        </Bullets>
      </HelpSection>

      <HelpSection title={t('copyHas.heading')}>
        <Bullets>
          <li>{t('copyHas.slots')}</li>
          <li>{t('copyHas.settings')}</li>
          <li>{t('copyHas.nobody')}</li>
          <li>{t('copyHas.noClosingTime')}</li>
        </Bullets>
        <p>{t('copyHas.original')}</p>
      </HelpSection>
    </>
  );
}

import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { ArticleLink, Bullets, HelpSection, Screenshot, Step, Steps, Ui } from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, UI } from './group-your-slots.ui';

export { UI };

const SLUG = 'group-your-slots';

/**
 * Each screenshot's size in each language, in CSS pixels: half the file's,
 * which `pnpm help:screenshots` takes at 2x.
 */
type Size = { width: number; height: number };
const SIZES: Record<CatalogLocale, Record<'menu' | 'headings', Size>> = {
  en: { menu: { width: 420, height: 238 }, headings: { width: 559, height: 382 } },
  sv: { menu: { width: 420, height: 238 }, headings: { width: 559, height: 382 } },
  de: { menu: { width: 420, height: 238 }, headings: { width: 559, height: 382 } },
};

/** "Group your slots under headings", in `locale`: its text is `site.help.articles.groupYourSlots`. */
export function GroupYourSlots({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.groupYourSlots');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  const link = (chunks: React.ReactNode) => (
    <ArticleLink locale={locale} slug="create-and-publish-a-signup">
      {chunks}
    </ArticleLink>
  );
  const size = SIZES[locale];
  return (
    <>
      <p>{t('intro')}</p>
      <p>{t('terms')}</p>

      <HelpSection title={t('choose.heading')}>
        <p>{t('choose.lead')}</p>
        <Steps>
          <Step>
            <p>
              {t.rich('choose.signup', { ui, yourSignups: names.yourSignups, build: names.build })}
            </p>
          </Step>
          <Step>
            <p>{t.rich('choose.fields', { ui, fields: names.fields })}</p>
          </Step>
          <Step>
            <p>{t.rich('choose.menu', { ui, groupBy: names.groupBy, noGroup: names.noGroup })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'menu')}
              alt={t('choose.menuAlt', {
                fields: names.fields,
                groupBy: names.groupBy,
                noGroup: names.noGroup,
                what: names.what,
                date: names.date,
              })}
              {...size.menu}
            />
          </Step>
          <Step>
            <p>{t.rich('choose.field', { ui, date: names.date })}</p>
          </Step>
          <Step>
            <p>{t('choose.close')}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'headings')}
              alt={t('choose.groupedAlt', {
                build: names.build,
                addSlot: names.addSlot,
                addDate: names.addDate,
              })}
              {...size.headings}
            />
          </Step>
        </Steps>
        <p>{t.rich('choose.stop', { ui, noGroup: names.noGroup })}</p>
      </HelpSection>

      <HelpSection title={t('change.heading')}>
        <p>{t('change.emails')}</p>
        <Bullets>
          <li>{t.rich('change.addSlot', { ui, addSlot: names.addSlot })}</li>
          <li>
            {t.rich('change.addDate', { ui, addDate: names.addDate, setDate: names.setDate })}
          </li>
          <li>{t('change.rename')}</li>
          <li>{t('change.drag')}</li>
          <li>{t('change.empty')}</li>
        </Bullets>
      </HelpSection>

      <HelpSection title={t('order.heading')}>
        <p>{t('order.differs')}</p>
        <p>{t.rich('order.preview', { ui, preview: names.preview })}</p>
        <p>{t('order.change')}</p>
        <Steps>
          <Step>
            <p>{t.rich('order.ungroup', { ui, noGroup: names.noGroup })}</p>
          </Step>
          <Step>
            <p>{t.rich('order.move', { link })}</p>
          </Step>
          <Step>
            <p>{t('order.regroup')}</p>
          </Step>
        </Steps>
      </HelpSection>
    </>
  );
}

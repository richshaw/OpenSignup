import { type CatalogLocale, languageName, SHIPPED } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { REMINDER_CUTOFF_HOURS, SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { INSTANCE_NAME } from '@/lib/site-config';
import {
  ArticleLink,
  Bullets,
  HelpSection,
  Note,
  Screenshot,
  Step,
  Steps,
  Ui,
} from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, PICTURED, UI } from './create-and-publish-a-signup.ui';

export { UI };

const SLUG = 'create-and-publish-a-signup';

/**
 * Each screenshot's size in each language, in CSS pixels: half the file's,
 * which `pnpm help:screenshots` takes at 2x.
 */
type Size = { width: number; height: number };
type Shot = 'newSignup' | 'slot' | 'sharePanel' | 'published' | 'emailSetting' | 'signupLanguage';
const SIZES: Record<CatalogLocale, Record<Shot, Size>> = {
  en: {
    newSignup: { width: 576, height: 356 },
    slot: { width: 520, height: 180 },
    sharePanel: { width: 420, height: 745 },
    published: { width: 480, height: 110 },
    emailSetting: { width: 672, height: 411 },
    signupLanguage: { width: 672, height: 371 },
  },
  sv: {
    newSignup: { width: 576, height: 356 },
    slot: { width: 520, height: 180 },
    sharePanel: { width: 420, height: 755 },
    published: { width: 480, height: 110 },
    emailSetting: { width: 672, height: 431 },
    signupLanguage: { width: 672, height: 411 },
  },
  de: {
    newSignup: { width: 576, height: 356 },
    slot: { width: 520, height: 180 },
    sharePanel: { width: 420, height: 755 },
    published: { width: 480, height: 110 },
    emailSetting: { width: 672, height: 431 },
    signupLanguage: { width: 672, height: 411 },
  },
};

/**
 * The language the article names as an example of the choice, besides its
 * own: the first one signups can be in that isn't the reader's. None while
 * only English has shipped and the reader reads English.
 */
function otherLanguageFor(locale: CatalogLocale): CatalogLocale | undefined {
  return SHIPPED.participant.find((other) => other !== locale);
}

/** "Create and publish your first signup", in `locale`: its text is `site.help.articles.createAndPublishASignup`. */
export function CreateAndPublishASignup({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.createAndPublishASignup');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  const signIn = (chunks: React.ReactNode) => (
    <a href="/login" className="text-brand underline">
      {chunks}
    </a>
  );
  const groupLink = (chunks: React.ReactNode) => (
    <ArticleLink locale={locale} slug="group-your-slots">
      {chunks}
    </ArticleLink>
  );
  const size = SIZES[locale];
  const pictured = PICTURED[locale];
  const instance = INSTANCE_NAME;
  const other = otherLanguageFor(locale);
  return (
    <>
      <p>{t('intro')}</p>
      <p>{t('noAccount')}</p>

      <HelpSection title={t('create.heading')}>
        <Steps>
          <Step>
            <p>{t.rich('create.signIn', { signIn, instance })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('create.newSignup', {
                ui,
                yourSignups: names.yourSignups,
                newSignup: names.newSignup,
              })}
            </p>
            <Note>
              <p>
                {t.rich('create.compose', {
                  ui,
                  composeHeading: names.composeHeading,
                  draftCompose: names.draftCompose,
                })}
              </p>
              <p>
                {t.rich('create.questions', {
                  ui,
                  questionsHeading: names.questionsHeading,
                  draftCompose: names.draftCompose,
                })}
              </p>
              <p>{t.rich('create.skip', { ui, skipCompose: names.skipCompose })}</p>
            </Note>
            <Note>
              <p>{t.rich('create.example', { ui, makeMyCopy: names.makeMyCopy })}</p>
              <p>
                {t.rich('create.exampleDates', { ui, startFromScratch: names.startFromScratch })}
              </p>
            </Note>
          </Step>
          <Step>
            <p>
              {t.rich('create.title', {
                ui,
                title: names.title,
                description: names.description,
                example: pictured.title,
              })}
            </p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'new-signup')}
              alt={t('create.titleAlt', { newSignup: names.newSignup, example: pictured.title })}
              {...size.newSignup}
            />
          </Step>
          <Step>
            <p>
              {t.rich('create.createSignup', {
                ui,
                createSignup: names.createSignup,
                draftOnly: names.draftOnly,
                draftHowPeopleSignUp: names.draftHowPeopleSignUp,
              })}
            </p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('slots.heading')}>
        <p>{t('slots.lead')}</p>
        <Steps>
          <Step>
            <p>{t.rich('slots.open', { ui, emptySlot: names.emptySlot })}</p>
          </Step>
          <Step>
            <p>{t.rich('slots.what', { ui, what: names.what, example: pictured.what })}</p>
          </Step>
          <Step>
            <p>{t.rich('slots.date', { ui, date: names.date })}</p>
          </Step>
          <Step>
            <p>{t.rich('slots.spots', { ui, spots: names.spots })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'slot')}
              alt={t('slots.slotAlt', {
                what: names.what,
                example: pictured.what,
                spots: names.spots,
              })}
              {...size.slot}
            />
          </Step>
          <Step>
            <p>{t.rich('slots.done', { ui, done: names.done })}</p>
          </Step>
          <Step>
            <p>{t.rich('slots.addSlot', { ui, addSlot: names.addSlot })}</p>
          </Step>
          <Step>
            <p>{t.rich('slots.duplicate', { ui, duplicate: names.duplicate })}</p>
          </Step>
        </Steps>
        <p>
          {t.rich('slots.order', {
            ui,
            link: groupLink,
            moveUp: names.moveUp,
            moveDown: names.moveDown,
          })}
        </p>
        <p>
          {t.rich('slots.delete', {
            ui,
            delete: names.delete,
            responses: names.responses,
            untitledSlot: names.untitledSlot,
          })}
        </p>
      </HelpSection>

      <HelpSection title={t('fields.heading')}>
        <p>{t('fields.lead')}</p>
        <Steps>
          <Step>
            <p>
              {t.rich('fields.open', {
                ui,
                build: names.build,
                fields: names.fields,
                addField: names.addField,
              })}
            </p>
          </Step>
          <Step>
            <p>{t.rich('fields.name', { ui, time: names.time })}</p>
          </Step>
          <Step>
            <p>{t.rich('fields.add', { ui, addField: names.addField })}</p>
          </Step>
          <Step>
            <p>{t('fields.fill')}</p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('publish.heading')}>
        <Steps>
          <Step>
            <p>{t.rich('publish.preview', { ui, preview: names.preview })}</p>
          </Step>
          <Step>
            <p>{t.rich('publish.publish', { ui, publish: names.publish })}</p>
            <Note>
              <p>
                {t.rich('publish.nothingYet', {
                  ui,
                  nothingYet: names.nothingYet,
                  fillItIn: names.fillItIn,
                  publish: names.publish,
                })}
              </p>
            </Note>
            <p>{t.rich('publish.sendTheLink', { ui, sendTheLink: names.sendTheLink })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'share-panel')}
              alt={t('publish.panelAlt', {
                copyLink: names.copyLink,
                copyMessage: names.copyMessage,
                emailIt: names.emailIt,
                printSheet: names.printSheet,
                copyCode: names.copyCode,
              })}
              {...size.sharePanel}
            />
          </Step>
          <Step>
            <p>{t('publish.chooseWay')}</p>
            <Bullets>
              <li>{t.rich('publish.copyLink', { ui, copyLink: names.copyLink })}</li>
              <li>
                {t.rich('publish.message', {
                  ui,
                  copyMessage: names.copyMessage,
                  emailIt: names.emailIt,
                })}
              </li>
              <li>{t.rich('publish.shareMenu', { ui, shareOnPhone: names.shareOnPhone })}</li>
              <li>
                {t.rich('publish.qr', {
                  ui,
                  downloadQr: names.downloadQr,
                  qrOnPhone: names.qrOnPhone,
                  saveImage: names.saveImage,
                  hideQrCode: names.hideQrCode,
                })}
              </li>
              <li>
                {t.rich('publish.print', { ui, printSheet: names.printSheet, print: names.print })}
              </li>
              <li>
                {t.rich('publish.website', {
                  ui,
                  instance,
                  putOnWebsite: names.putOnWebsite,
                  copyCode: names.copyCode,
                })}
              </li>
            </Bullets>
          </Step>
          <Step>
            <p>
              {t.rich('publish.again', { ui, share: names.share, publicLink: names.publicLink })}
            </p>
            <p>{t.rich('publish.open', { ui, open: names.open })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'published')}
              alt={t('publish.publishedAlt', { open: names.open })}
              {...size.published}
            />
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('next.heading')}>
        <Bullets>
          <li>{t.rich('next.signUp', { ui, signUp: names.signUp })}</li>
          <li>
            {t('next.left', {
              left: getServerTranslator(locale, 'participant.slot')('left', { left: 1 }),
            })}
          </li>
          <li>{t('next.confirmation')}</li>
          <li>{t('next.search')}</li>
        </Bullets>
      </HelpSection>

      <HelpSection title={t('reminders.heading')}>
        <p>
          {t('reminders.lead', {
            leadHours: REMINDER_LEAD_HOURS,
            cutoffHours: REMINDER_CUTOFF_HOURS,
          })}
        </p>
        <p>{t('reminders.moved', { minutes: SLOT_CHANGE_SETTLE_MINUTES })}</p>
        <p>{t('reminders.onByDefault')}</p>
        <Steps>
          <Step>
            <p>{t.rich('reminders.fields', { ui, build: names.build, fields: names.fields })}</p>
          </Step>
          <Step>
            <p>{t.rich('reminders.date', { ui, date: names.date })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('reminders.clear', {
                ui,
                reminderToggle: names.reminderToggle,
                save: names.save,
              })}
            </p>
          </Step>
        </Steps>
        <p>
          {t.rich('reminders.check', { ui, reminders: names.reminders, settings: names.settings })}
        </p>
      </HelpSection>

      <HelpSection title={t('noEmail.heading')}>
        <p>{t('noEmail.lead')}</p>
        <p>{t('noEmail.toMakeOptional')}</p>
        <Steps>
          <Step>
            <p>{t.rich('noEmail.settingsTab', { ui, settings: names.settings })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('noEmail.optional', {
                ui,
                signupForm: names.signupForm,
                askForEmail: names.askForEmail,
                emailOptional: names.emailOptional,
                emailBoxOptional: names.emailBoxOptional,
              })}
            </p>
          </Step>
          <Step>
            <p>{t.rich('noEmail.save', { ui, save: names.save, saved: names.saved })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'email-setting')}
              alt={t('noEmail.settingAlt', {
                settings: names.settings,
                emailOptional: names.emailOptional,
                askForEmail: names.askForEmail,
                saved: names.saved,
                save: names.save,
              })}
              {...size.emailSetting}
            />
          </Step>
        </Steps>
        <p>{t.rich('noEmail.lostLink', { ui, responses: names.responses })}</p>
        <p>{t.rich('noEmail.switchBack', { ui, emailRequired: names.emailRequired })}</p>
      </HelpSection>

      <HelpSection title={t('language.heading')}>
        <p>{t('language.lead', { instance })}</p>
        <p>{t.rich('language.own', { ui, account: names.account, language: names.language })}</p>
        <p>{t('language.toChange')}</p>
        <Steps>
          <Step>
            <p>{t.rich('language.settingsTab', { ui, settings: names.settings })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('language.choose', { ui, signupLanguage: names.signupLanguage })}
              {other ? (
                <>
                  {' '}
                  {t('language.ownWords', {
                    other: languageName(other),
                    otherInThisLanguage: languageNameIn(other, locale),
                  })}
                </>
              ) : null}
            </p>
          </Step>
          <Step>
            <p>{t.rich('language.save', { ui, save: names.save, saved: names.saved })}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'signup-language')}
              alt={t('language.languageAlt', {
                settings: names.settings,
                other: languageName(other ?? locale),
                signupLanguage: names.signupLanguage,
                saved: names.saved,
                save: names.save,
              })}
              {...size.signupLanguage}
            />
          </Step>
        </Steps>
        <p>{t('language.already')}</p>
      </HelpSection>
    </>
  );
}

/**
 * `language`'s name in `locale`, as it reads inside a sentence: "Swedish" in
 * English, "engelska" in Swedish, "Englisch" in German, as each writes it.
 */
function languageNameIn(language: CatalogLocale, locale: CatalogLocale): string {
  return new Intl.DisplayNames([locale], { type: 'language' }).of(language) ?? language;
}

import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { APP_ORIGIN, INSTANCE_NAME } from '@/lib/site-config';
import { MCP_RESOURCE_PATH, OAUTH_TTL } from '@/oauth/config';
import {
  ArticleLink,
  Bullets,
  CopyText,
  HelpSection,
  OtherApp,
  Screenshot,
  Step,
  Steps,
  Ui,
} from '../components';
import { helpImagePath } from '../screenshots';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, OTHER_APPS, UI } from './connect-an-ai-assistant.ui';

export { UI };

const SLUG = 'connect-an-ai-assistant';

// Every site has its own address, so this is built, never typed.
const MCP_ADDRESS = `${APP_ORIGIN}${MCP_RESOURCE_PATH}`;

/** What Claude Code runs to add it, which is the same in every language. */
const CLAUDE_CODE_COMMAND = `claude mcp add --transport http ${OTHER_APPS.server} ${MCP_ADDRESS}`;

/** `seconds` as a whole number of `unit`s, or a build error: the messages name the unit. */
function whole(seconds: number, unit: number, name: string): number {
  const count = seconds / unit;
  if (!Number.isInteger(count)) {
    throw new Error(`help: ${name} is no longer a whole number, so the article can't say it`);
  }
  return count;
}

/**
 * How long a connection and its parts last, from the code that decides it,
 * in the units the article's messages write them in.
 */
const LIFETIMES = {
  // The longest an approval lasts, counted from the first Allow.
  grantDays: whole(OAUTH_TTL.GRANT_MAX, 86_400, 'OAUTH_TTL.GRANT_MAX in days'),
  // A connection nobody uses for this long has to be approved again.
  idleDays: whole(OAUTH_TTL.REFRESH_TOKEN, 86_400, 'OAUTH_TTL.REFRESH_TOKEN in days'),
  // How long an access token outlives a disconnect.
  tokenMinutes: whole(OAUTH_TTL.ACCESS_TOKEN, 60, 'OAUTH_TTL.ACCESS_TOKEN in minutes'),
  // How long a connection request waits for Allow.
  requestMinutes: whole(OAUTH_TTL.INTERACTION, 60, 'OAUTH_TTL.INTERACTION in minutes'),
};

/**
 * The screenshot's size in each language, in CSS pixels: half the file's,
 * which `pnpm help:screenshots` takes at 2x.
 */
const SIZES: Record<CatalogLocale, { approve: { width: number; height: number } }> = {
  en: { approve: { width: 704, height: 277 } },
  sv: { approve: { width: 704, height: 277 } },
  de: { approve: { width: 704, height: 297 } },
};

const quote = 'border-l-4 border-surface-sunk pl-4 italic';

/** "Connect an AI assistant", in `locale`: its text is `site.help.articles.connectAnAiAssistant`. */
export function ConnectAnAiAssistant({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.connectAnAiAssistant');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  const app = (chunks: React.ReactNode) => <OtherApp>{chunks}</OtherApp>;
  const instance = INSTANCE_NAME;
  const runItAgain = (chunks: React.ReactNode) => (
    <ArticleLink locale={locale} slug="run-a-signup-again">
      {chunks}
    </ArticleLink>
  );
  return (
    <>
      <p>{t('intro', { instance })}</p>
      <p>{t('control')}</p>

      <HelpSection title={t('can.heading')}>
        <p>{t('can.lead')}</p>
        <Bullets>
          <li>{t('can.see')}</li>
          <li>{t('can.make')}</li>
          <li>{t.rich('can.copy', { link: runItAgain })}</li>
          <li>{t('can.change')}</li>
          <li>{t('can.email')}</li>
          <li>{t('can.status')}</li>
          <li>{t('can.slots', { instance })}</li>
        </Bullets>
        <p>{t('can.noPeople')}</p>
        <p>{t('can.actsAsYou')}</p>
      </HelpSection>

      <HelpSection title={t('add.heading', { instance })}>
        <p>{t('add.address')}</p>
        <CopyText>{MCP_ADDRESS}</CopyText>
        <p>{t('add.names')}</p>
        <p>{t('add.inYourAssistant', { instance })}</p>
        <Bullets loose>
          <li className="space-y-3">
            <p>{t.rich('add.claude.team', { app, instance, ...OTHER_APPS })}</p>
            <p>{t('add.claude.otherPlans')}</p>
            <Steps>
              <Step>{t.rich('add.claude.open', { app, ...OTHER_APPS })}</Step>
              <Step>{t.rich('add.claude.addCustom', { app, ...OTHER_APPS })}</Step>
              <Step>{t.rich('add.claude.name', { app, instance, ...OTHER_APPS })}</Step>
              <Step>{t.rich('add.claude.signIn', { app, ...OTHER_APPS })}</Step>
            </Steps>
          </li>
          <li className="space-y-3">
            <p>{t('add.chatgpt.lead', { instance })}</p>
            <Steps>
              <Step>{t.rich('add.chatgpt.plugins', { app, ...OTHER_APPS })}</Step>
              <Step>{t.rich('add.chatgpt.plus', { app, ...OTHER_APPS })}</Step>
              <Step>{t('add.chatgpt.name', { instance })}</Step>
              <Step>{t.rich('add.chatgpt.oauth', { app, instance, ...OTHER_APPS })}</Step>
              <Step>{t('add.chatgpt.warning')}</Step>
              <Step>{t.rich('add.chatgpt.create', { app, ...OTHER_APPS })}</Step>
              <Step>{t.rich('add.chatgpt.install', { app, ...OTHER_APPS })}</Step>
            </Steps>
          </li>
          <li className="space-y-3">
            <p>{t('add.claudeCode.lead')}</p>
            <CopyText>{CLAUDE_CODE_COMMAND}</CopyText>
            <p>
              {t.rich('add.claudeCode.signIn', {
                app,
                command: OTHER_APPS.mcpCommand,
                server: OTHER_APPS.server,
              })}
            </p>
          </li>
          <li>{t('add.other')}</li>
        </Bullets>
      </HelpSection>

      <HelpSection title={t('approve.heading')}>
        <Steps>
          <Step>
            <p>{t('approve.opens', { instance })}</p>
            <p>{t.rich('approve.otherDevice', { ui, signInWithCode: names.signInWithCode })}</p>
            <p>{t.rich('approve.expired', { ui, expired: names.expired })}</p>
          </Step>
          <Step>
            <p>{t('approve.callsItAnApp')}</p>
            <p>{t('approve.website', { instance })}</p>
            <p>{t('approve.setUpBySite')}</p>
          </Step>
          <Step>
            <p>{t.rich('approve.permissions', { ui, willBeAbleTo: names.willBeAbleTo })}</p>
            <Bullets>
              <li>{t.rich('approve.seeSignups', { ui, seeSignups: names.seeSignups })}</li>
              <li>{t.rich('approve.editSignups', { ui, editSignups: names.editSignups })}</li>
              <li>{t.rich('approve.seePeople', { ui, seePeople: names.seePeople })}</li>
            </Bullets>
            <p>{t('approve.allOrNothing')}</p>
            <Screenshot
              src={helpImagePath(locale, SLUG, 'approve')}
              alt={t('approve.pageAlt', { allow: names.allow, dontAllow: names.dontAllow })}
              {...SIZES[locale].approve}
            />
          </Step>
          <Step>
            <p>{t.rich('approve.allow', { ui, allow: names.allow, dontAllow: names.dontAllow })}</p>
          </Step>
          <Step>
            <p>{t('approve.finish')}</p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('try.heading')}>
        <p>{t('try.chatgpt', { instance })}</p>
        <p>{t('try.ask')}</p>
        <blockquote className={quote}>{t('try.snacks')}</blockquote>
        <blockquote className={quote}>{t('try.conferences')}</blockquote>
        <p>{t.rich('try.draft', { ui, yourSignups: names.yourSignups })}</p>
        <p>{t('try.publish')}</p>
        <p>{t('try.later')}</p>
        <blockquote className={quote}>{t('try.foodDrive')}</blockquote>
        <p>{t('try.again')}</p>
        <blockquote className={quote}>{t('try.copy')}</blockquote>
        <p>{t.rich('try.copyDraft', { ui, yourSignups: names.yourSignups })}</p>
      </HelpSection>

      <HelpSection title={t('lasts.heading')}>
        <Bullets>
          <li>{t.rich('lasts.max', { ui, allow: names.allow, days: LIFETIMES.grantDays })}</li>
          <li>{t('lasts.idle', { days: LIFETIMES.idleDays })}</li>
          <li>{t('lasts.again', { days: LIFETIMES.grantDays })}</li>
        </Bullets>
      </HelpSection>

      <HelpSection title={t('disconnect.heading')}>
        <p>{t('disconnect.lead')}</p>
        <Steps>
          <Step>
            <p>{t.rich('disconnect.account', { ui, account: names.account })}</p>
          </Step>
          <Step>
            <p>{t.rich('disconnect.connectedApps', { ui, connectedApps: names.connectedApps })}</p>
          </Step>
          <Step>
            <p>
              {t.rich('disconnect.button', {
                ui,
                disconnect: names.disconnect,
                minutes: LIFETIMES.tokenMinutes,
              })}
            </p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title={t('trouble.heading')}>
        <Bullets loose>
          <li className="space-y-2">
            <p>
              {t.rich('trouble.expired', {
                ui,
                expired: names.expired,
                minutes: LIFETIMES.requestMinutes,
              })}
            </p>
            <p>{t.rich('trouble.expiredFix', { ui, signInWithCode: names.signInWithCode })}</p>
          </li>
          <li>{t.rich('trouble.wrongAccount', { ui, switchAccount: names.switchAccount })}</li>
          <li className="space-y-2">
            <p>
              {t.rich('trouble.askedAgain', {
                ui,
                allow: names.allow,
                grantDays: LIFETIMES.grantDays,
                idleDays: LIFETIMES.idleDays,
              })}
            </p>
            <p>{t('trouble.askedForMore')}</p>
          </li>
          <li>{t('trouble.team', { instance })}</li>
          <li>{t.rich('trouble.notReady', { ui, notReady: names.notReady })}</li>
        </Bullets>
      </HelpSection>
    </>
  );
}

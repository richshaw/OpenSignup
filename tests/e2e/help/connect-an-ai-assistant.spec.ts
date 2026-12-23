/**
 * Walkthrough for the help article "Connect an AI assistant"
 * (src/help/articles/connect-an-ai-assistant.tsx). It follows the article's
 * steps by the same on-screen names, so a renamed or moved control fails here
 * and points at the article. The article is translated, so it runs once in
 * each language with a catalog, as organizers whose accounts store that
 * language, finding each control by its name in that language (`uiNamesIn`).
 * With HELP_SCREENSHOTS=1 (`pnpm help:screenshots`) it also refreshes the
 * article's picture, each language's in its own folder.
 *
 * The part inside the assistant can't be driven from here, so the test plays
 * the assistant: it asks for access the way an MCP client does, as the
 * `e2e-client` static client (OAUTH_STATIC_CLIENTS; ci.yml sets it). Without
 * that client the file skips, as the OAuth consent smoke does.
 *
 * "If it doesn't work" can't all be driven from here. The sign-in email
 * isn't read: a code is minted for the address after the send, which is the
 * address's live code and redeems a real sign-in link, as the email's does;
 * and the email's link opening in another browser is played by that browser
 * opening the approval page. How long a request, a connection and an unused
 * connection last is the code's (src/lib/lifetimes.ts, with its own test),
 * not waited out. What Claude lets a Team or Enterprise member add is
 * Claude's rule, not ours.
 *
 * The sign-in page is in the site's default language, not the organizer's
 * (`signInLocale`), and this server's is English, so in every run it's
 * found by its English names. The article names it in its own language,
 * which is what a site whose default that language is shows.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { FROM_CATALOG, UI } from '@/help/articles/connect-an-ai-assistant.ui';
import { uiNamesIn } from '@/help/ui-names';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { accessTokenLifetime } from '@/lib/lifetimes';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { BASE_URL } from '../helpers/fixtures';
import { helpShot } from '../helpers/help-shots';
import { createOrganizerIn, messagesIn } from '../helpers/organizer-language';
import { mintLoginCodeForTest } from '../helpers/seed';

const SLUG = 'connect-an-ai-assistant';

const plain = (chunks: string) => chunks;

/** The article's address in `locale`. */
function articlePath(locale: CatalogLocale): string {
  return locale === 'en' ? `/help/${SLUG}` : `/${locale}/help/${SLUG}`;
}

/**
 * Signs in as a new organizer whose account stores `locale`. Connecting and
 * disconnecting change the whole account, so each test has organizers of its
 * own rather than sharing the seeded one.
 */
async function signInIn(context: BrowserContext, locale: CatalogLocale, tag: string) {
  const organizer = await createOrganizerIn(locale, tag);
  await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
  return organizer;
}

const CLIENT_ID = 'e2e-client';
const REDIRECT_URI = `${BASE_URL}/e2e/oauth-callback`;
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function authorizeUrl(
  challenge: string,
  resource: string,
  scope = 'signups:read signups:write offline_access',
) {
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource,
    state: 'help',
  });
  return `${BASE_URL}/api/oauth/authorize?${q}`;
}

/** One JSON-RPC call to the MCP server; the answer comes back as one SSE event. */
async function mcp(
  request: APIRequestContext,
  address: string,
  accessToken: string | null,
  method: string,
  params: Record<string, unknown> = {},
) {
  const res = await request.post(address, {
    headers: accessToken ? { ...MCP_HEADERS, authorization: `Bearer ${accessToken}` } : MCP_HEADERS,
    data: { jsonrpc: '2.0', id: 1, method, params },
  });
  const line = (await res.text()).split('\n').find((l) => l.startsWith('data:'));
  return { res, body: line ? JSON.parse(line.slice(5)) : null };
}

/** Whether this server knows the `e2e-client` the assistant is played as. */
async function hasTestClient(request: APIRequestContext, resource: string) {
  const probe = await request.get(authorizeUrl(pkce().challenge, resource), {
    maxRedirects: 0,
    headers: { accept: 'text/html' },
  });
  return !(probe.status() === 400 && (await probe.text()).includes('invalid_client'));
}
const NO_TEST_CLIENT =
  'OAUTH_STATIC_CLIENTS has no "e2e-client": set it as in .env.example to run this walkthrough';

/** After Allow: the code the browser came back with, traded for the assistant's access. */
async function tokensAfterAllow(
  page: Page,
  request: APIRequestContext,
  verifier: string,
  resource: string,
) {
  await page.waitForURL(/\/e2e\/oauth-callback\?/);
  const code = new URL(page.url()).searchParams.get('code');
  expect(code).toBeTruthy();
  const tokenRes = await request.post(`${BASE_URL}/api/oauth/token`, {
    form: {
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      code: code ?? '',
      code_verifier: verifier,
      resource,
    },
  });
  expect(tokenRes.status()).toBe(200);
  return (await tokenRes.json()) as { access_token: string; refresh_token: string };
}

/**
 * An address of each run's own, from the range kept for documentation (RFC
 * 5737). Asking for access spends the OAuth endpoints' per-IP limits, and
 * one run per language would spend the share the other OAuth specs need.
 */
const CLIENT_IP: Record<CatalogLocale, string> = {
  en: '203.0.113.90',
  sv: '203.0.113.91',
  de: '203.0.113.92',
  fr: '203.0.113.93',
};

for (const locale of CATALOG_LOCALES) {
  test.describe(`help: connect an AI assistant, in ${englishName(locale)}`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({
      deviceScaleFactor: 2,
      extraHTTPHeaders: { 'x-forwarded-for': CLIENT_IP[locale] },
    });

    const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);
    const consent = messagesIn(locale, 'auth.consent');
    const apps = messagesIn(locale, 'organizer.connectedApps');
    const status = messagesIn(locale, 'organizer.status');
    const lifetime = accessTokenLifetime(locale);

    test('the steps work as written', async ({ page, context, request, isMobile }) => {
      test.skip(isMobile, 'the phone path is its own test below');
      const me = await signInIn(context, locale, 'help-connect');

      // Add OpenSignup to your assistant: the address the article prints is
      // this site's MCP server. Without access, it answers the way an
      // assistant expects, pointing it at where to ask for access.
      await page.goto(articlePath(locale));
      const address = ((await page.locator('[data-help-copy]').first().textContent()) ?? '').trim();
      expect(address).toBe(`${BASE_URL}/api/mcp`);
      const locked = await mcp(request, address, null, 'tools/list');
      expect(locked.res.status()).toBe(401);
      expect(locked.res.headers()['www-authenticate']).toContain('resource_metadata=');

      test.skip(!(await hasTestClient(request, address)), NO_TEST_CLIENT);
      const { verifier, challenge } = pkce();

      // Approve the connection. A request that has run out (or never
      // existed) says so, and the article says to start again.
      await page.goto('/oauth/consent/a-request-that-ran-out');
      await expect(page.getByRole('heading', { name: ui.expired })).toBeVisible();

      await page.goto(authorizeUrl(challenge, address));
      await expect(page).toHaveURL(/\/oauth\/consent\//);
      // The page calls the assistant an app. One set up by the site has no
      // website to check; the page says so.
      await expect(
        page.getByText(consent.markup('setUpBySite', { name: 'E2E test client', strong: plain })),
      ).toBeVisible();
      const permissions = page.getByRole('region', { name: ui.willBeAbleTo });
      await expect(permissions.getByText(ui.seeSignups, { exact: true })).toBeVisible();
      await expect(permissions.getByText(ui.editSignups, { exact: true })).toBeVisible();
      // "Assistants aren't offered this, so most don't ask for it."
      await expect(permissions.getByText(ui.seePeople)).toHaveCount(0);
      const allow = page.getByRole('button', { name: ui.allow, exact: true });
      const dontAllow = page.getByRole('button', { name: ui.dontAllow, exact: true });
      await expect(dontAllow).toBeVisible();
      // From the list down to the two buttons: the part the step is about,
      // and the same whichever app is asking. The page names the account in
      // between, shown as a short stand-in so it fits one line in the picture.
      await page
        .getByText(me.email, { exact: true })
        .evaluate((account) => (account.textContent = 'you@example.test'));
      await helpShot(page, SLUG, [permissions, dontAllow], 'approve', 16, locale);
      await allow.click();
      const tokens = await tokensAfterAllow(page, request, verifier, address);

      // Try it: what the assistant makes is a draft, on Your signups.
      const title = 'Snack duty — Autumn season';
      const created = await mcp(request, address, tokens.access_token, 'tools/call', {
        name: 'create_signup',
        arguments: {
          title,
          fields: [
            { ref: 'what', label: 'What', fieldType: 'text' },
            { ref: 'date', label: 'Date', fieldType: 'date' },
          ],
          slots: [{ values: { what: 'Snacks', date: '2030-10-05' }, capacity: 2 }],
        },
      });
      expect(created.body?.result?.isError ?? false).toBe(false);
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: ui.yourSignups })).toBeVisible();
      const row = page.getByRole('link', { name: new RegExp(title) });
      await expect(row.getByText(status('draft'), { exact: true })).toBeVisible();

      // Run it again: the copy is a new draft on Your signups, its dates moved,
      // and the signup copied stays as it is.
      const made = created.body?.result?.structuredContent as { signup: { id: string } };
      const copyTitle = 'Snack duty — Spring season';
      const copied = await mcp(request, address, tokens.access_token, 'tools/call', {
        name: 'copy_signup',
        arguments: { signupId: made.signup.id, title: copyTitle, firstDate: '2031-03-06' },
      });
      expect(copied.body?.result?.isError ?? false).toBe(false);
      const copy = copied.body?.result?.structuredContent as {
        signup: { id: string; status: string };
        slots: { values: Record<string, unknown>; filled: number }[];
      };
      expect(copy.signup.id).not.toBe(made.signup.id);
      expect(copy.slots).toEqual([
        expect.objectContaining({ values: { what: 'Snacks', date: '2031-03-06' }, filled: 0 }),
      ]);
      await page.reload();
      const copyRow = page.getByRole('link', { name: new RegExp(copyTitle) });
      await expect(copyRow.getByText(status('draft'), { exact: true })).toBeVisible();
      await expect(row.getByText(status('draft'), { exact: true })).toBeVisible();

      // Disconnect an assistant. On a wide screen the link reads as your email.
      await page.getByRole('link', { name: me.email, exact: true }).click();
      await expect(page.getByRole('heading', { name: ui.settings, level: 1 })).toBeVisible();
      await page.getByRole('link', { name: new RegExp(`^${ui.connectedApps}`) }).click();
      await expect(page.getByRole('heading', { name: ui.connectedApps, level: 1 })).toBeVisible();
      const app = page.getByRole('listitem').filter({ hasText: CLIENT_ID });
      await expect(app.getByText(ui.seeSignups, { exact: true })).toBeVisible();
      await expect(app.getByText(ui.editSignups, { exact: true })).toBeVisible();
      // "When it was last used", or that it hasn't been yet.
      const [, lastUsed] = apps('dates', {
        approved: '',
        used: 'yes',
        lastUsed: '\u0000',
        expiring: 'no',
        expires: '',
      })
        .split('\u0000')[0]!
        .split(' · ');
      const [, notUsed] = apps('dates', {
        approved: '',
        used: 'no',
        lastUsed: '',
        expiring: 'no',
        expires: '',
      }).split(' · ');
      await expect(app).toContainText(new RegExp(`${lastUsed}|${notUsed}`));
      // The article's "up to N minutes" is the same number the page gives.
      await expect(page.getByText(apps('footnote', { lifetime }))).toBeVisible();
      await app.getByRole('button', { name: ui.disconnect }).click();
      await expect(page.getByRole('status')).toHaveText(apps('disconnected', { lifetime }));
      await expect(page.getByRole('listitem').filter({ hasText: CLIENT_ID })).toHaveCount(0);

      // "Stops an assistant from working": it can't renew its access...
      const renew = await request.post(`${BASE_URL}/api/oauth/token`, {
        form: {
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          refresh_token: tokens.refresh_token,
        },
      });
      expect(renew.status()).toBe(400);
      // ...though what it already holds keeps working until it runs out.
      const stillHeld = await mcp(request, address, tokens.access_token, 'tools/list');
      expect(stillHeld.res.status()).toBe(200);
    });

    test("the fixes under If it doesn't work work", async ({
      page,
      context,
      browser,
      request,
      isMobile,
    }) => {
      test.skip(isMobile, 'none of this depends on the screen, so one run is enough');
      const address = `${BASE_URL}/api/mcp`;
      test.skip(!(await hasTestClient(request, address)), NO_TEST_CLIENT);
      // Signed in as one organizer when they meant to be the other.
      const wrong = await signInIn(context, locale, 'help-connect-wrong');
      const right = await createOrganizerIn(locale, 'help-connect-right');

      // The assistant asks only to see signups, so changing one needs more
      // later on.
      const first = pkce();
      await page.goto(authorizeUrl(first.challenge, address, 'signups:read offline_access'));
      await expect(page).toHaveURL(/\/oauth\/consent\//);
      const consentUrl = page.url();

      // "Works only in the browser that started it": the same organizer, in
      // another browser, gets the expired page for this very request.
      const elsewhere = await browser.newContext();
      await loginAsSeededOrganizer(elsewhere, { sessionToken: wrong.sessionToken });
      const there = await elsewhere.newPage();
      await there.goto(consentUrl);
      await expect(there.getByRole('heading', { name: ui.expired })).toBeVisible();
      await elsewhere.close();

      // "Names the wrong email address": sign in as someone else, with the
      // code from the email, in the window that started the request. It
      // comes back to the same request, as the right organizer. The sign-in
      // page is in this site's default language, English (see the top).
      await page.reload();
      await expect(page.getByText(wrong.email, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: ui.switchAccount }).click();
      await expect(page).toHaveURL(/\/login\?callbackUrl=%2Foauth%2Fconsent%2F/);
      await page.getByLabel('Email').fill(right.email);
      await page.getByRole('button', { name: 'Send magic link' }).click();
      const codeBox = page.getByPlaceholder('123456');
      await expect(codeBox).toBeVisible();
      await codeBox.fill(await mintLoginCodeForTest(right.email, consentUrl));
      await page.getByRole('button', { name: UI.signInWithCode }).click();
      await page.waitForURL(consentUrl);
      await expect(page.getByText(right.email, { exact: true })).toBeVisible();
      const permissions = page.getByRole('region', { name: ui.willBeAbleTo });
      await expect(permissions.getByText(ui.seeSignups, { exact: true })).toBeVisible();
      await expect(permissions.getByText(ui.editSignups, { exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: ui.allow, exact: true }).click();
      const seeOnly = await tokensAfterAllow(page, request, first.verifier, address);

      // "It can also ask when it wants to do something you haven't allowed
      // yet": making a signup with only "see" gets the answer that tells an
      // assistant to ask again, naming what it needs...
      const draft = {
        name: 'create_signup',
        arguments: {
          title: 'Food drive shifts',
          fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
          slots: [{ values: { date: '2030-04-17' }, capacity: 6 }],
        },
      };
      const refused = await mcp(request, address, seeOnly.access_token, 'tools/call', draft);
      expect(refused.res.status()).toBe(403);
      const challenge = refused.res.headers()['www-authenticate'] ?? '';
      expect(challenge).toContain('error="insufficient_scope"');
      expect(challenge).toContain('signups:write');
      // ...and when it does, the approval page lists it.
      const second = pkce();
      await page.goto(authorizeUrl(second.challenge, address));
      await expect(page).toHaveURL(/\/oauth\/consent\//);
      await expect(permissions.getByText(ui.editSignups, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: ui.allow, exact: true }).click();
      const seeAndEdit = await tokensAfterAllow(page, request, second.verifier, address);
      const created = await mcp(request, address, seeAndEdit.access_token, 'tools/call', draft);
      expect(created.body?.result?.isError ?? false).toBe(false);

      // "People who open your signup's link see" that it isn't ready: what
      // the assistant made is a draft. Its page is in the signup's language:
      // the organizer's where that has shipped, else the site's (English).
      const link: unknown = created.body?.result?.structuredContent?.links?.public;
      expect(typeof link).toBe('string');
      const visitor = await browser.newContext();
      const visitorPage = await visitor.newPage();
      await visitorPage.goto(String(link));
      const shown = await visitorPage.locator('html').getAttribute('lang');
      expect(shown === locale || shown === 'en', `the page is in ${shown}`).toBe(true);
      const { notReady } = uiNamesIn(shown as CatalogLocale, UI, FROM_CATALOG, messagesIn);
      await expect(visitorPage.getByRole('heading', { name: notReady })).toBeVisible();
      await visitor.close();
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 } });

      test(`the header link says ${UI.account}`, async ({ page, context }) => {
        await signInIn(context, locale, 'help-connect-phone');
        await page.goto('/app');
        await page.getByRole('link', { name: ui.account, exact: true }).click();
        await expect(page.getByRole('heading', { name: ui.settings, level: 1 })).toBeVisible();
        await page.getByRole('link', { name: new RegExp(`^${ui.connectedApps}`) }).click();
        await expect(page.getByRole('heading', { name: ui.connectedApps, level: 1 })).toBeVisible();
      });
    });
  });
}

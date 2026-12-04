import { expect, test, type Page } from '@playwright/test';
import { NOT_FOUND_PAGE } from '@/app/not-found-message';
import { printedDay } from '@/app/s/[slug]/print/printed-day';
import { loginAsSeededOrganizer } from './helpers/auth';
import { loadSeed } from './helpers/fixtures';
import { routerRendersOf, withoutLinkPrefetch } from './helpers/router-renders';
import { createDisposableSession } from './helpers/seed';
import { expectSignupLayoutIn } from './helpers/signup-layout';

const seed = loadSeed();

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The app has several root layouts and none above them (src/app/root-shell.tsx).
// Each must still give its pages the language, the icons and the manifest the
// single root layout used to, and an address no page matches must get the
// site's own 404 rather than Next's, which has no `lang`.

/** Every icon and the manifest the page links to answer 200. */
async function expectIconsAndManifest(page: Page) {
  const hrefs = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')
    .evaluateAll((links) => links.map((l) => (l as HTMLLinkElement).href));
  expect(hrefs.some((h) => h.includes('/icon.svg'))).toBe(true);
  expect(hrefs.some((h) => h.includes('/apple-icon.png'))).toBe(true);
  expect(hrefs.some((h) => h.includes('/manifest.webmanifest'))).toBe(true);
  for (const href of hrefs) {
    expect((await page.request.get(href)).status(), href).toBe(200);
  }
}

/**
 * The share image `rootMetadata` names. For a page that sets no `openGraph` or
 * `twitter` of its own it's the only one, so a link to the page would preview
 * with no picture without it.
 */
async function expectShareImage(page: Page) {
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    /\/opengraph-image\.png$/,
  );
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
    'content',
    /\/twitter-image\.png$/,
  );
}

test.describe('root layouts', () => {
  test('the help pages are English, with the icons and manifest', async ({ page }) => {
    await page.goto('/help');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(/^Help · /);
    await expectIconsAndManifest(page);
  });

  test('the organizer app is English, with the icons and manifest', async ({ page, context }) => {
    await loginAsSeededOrganizer(context);
    await page.goto('/app');
    await expect(page.getByRole('heading', { level: 1, name: 'Your signups' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(/^Your signups · /);
    await expectIconsAndManifest(page);
    await expectShareImage(page);
  });

  test('sign-in and an edit link, which name no share image, get the site’s', async ({ page }) => {
    for (const path of [
      '/login',
      `/s/${seed.editSlug}/c/${seed.editCommitmentId}?token=${seed.editToken}`,
    ]) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expectShareImage(page);
    }
  });

  test('a signup page is English, with the icons, the manifest and the footer', async ({
    page,
  }) => {
    await page.goto(`/s/${seed.publicSlug}`);
    await expect(page.getByRole('heading', { level: 1, name: seed.publicTitle })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    // The page shares its segment with its root layout, so it writes the site
    // name into its own title (src/app/s/[slug]/page.tsx).
    await expect(page).toHaveTitle(new RegExp(`^${escapeRegExp(seed.publicTitle)} · .+`));
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expectIconsAndManifest(page);
  });

  // A signup's printed sheet (src/app/s/[slug]/print) is a page below the
  // layout, so it takes the layout's title template, the site name the
  // browser prints at the top. On paper the layout's footer and the sheet's
  // Print button go, and the sheet's own line dates its counts.
  test('a printed sheet takes the title template, isn’t indexed, and prints without the footer', async ({
    page,
  }) => {
    await page.goto(`/s/${seed.publicSlug}/print`);
    await expect(page.getByRole('heading', { level: 1, name: seed.publicTitle })).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(`^${escapeRegExp(seed.publicTitle)} · .+`));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    const print = page.getByRole('button', { name: 'Print' });
    await expect(print).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(print).toBeHidden();
    await expect(page.getByRole('contentinfo')).toBeHidden();
    await expect(page.getByText(/^Spots left on .+\. Made with /)).toBeVisible();
  });

  // The server knows no zone but UTC, so the browser dates the counts again,
  // on its own day. Kiritimati (UTC+14) is a day ahead of UTC from 10:00 UTC,
  // and Pago Pago (UTC-11) a day behind until 11:00 UTC, so the sheet's day
  // here isn't the server's.
  test.describe('in a time zone on another day than UTC', () => {
    const timezoneId = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    test.use({ timezoneId });

    test('a printed sheet dates its counts on the day where it’s printed', async ({ page }) => {
      const dayThere = () => printedDay(new Date(), 'en', timezoneId);
      const before = dayThere();
      await page.goto(`/s/${seed.publicSlug}/print`);
      // Read before and after, in case the day turns there while the page loads.
      const days = [before, dayThere()].map(escapeRegExp).join('|');
      await expect(page.getByRole('main').locator('footer time')).toHaveText(
        new RegExp(`^(${days})$`),
      );
    });
  });

  // The participant layout takes the signup's language (src/app/s/[slug]/
  // layout.tsx): for these, which store none, English, as before. An unknown
  // slug has no signup, so it gets the instance's language, English here.
  for (const { name, path, status } of [
    { name: 'a signup page', path: `/s/${seed.publicSlug}`, status: 200 },
    {
      name: 'an edit link',
      path: `/s/${seed.editSlug}/c/${seed.editCommitmentId}?token=${seed.editToken}`,
      status: 200,
    },
    { name: 'an unsubscribe page', path: `/s/${seed.publicSlug}/unsubscribe`, status: 200 },
    { name: 'a printed sheet', path: `/s/${seed.publicSlug}/print`, status: 200 },
    { name: 'an unknown slug', path: '/s/this-slug-does-not-exist', status: 404 },
    {
      name: 'an unknown slug’s printed sheet',
      path: '/s/this-slug-does-not-exist/print',
      status: 404,
    },
  ]) {
    test(`${name} is marked English, tells link previews so, and has the English footer`, async ({
      page,
    }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(status);
      await expectSignupLayoutIn(page, 'en');
    });
  }
});

test.describe('an address no page matches', () => {
  for (const path of ['/no-such-page', '/s', '/help/no-such-article', '/app/no-such-page']) {
    test(`${path} gets the site's 404, marked English`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(404);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page).toHaveTitle(new RegExp(`^${NOT_FOUND_PAGE.tabTitle} · `));
      await expect(
        page.getByRole('heading', { level: 1, name: NOT_FOUND_PAGE.title }),
      ).toBeVisible();
      await expect(page.getByText(NOT_FOUND_PAGE.body)).toBeVisible();
      await expect(page.getByRole('link', { name: NOT_FOUND_PAGE.action.label })).toHaveAttribute(
        'href',
        NOT_FOUND_PAGE.action.href,
      );
      await expect(page.getByRole('contentinfo')).toBeVisible();
      // Not Next's own page.
      await expect(page.getByText('This page could not be found')).toHaveCount(0);
      // Its `metadata` is its own, built on `rootMetadata`.
      await expectShareImage(page);
    });
  }
});

test.describe('signing out', () => {
  // Sign out is a server action on /app that redirects to the home page, in
  // another root layout, so the browser has to load the whole page.
  test('lands on the home page, and /app then asks to sign in', async ({ page, context }) => {
    // Sign-out deletes the session row, so this test brings its own.
    await loginAsSeededOrganizer(context, {
      sessionToken: await createDisposableSession(seed.organizerId),
    });
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/app');
    await expect(page.getByRole('heading', { level: 1, name: 'Your signups' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();

    await page.waitForURL((url) => url.pathname === '/' && url.search === '');
    await expect(page.getByRole('heading', { level: 1, name: /Sign-up sheets,/ })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(errors).toEqual([]);

    await page.goto('/app');
    await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fapp$/);
  });
});

// Going from one root layout to another always ends in a full page load. A
// next/link click or the router's `replace` first has Next render the page for
// the client router, which then gives that up and loads the page again, so a
// page that records a view records two. These links into another root layout
// must load their page once.
test.describe('a link into another root layout loads the page once', () => {
  test('the brand mark on a signup page, to the home page', async ({ page }) => {
    await page.goto(`/s/${seed.publicSlug}`);
    const renders = routerRendersOf(page, '/');
    await page.locator('main a[href="/?ref=signup_brand"]').click();
    await page.waitForURL((url) => url.pathname === '/' && url.search === '?ref=signup_brand');
    await expect(page.getByRole('heading', { level: 1, name: /Sign-up sheets,/ })).toBeVisible();
    expect(renders).toEqual([]);
  });

  test('Start a signup on the home page, signed in, to New signup', async ({ page, context }) => {
    await loginAsSeededOrganizer(context);
    // With a ref, so the link's href has a query, as it does from a signup's
    // "You're in." screen.
    await page.goto('/?ref=dialog_done');
    const renders = routerRendersOf(page, '/app/signups/new');
    await page.getByRole('link', { name: 'Start a signup' }).click();
    await page.waitForURL(/\/app\/signups\/new\?ref=dialog_done$/);
    await expect(page.getByRole('heading', { level: 1, name: 'New signup' })).toBeVisible();
    expect(renders).toEqual([]);
  });

  test('the sign-in page, moving on once the browser is signed in', async ({ page, context }) => {
    const callbackUrl = '/app/signups/new?ref=dialog_done';
    await page.goto(`/login/check?callbackUrl=${encodeURIComponent(callbackUrl)}`);
    const renders = routerRendersOf(page, '/app/signups/new');
    // Signed in somewhere else in the browser, as by the emailed link in
    // another tab: this page finds the session itself, with no reload.
    await loginAsSeededOrganizer(context);
    await page.waitForURL(/\/app\/signups\/new\?ref=dialog_done$/);
    await expect(page.getByRole('heading', { level: 1, name: 'New signup' })).toBeVisible();
    expect(renders).toEqual([]);
  });

  for (const name of ['See responses', 'Edit signup']) {
    test(`the organizer strip’s ${name}, from a signup page to the organizer app`, async ({
      page,
      context,
    }) => {
      await loginAsSeededOrganizer(context);
      // Next prefetches these links, and with the prefetch back first a
      // next/link here loads the page once. Clicked before it is back, it
      // doesn't, so the test clicks with none.
      await withoutLinkPrefetch(page);
      await page.goto(`/s/${seed.publicSlug}`);
      const link = page.getByRole('navigation', { name: 'Organizer' }).getByRole('link', { name });
      const href = await link.getAttribute('href');
      expect(href).toMatch(/^\/app\/signups\/sig_\w+\/(responses|build)$/);
      const renders = routerRendersOf(page, href!);
      await link.click();
      await page.waitForURL((url) => url.pathname === href);
      await expect(page.getByRole('heading', { name: seed.publicTitle })).toBeVisible();
      expect(renders).toEqual([]);
    });
  }
});

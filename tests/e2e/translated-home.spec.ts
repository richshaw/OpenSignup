import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { isShipped, languageName } from '@/i18n/config';
import { englishName, TEST_LOCALES } from '@/i18n/testing/locales';
import { messagesIn } from './helpers/languages';
import { noEnglishCheck } from './helpers/no-english';
import { translationShot } from './helpers/translation-shots';
import { unshippedHint } from './helpers/unshipped-locales';

/** Every WCAG A/AA violation axe finds on the page, as a list to compare with []. */
async function violations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target),
  }));
}

/**
 * The home page in each test language, at `/<code>`. A language that hasn't
 * shipped to `site` has a page there only on a server started with it in
 * `E2E_UNSHIPPED_LOCALES`, as playwright.config.ts starts its own. Every
 * expected text comes from the language's catalog.
 */
for (const locale of TEST_LOCALES) {
  const language = englishName(locale);
  const home = messagesIn(locale, 'site.home');
  const example = messagesIn(locale, 'site.home.example');

  test.describe(`the home page in ${language}`, () => {
    test(`is at /${locale}, all in ${language}, with no WCAG A/AA violations`, async ({ page }) => {
      const response = await page.goto(`/${locale}`);
      expect(response?.status(), `/${locale}: ${unshippedHint(locale)}`).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `${home('headline.first')}${home('headline.second')}`,
      );
      await expect(page.getByRole('link', { name: home('signIn') })).toHaveAttribute(
        'href',
        '/login',
      );
      await expect(page.getByRole('link', { name: home('start') })).toBeVisible();
      await expect(page.getByRole('heading', { name: example('title') })).toBeVisible();
      await expect(page.getByText(example('teams.hawks'))).toBeVisible();
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute(
        'content',
        new RegExp(`^${locale}_`),
      );
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        new RegExp(`/${locale}$`),
      );

      // The link back to English is named in English, and marked so.
      const english = page.getByRole('link', { name: languageName('en') });
      await expect(english).toHaveAttribute('href', '/');
      await expect(english).toHaveAttribute('lang', 'en');
      await english.evaluate((link) => link.remove());
      await noEnglishCheck(locale, 'site')(page.locator('body'));

      await page.reload();
      expect(await violations(page)).toEqual([]);
      await translationShot(page, locale, 'home');
    });

    test('carries one of the site’s own refs on its Start a signup', async ({ page }) => {
      await page.goto(`/${locale}?ref=dialog_done`);
      await expect(page.getByRole('link', { name: home('start') })).toHaveAttribute(
        'href',
        '/app/signups/new?ref=dialog_done',
      );
    });
  });
}

test.describe('the home page in English', () => {
  test('stays at /, marked English, linking only to languages shipped to site', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign-up sheets,redone.');
    for (const locale of TEST_LOCALES) {
      await expect(page.getByRole('link', { name: languageName(locale) })).toHaveCount(
        isShipped('site', locale) ? 1 : 0,
      );
    }
  });

  test('has no second address at /en', async ({ page }) => {
    const response = await page.goto('/en');
    expect(response?.status()).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

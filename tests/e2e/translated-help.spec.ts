import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { HELP_ARTICLES } from '@/help/articles';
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

const TRANSLATED = HELP_ARTICLES.filter((a) => a.translated);
const ENGLISH_ONLY = HELP_ARTICLES.filter((a) => !a.translated);

/**
 * Takes the site's support address out of the page before the no-English
 * check: it's the site's setting, printed as it is, and CI's
 * (`ci@signup.local`) holds an English word.
 */
async function withoutSupportAddress(page: Page): Promise<void> {
  await page
    .locator('a[href^="mailto:"]')
    .evaluateAll((links) =>
      links
        .filter((link) => link.textContent === link.getAttribute('href')?.slice('mailto:'.length))
        .forEach((link) => link.remove()),
    );
}

/**
 * Takes the names an article quotes from other apps' screens (`OtherApp`)
 * out of the page before the no-English check: those apps show them in
 * English, so the article does too, marked `lang="en"`.
 */
async function withoutOtherApps(page: Page): Promise<void> {
  await page
    .locator('[data-help-other-app]')
    .evaluateAll((names) => names.forEach((name) => name.remove()));
}

/**
 * Help in each test language, at `/<code>/help`: the index, and each article
 * whose text is in the catalog. A language that hasn't shipped to `site` has
 * help there only on a server started with it in `E2E_UNSHIPPED_LOCALES`, as
 * playwright.config.ts starts its own. Every expected text comes from the
 * language's catalog.
 */
for (const locale of TEST_LOCALES) {
  const language = englishName(locale);
  const help = messagesIn(locale, 'site.help');
  const articles = messagesIn(locale, 'site.help.articles');

  test.describe(`help in ${language}`, () => {
    test(`is at /${locale}/help, all in ${language}, with no WCAG A/AA violations`, async ({
      page,
    }) => {
      const response = await page.goto(`/${locale}/help`);
      expect(response?.status(), `/${locale}/help: ${unshippedHint(locale)}`).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(help('title'));
      for (const article of TRANSLATED) {
        await expect(
          page.getByRole('link', { name: new RegExp(`^${articles(`${article.key}.title`)}`) }),
        ).toHaveAttribute('href', `/${locale}/help/${article.slug}`);
      }
      // An article that isn't translated isn't offered in another language.
      for (const article of ENGLISH_ONLY) {
        await expect(page.getByText(articles(`${article.key}.title`))).toHaveCount(0);
      }
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        new RegExp(`/${locale}/help$`),
      );
      await withoutSupportAddress(page);
      await noEnglishCheck(locale, 'site')(page.locator('body'));
      await page.reload();
      expect(await violations(page)).toEqual([]);
      await translationShot(page, locale, 'help');
    });

    for (const article of TRANSLATED) {
      test(`reads ${article.slug} in ${language}, its screenshot included`, async ({ page }) => {
        const response = await page.goto(`/${locale}/help/${article.slug}`);
        expect(response?.status(), unshippedHint(locale)).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          articles(`${article.key}.title`),
        );
        await expect(
          page.locator('main').getByRole('link', { name: help('title'), exact: true }),
        ).toHaveAttribute('href', `/${locale}/help`);
        for (const image of await page.locator('main img').all()) {
          await expect(image).toHaveAttribute(
            'src',
            new RegExp(`/help/${locale}/${article.slug}/`),
          );
        }
        await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
          'href',
          new RegExp(`/help/${article.slug}$`),
        );
        // Every name from another app is marked as English.
        for (const name of await page.locator('[data-help-other-app]').all()) {
          await expect(name).toHaveAttribute('lang', 'en');
        }
        await withoutSupportAddress(page);
        await withoutOtherApps(page);
        await noEnglishCheck(locale, 'site')(page.locator('body'));
        await page.reload();
        expect(await violations(page)).toEqual([]);
        await translationShot(page, locale, `help-${article.slug}`);
      });
    }

    test('has no page for an article that isn’t translated', async ({ page }) => {
      for (const article of ENGLISH_ONLY) {
        const response = await page.goto(`/${locale}/help/${article.slug}`);
        expect(response?.status(), article.slug).toBe(404);
      }
    });
  });
}

test.describe('help in English', () => {
  test('stays at /help, marked English', async ({ page }) => {
    await page.goto('/help');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Help');
    await expect(page.getByRole('link', { name: /^Take someone off a slot/ })).toHaveAttribute(
      'href',
      '/help/take-someone-off-a-slot',
    );
  });

  test('has no second address at /en/help', async ({ page }) => {
    expect((await page.goto('/en/help'))?.status()).toBe(404);
  });
});

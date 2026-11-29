/**
 * Walkthrough for the help article "Put a signup on your website"
 * (src/help/articles/put-a-signup-on-your-website.tsx). It follows the article's steps by the same
 * on-screen names, so a renamed or moved control fails here and points at the
 * article. With HELP_SCREENSHOTS=1 (`pnpm help:screenshots`) it also refreshes the article's pictures.
 */
import { expect, test } from '@playwright/test';
import { UI } from '@/help/articles/put-a-signup-on-your-website.ui';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpElementShot } from '../helpers/help-shots';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'put-a-signup-on-your-website';
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';

test.describe('help: put a signup on your website', () => {
  // Screenshots at 2x so text stays sharp; the article sizes them in css pixels.
  test.use({ deviceScaleFactor: 2 });

  test('the steps work as written', async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'the phone path is not covered here');
    await loginAsSeededOrganizer(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const signup = await createPublishedSignup(page.request, {
      title: `Snack duty ${Date.now()}`,
      slot: { values: { what: 'Fruit and water', date: '2030-04-06' }, capacity: 2 },
    });
    await page.goto(`/help/${SLUG}`);
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
    await page.getByRole('link', { name: signup.title }).click();
    const header = page
      .locator('header', { has: page.getByText(UI.publicLink, { exact: true }) })
      .locator('visible=true');
    await expect(header.getByText(UI.publicLink, { exact: true })).toBeVisible();
    await header.getByRole('button', { name: UI.share, exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Share the link' });
    await expect(panel).toBeVisible();

    if (CAPTURE) {
      // Each site has its own address; show a stand-in, not this test server's.
      const standIn = `https://your-site.example/s/${signup.slug}`;
      await panel.getByLabel(UI.publicLink).evaluate((el, url) => {
        (el as HTMLInputElement).value = url;
      }, standIn);
      await panel
        .getByRole('textbox', { name: 'A message to send with it' })
        .evaluate((el, url) => {
          const box = el as HTMLTextAreaElement;
          box.value = box.value.replace(/\S+$/, url);
        }, standIn);
      await helpElementShot(page, SLUG, panel, 'share-panel');
    }

    // The link way: copy the link from the panel.
    await panel.getByRole('button', { name: UI.copyLink }).click();
    await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`/s/${signup.slug}`);

    // The sheet itself: copy the code #1064 adds to the panel.
    await panel.getByRole('button', { name: UI.copyCode }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('<iframe');
    const code = await page.evaluate(() => navigator.clipboard.readText());
    expect(code).toContain(`title="${signup.title}"`);
    expect(code).toContain('width="100%"');
    expect(code).toContain('height="600"');

    // The short message way: copy the message from the panel.
    await panel.getByRole('button', { name: UI.copyMessage }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(signup.title);

    // The copy button beside Public link, after closing the panel.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await header.getByRole('button', { name: UI.copyPublicLink }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`/s/${signup.slug}`);
  });
});

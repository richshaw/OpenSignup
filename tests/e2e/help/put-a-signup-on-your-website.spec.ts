/**
 * Walkthrough for the help article "Put a signup on your website"
 * (src/help/articles/put-a-signup-on-your-website.tsx). It follows the
 * article's steps by the same on-screen names, on a computer and on a phone,
 * so a renamed or moved control fails here and points at the article. The
 * code it copies goes into a page of a stand-in website, served here, to see
 * what the article says people see there. With HELP_SCREENSHOTS=1
 * (`pnpm help:screenshots`) it also refreshes the article's pictures.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { UI } from '@/help/articles/put-a-signup-on-your-website.ui';
import { EMBED_START_HEIGHT } from '@/lib/embed-code';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { BASE_URL } from '../helpers/fixtures';
import { helpShot } from '../helpers/help-shots';
import { createOrganizerIn } from '../helpers/organizer-language';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'put-a-signup-on-your-website';
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';
const TITLE = 'Snack duty — Spring season';

// The website: a page served from the other loopback name, on a port of its
// own, so the browser treats the frame as cross-site, as on a real website.
// A real server rather than a routed page, which Chromium counts as public and
// so blocks from framing a local address (tests/e2e/embed.spec.ts does the same).
const APP_HOST = new URL(BASE_URL).hostname;
const HOST_NAME = APP_HOST === '127.0.0.1' ? 'localhost' : '127.0.0.1';
const hosts: Server[] = [];
let hostOrigin = '';
// The same page from a second server at the app's own host name, for the
// picture only: Chromium draws a cross-site frame in a process of its own at
// 1x, so it would come out blurred in a 2x screenshot.
let pictureOrigin = '';
// The one page both serve, which the test fills in with the copied code.
let hostPage = '';

/** Serves the page at `hostname` (a loopback name), on a port of its own, and returns its origin. */
async function serveAt(hostname: string): Promise<string> {
  const host = createServer((req, res) => {
    const found = req.url === '/snack-duty' && hostPage !== '';
    res.writeHead(found ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(found ? hostPage : 'Not found');
  });
  hosts.push(host);
  await new Promise<void>((resolve) => host.listen(0, hostname, resolve));
  return `http://${hostname}:${(host.address() as AddressInfo).port}`;
}

test.beforeAll(async () => {
  hostOrigin = await serveAt(HOST_NAME);
  pictureOrigin = await serveAt(APP_HOST);
});

test.afterAll(async () => {
  await Promise.all(hosts.map((host) => new Promise((resolve) => host.close(resolve))));
});

/** A page of a school's website, with `code` pasted where the slots go. */
function websitePage(code: string): string {
  return `<!doctype html><html lang="en"><title>Our school</title>
    <body style="margin:0;font-family:system-ui,sans-serif;color:#1f2937">
      <header style="padding:14px 24px;border-bottom:1px solid #e5e7eb;font-weight:600">Our school</header>
      <main style="padding:4px 24px">
        <h1 style="font-size:22px;margin:16px 0 4px">Snack duty</h1>
        <p style="margin:0">Pick a Saturday to bring snacks for the team.</p>
        ${code}
      </main>
    </body></html>`;
}

/** Whether `last` is below every other button and link in `panel`: at its end. */
async function isLast(panel: Locator, last: Locator): Promise<boolean> {
  const bottom = await last.evaluate((el) => el.getBoundingClientRect().bottom);
  const others = await panel
    .locator('button, a')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom));
  return others.every((other) => other <= bottom);
}

/** The text in the clipboard; it's written after a copy's click returns, so poll it. */
function clipboard(page: Page) {
  return () => page.evaluate(() => navigator.clipboard.readText());
}

test.describe('help: put a signup on your website', () => {
  // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
  test.use({ deviceScaleFactor: 2 });

  test('the steps work as written', async ({ page, context, browser, isMobile }) => {
    test.skip(isMobile, 'the phone path is its own test below');
    // An organizer of this test's own: making a signup through the app spends
    // the organizer's hourly limit on new signups, and the seeded one's is
    // shared by the rest of the suite.
    const organizer = await createOrganizerIn(null, `website-${test.info().project.name}`);
    await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // Published, with one slot of two spots; the empty slot a new signup
    // starts with goes, so the website shows only that one.
    const signup = await createPublishedSignup(page.request, {
      title: TITLE,
      slot: { values: { what: 'Fruit and water', date: '2030-04-06' }, capacity: 2 },
    });
    const slots = (await (await page.request.get(`/api/signups/${signup.id}/slots`)).json()).data;
    for (const blank of slots.filter((s: { values: { what?: string } }) => !s.values.what)) {
      expect((await page.request.delete(`/api/slots/${blank.id}`)).ok()).toBe(true);
    }

    // Open the share panel: step 1's Sign in link goes straight on to Your
    // signups for someone already signed in.
    await page.goto(`/help/${SLUG}`);
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
    await page.getByRole('link', { name: TITLE }).click();
    // Share is at the top of the page.
    const share = page.getByRole('button', { name: UI.share, exact: true }).locator('visible=true');
    const shareBox = await share.boundingBox();
    if (!shareBox) throw new Error('Share not on screen');
    expect(shareBox.y).toBeLessThan(200);
    await share.click();
    const panel = page.getByRole('dialog', { name: UI.shareTheLink });
    await expect(panel).toBeVisible();

    // Link to your signup: Copy link copies the signup's own link.
    await panel.getByRole('button', { name: UI.copyLink }).click();
    // The app's own address, which may not be the one this test reached it
    // by, so only the path is checked.
    await expect.poll(clipboard(page)).toMatch(new RegExp(`^https?://[^/]+/s/${signup.slug}$`));

    // Show the slots: Put it on your website is at the end of the panel, and
    // Copy code copies its code, which starts at the height the article says.
    const websiteCode = panel.getByRole('textbox', { name: UI.putOnWebsite });
    const copyCode = panel.getByRole('button', { name: UI.copyCode });
    expect(await isLast(panel, copyCode)).toBe(true);
    await expect(websiteCode).toHaveValue(
      new RegExp(`^<iframe src="https?://[^/"]+/s/${signup.slug}/embed" title="${TITLE}" `),
    );
    await copyCode.click();
    await expect.poll(clipboard(page)).toMatch(/^<iframe src="[^"]*\/embed" .*><\/iframe>$/);
    const code = await clipboard(page)();
    expect(code).toContain(` height="${EMBED_START_HEIGHT}" `);
    if (CAPTURE) {
      // Copy code back from Copied first: that redraws the box, which would
      // put the real address back. Then each site has its own address, so
      // show a stand-in, not this test server's; only the box's text changes.
      // No focus ring in the picture, and none of the line above the part.
      await expect(copyCode).toHaveText(UI.copyCode);
      await websiteCode.evaluate((el, slug) => {
        const box = el as HTMLTextAreaElement;
        box.value = box.value.replace(
          /src="[^"]*"/,
          `src="https://your-site.example/s/${slug}/embed"`,
        );
      }, 'snack-duty-spring-season');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await helpShot(
        page,
        SLUG,
        [panel.getByText(UI.putOnWebsite, { exact: true }), websiteCode, copyCode],
        'website-code',
        { top: 8, right: 16, bottom: 16, left: 16 },
      );
    }

    // Post a short message: the box can be changed, and Copy message copies
    // it, with the link and the spots open now.
    const message = panel.getByRole('textbox', { name: 'A message to send with it' });
    await expect(message).toBeEditable();
    await panel.getByRole('button', { name: UI.copyMessage }).click();
    await expect
      .poll(clipboard(page))
      .toMatch(
        new RegExp(
          `^${TITLE}\nSat, Apr 6 · 2 spots open\nSign up here, no account needed: https?://[^/]+/s/${signup.slug}$`,
        ),
      );

    // The code, pasted into a page of a website: the slot, with its spots
    // left and Sign up.
    hostPage = websitePage(code);
    const visitor = await browser.newContext({
      viewport: { width: 600, height: 760 },
      deviceScaleFactor: 2,
    });
    const site = await visitor.newPage();
    await site.goto(`${hostOrigin}/snack-duty`);
    const frame = site.frameLocator(`iframe[title="${TITLE}"]`);
    await expect(frame.getByRole('heading', { name: TITLE })).toBeVisible();
    const row = frame.locator('li').filter({ hasText: 'Fruit and water' });
    await expect(row.getByText('2 left')).toBeVisible();
    const signUp = row.getByRole('link', { name: /^Sign up for .*Fruit and water/ });
    await expect(signUp).toHaveText(UI.signUp);
    if (CAPTURE) {
      // The same page at an address the frame shares a site with, so it's
      // drawn sharp (`pictureOrigin`). The site's name at the top of the
      // slots is this test server's; show the product's.
      const picture = await visitor.newPage();
      await picture.goto(`${pictureOrigin}/snack-duty`);
      const framed = picture.frameLocator(`iframe[title="${TITLE}"]`);
      const pictured = framed.locator('li').filter({ hasText: 'Fruit and water' });
      await expect(pictured.getByText('2 left')).toBeVisible();
      await framed.locator('main a[href="/"]').evaluate((el) => (el.textContent = 'OpenSignup'));
      await helpShot(picture, SLUG, [picture.locator('header'), pictured], 'on-a-website', {
        top: 0,
        right: 0,
        bottom: 24,
        left: 0,
      });
      await picture.close();
    }

    // Sign up opens the signup's own page in a new tab, ready to sign up for
    // that slot.
    const [tab] = await Promise.all([site.waitForEvent('popup'), signUp.click()]);
    await expect(tab).toHaveURL(`${BASE_URL}/s/${signup.slug}`);
    const sheet = tab.getByRole('dialog', { name: /^Sign up for .*Fruit and water/ });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Your name').fill('Sam Example');
    await sheet.getByLabel('Email').fill('sam@example.com');
    await sheet.getByRole('button', { name: 'Confirm' }).click();
    await expect(tab.getByRole('heading', { name: "You're in." })).toBeVisible();
    await tab.close();

    // What happens next: the spot is taken on the signup, as its slot on the
    // Build tab says, and the website's page, opened again, shows the spots
    // left then, but not who took them.
    await page.reload();
    await expect(
      page.getByText('1 of 2 taken', { exact: true }).locator('visible=true'),
    ).toBeVisible();
    await site.reload();
    await expect(row.getByText('1 left')).toBeVisible();
    await expect(frame.getByText('Sam Example')).toHaveCount(0);

    // Closed, the website says so, and has no Sign up left.
    expect((await page.request.post(`/api/signups/${signup.id}/close`)).ok()).toBe(true);
    await site.reload();
    await expect(frame.getByText('This signup is no longer collecting responses.')).toBeVisible();
    await expect(frame.getByRole('link', { name: /^Sign up for/ })).toHaveCount(0);

    // Deleted from its Settings tab, it shows a message instead of the slots.
    await page.goto(`/app/signups/${signup.id}/settings`);
    await page.getByRole('button', { name: 'Delete signup' }).click();
    await page.getByRole('button', { name: 'Yes, delete signup' }).click();
    await expect(page).toHaveURL(/\/app$/);
    await site.reload();
    await expect(frame.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(frame.getByText('Fruit and water')).toHaveCount(0);
    await visitor.close();
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('Share is at the bottom of the screen, and Put it on your website at the end of the panel', async ({
      page,
      context,
    }) => {
      const organizer = await createOrganizerIn(null, `website-phone-${test.info().project.name}`);
      await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });

      await page.goto('/app');
      await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
      await page.getByRole('link', { name: 'Bake Sale' }).click();
      const share = page.locator('[data-phone-bar]').getByRole('button', {
        name: UI.share,
        exact: true,
      });
      const box = await share.boundingBox();
      if (!box) throw new Error('Share not on screen');
      expect(box.y + box.height).toBeGreaterThan(844 - 80);
      await share.click();
      const sheet = page.getByRole('dialog', { name: UI.shareTheLink });
      await expect(sheet).toBeVisible();
      // This browser has no share menu, so Copy message shows, not Share….
      await expect(sheet.getByRole('button', { name: UI.copyMessage })).toBeVisible();
      await expect(sheet.getByRole('button', { name: UI.shareOnPhone })).toHaveCount(0);
      // The code for a website, last: scroll down to it.
      const copyCode = sheet.getByRole('button', { name: UI.copyCode });
      await copyCode.scrollIntoViewIfNeeded();
      await expect(copyCode).toBeInViewport();
      await expect(sheet.getByRole('textbox', { name: UI.putOnWebsite })).toHaveValue(
        new RegExp(`^<iframe src="[^"]*/s/${organizer.open.slug}/embed" `),
      );
      expect(await isLast(sheet, copyCode)).toBe(true);
    });

    test('on a phone with a share menu, Share… is at the top of the panel instead of Copy message', async ({
      page,
      context,
    }) => {
      // The panel offers Share… where the browser has a share menu, which
      // this one hasn't: give it one that does nothing.
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: async () => {}, configurable: true });
      });
      const organizer = await createOrganizerIn(
        null,
        `website-share-menu-${test.info().project.name}`,
      );
      await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });

      await page.goto(`/app/signups/${organizer.open.id}/build`);
      await page
        .locator('[data-phone-bar]')
        .getByRole('button', { name: UI.share, exact: true })
        .click();
      const sheet = page.getByRole('dialog', { name: UI.shareTheLink });
      const shareMenu = sheet.getByRole('button', { name: UI.shareOnPhone });
      await expect(shareMenu).toBeVisible();
      await expect(sheet.getByRole('button', { name: UI.copyMessage })).toHaveCount(0);
      // At the top of the panel, above Copy link and the rest.
      const shareBox = await shareMenu.boundingBox();
      const copyLinkBox = await sheet.getByRole('button', { name: UI.copyLink }).boundingBox();
      if (!shareBox || !copyLinkBox) throw new Error('Share… or Copy link not on screen');
      expect(shareBox.y + shareBox.height).toBeLessThanOrEqual(copyLinkBox.y);
    });
  });
});

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { SITE_LINE } from '@/app/s/[slug]/site-line';
import { loginAsSeededOrganizer } from './helpers/auth';
import { BASE_URL, loadSeed } from './helpers/fixtures';
import { createOrganizerIn } from './helpers/organizer-language';

const seed = loadSeed();

// Another website: a page served from the other loopback name, on a port of
// its own, so the browser treats the frame as cross-site, as it would on a real
// host page. A real server rather than a routed page, which Chromium counts as
// public and so blocks from framing a local address.
const HOST_NAME = new URL(BASE_URL).hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
let host: Server;
let hostOrigin = '';
// The pages the host serves, by their path, each built by the test that asks
// for it. Nothing from a request goes into a page: a path not listed is a 404.
const hostPages = new Map<string, string>();

test.beforeAll(async () => {
  host = createServer((req, res) => {
    const body = hostPages.get(req.url ?? '');
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body ?? 'Not found');
  });
  await new Promise<void>((resolve) => host.listen(0, HOST_NAME, resolve));
  hostOrigin = `http://${HOST_NAME}:${(host.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => host.close(resolve));
});

const HINT = 'Pick a slot to sign up for it in a new tab.';
const DENY_CSP = "object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const EMBED_CSP = "object-src 'none'; base-uri 'self'";

/** Opens the other website's page, framing `path` of the app, `width` wide and `height` px tall. */
async function openHostPage(page: Page, path: string, { width = '100%', height = 600 } = {}) {
  const pagePath = `/page-${hostPages.size + 1}`;
  hostPages.set(
    pagePath,
    `<!doctype html><html lang="en"><title>A school's website</title>
      <h1>Our school</h1>
      <iframe title="Sign-up sheet" src="${BASE_URL}${path}"
        style="width:${width};height:${height}px;border:0"></iframe></html>`,
  );
  await page.goto(`${hostOrigin}${pagePath}`);
  const frame = page.frameLocator('iframe[title="Sign-up sheet"]');
  return { frame, frameUrl: () => page.frames()[1]?.url() ?? '' };
}

test.describe('a signup’s embed, inside another website', () => {
  test('is the only page another site may frame', async ({ request }) => {
    const embed = await request.get(`/s/${seed.publicSlug}/embed`);
    expect(embed.ok()).toBe(true);
    expect(embed.headers()['content-security-policy']).toBe(EMBED_CSP);
    expect(embed.headers()['x-frame-options']).toBeUndefined();
    expect(embed.headers()['x-content-type-options']).toBe('nosniff');

    for (const path of [
      `/s/${seed.publicSlug}`,
      `/s/${seed.publicSlug}/c/${seed.editCommitmentId}`,
      `/s/${seed.publicSlug}/unsubscribe`,
      `/s/${seed.publicSlug}/print`,
      '/app',
      '/login',
    ]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.headers()['content-security-policy'], path).toBe(DENY_CSP);
      expect(res.headers()['x-frame-options'], path).toBe('DENY');
      expect(res.headers()['x-content-type-options'], path).toBe('nosniff');
    }
  });

  // The signups these tests make are their own organizer's, put straight into
  // the database: made through the API they'd count against the seeded
  // organizer's hourly create limit, which the rest of the suite needs.
  test('shows the sheet, and Sign up opens the signup’s page in a new tab at that slot’s form', async ({
    page,
  }) => {
    const organizer = await createOrganizerIn(null, `embed-frame-${test.info().project.name}`);
    const signup = organizer.open;

    const { frame, frameUrl } = await openHostPage(page, `/s/${signup.slug}/embed`);
    await expect(frame.getByRole('heading', { name: 'Bake Sale' })).toBeVisible();
    // No site footer inside the frame, and nothing to press: only links.
    await expect(frame.getByRole('contentinfo')).toHaveCount(0);
    await expect(frame.getByRole('button')).toHaveCount(0);

    // Said before anyone picks, not only by each link to screen readers.
    await expect(frame.getByText(HINT)).toBeVisible();
    const row = frame.locator('li').filter({ hasText: 'Cookies' });
    await expect(row.getByText('5 left')).toBeVisible();
    const signUp = row.getByRole('link', { name: /^Sign up for .*Cookies/ });
    await expect(signUp).toHaveAttribute('target', '_blank');
    // The whole row is the link: a click on its words, away from Sign up.
    const [tab] = await Promise.all([
      page.waitForEvent('popup'),
      row.click({ position: { x: 24, y: 16 } }),
    ]);

    // The signup's own page, with that slot's form already open, and the
    // address back to the plain link once it is.
    const sheet = tab.getByRole('dialog', { name: /^Sign up for .*Cookies/ });
    await expect(sheet).toBeVisible();
    await expect(tab).toHaveURL(`${BASE_URL}/s/${signup.slug}`);
    await sheet.getByLabel('Your name').fill('Pat Tester');
    await sheet.getByLabel('Email').fill(`pat+${Date.now()}@example.test`);
    await sheet.getByRole('button', { name: 'Confirm' }).click();
    await expect(tab.getByRole('heading', { name: "You're in." })).toBeVisible();
    await tab.getByRole('button', { name: 'Done' }).click();
    // Remembered there, as on any visit to the signup's page.
    await expect(tab.getByRole('link', { name: 'Edit or cancel' })).toBeVisible();
    // The page refreshed after the sign-up, and the address is still the
    // plain link, so copying it doesn't open a form.
    await expect(tab).toHaveURL(`${BASE_URL}/s/${signup.slug}`);
    // A reload doesn't open the form again.
    await tab.reload();
    await expect(tab.getByRole('heading', { name: 'Bake Sale' })).toBeVisible();
    await expect(tab.getByRole('dialog')).toHaveCount(0);
    await tab.close();

    // The frame never left the embed, and shows the new count once reloaded.
    expect(frameUrl()).toBe(`${BASE_URL}/s/${signup.slug}/embed`);
    await page.reload();
    await expect(row.getByText('4 left')).toBeVisible();
  });

  // OpenSignup has no lines of its own under a slot, so this puts one where
  // `SignupView` does, in the style it gives a site's, to check the one thing
  // jsdom can't: which link gets the click. The row's covers the whole row.
  test('lets a link in a site’s own line under a slot take its own clicks', async ({ page }) => {
    const { frame } = await openHostPage(page, `/s/${seed.publicSlug}/embed`);
    const row = frame.locator('li').filter({ hasText: seed.openSlotLabel });
    await row
      .locator('p')
      .first()
      .evaluate((title, className) => {
        const line = document.createElement('div');
        line.className = className;
        line.innerHTML = 'Members only. <a href="/help" target="_blank">Join the club</a>';
        title.parentElement!.append(line);
      }, SITE_LINE);

    const clicked = async (click: Promise<void>) => {
      const [tab] = await Promise.all([page.waitForEvent('popup'), click]);
      await tab.waitForURL(/^http/);
      const { pathname } = new URL(tab.url());
      await tab.close();
      return pathname;
    };
    // `force`, so a covered link fails on where the click went, not on a wait
    // for it to be uncovered.
    const link = row.getByRole('link', { name: 'Join the club' });
    expect(await clicked(link.click({ force: true }))).toBe('/help');
    // The words around it are still the row's.
    const words = row.getByText('Members only.');
    expect(await clicked(words.click({ position: { x: 4, y: 8 }, force: true }))).toBe(
      `/s/${seed.publicSlug}`,
    );
  });

  test('opens the site’s name in a new tab too', async ({ page }) => {
    const { frame, frameUrl } = await openHostPage(page, `/s/${seed.publicSlug}/embed`);
    // The site's name, whatever this instance calls itself.
    const home = frame.locator('main a[href="/"]');
    await expect(home).toHaveAttribute('target', '_blank');
    await expect(home).toHaveAccessibleDescription('Opens in a new tab');
    const [homeTab] = await Promise.all([page.waitForEvent('popup'), home.click()]);
    await homeTab.close();
    expect(frameUrl()).toBe(`${BASE_URL}/s/${seed.publicSlug}/embed`);
  });

  test('fits a sidebar-wide frame without scrolling sideways', async ({ page }) => {
    const { frame } = await openHostPage(page, `/s/${seed.publicSlug}/embed`, {
      width: '300px',
    });
    const row = frame.locator('li').filter({ hasText: seed.openSlotLabel });
    await expect(row.getByRole('link', { name: /^Sign up for / })).toBeInViewport();
    const overflow = await frame
      .locator('html')
      .evaluate((html) => html.scrollWidth - html.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // A site editor's preview, such as WordPress's Custom HTML block, shows the
  // pasted code inside a sandboxed frame, whose origin is opaque. The embed
  // sends no frame-ancestors, because `frame-ancestors *` doesn't match an
  // opaque origin and the preview would say the site refused to connect.
  test('shows inside a site editor’s sandboxed preview', async ({ page }) => {
    const pagePath = `/page-${hostPages.size + 1}`;
    const pasted = `<iframe title="Sign-up sheet" src="${BASE_URL}/s/${seed.publicSlug}/embed"
      style="width:100%;height:600px;border:0"></iframe>`;
    hostPages.set(
      pagePath,
      `<!doctype html><html lang="en"><title>A website's editor</title>
        <iframe title="Preview" sandbox="allow-scripts allow-presentation"
          srcdoc="${pasted.replaceAll('"', '&quot;')}"
          style="width:100%;height:640px;border:0"></iframe></html>`,
    );
    await page.goto(`${hostOrigin}${pagePath}`);
    const frame = page
      .frameLocator('iframe[title="Preview"]')
      .frameLocator('iframe[title="Sign-up sheet"]');
    const row = frame.locator('li').filter({ hasText: seed.openSlotLabel });
    await expect(row.getByRole('link', { name: /^Sign up for / })).toBeVisible();
  });

  test('shows each state’s message, and no organizer extras', async ({ page, context }) => {
    const organizer = await createOrganizerIn(null, `embed-states-${test.info().project.name}`);
    await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
    const { open, draft } = organizer;

    // Signed in as its organizer, on the same site: the signup's own page
    // shows the strip, the embed never does.
    await page.goto(`/s/${open.slug}`);
    await expect(page.getByRole('navigation', { name: 'Organizer' })).toBeVisible();
    await page.goto(`/s/${open.slug}/embed`);
    await expect(page.getByRole('heading', { name: 'Bake Sale' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Organizer' })).toHaveCount(0);

    // A draft gets the visitor's message, even from its own organizer.
    await page.goto(`/s/${draft.slug}/embed`);
    await expect(page.getByRole('heading', { name: "This signup isn't ready yet" })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open your draft' })).toHaveCount(0);

    const close = await page.request.post(`/api/signups/${open.id}/close`);
    expect(close.ok(), await close.text()).toBe(true);
    await page.goto(`/s/${open.slug}/embed`);
    await expect(page.getByRole('heading', { name: 'Bake Sale' })).toBeVisible();
    await expect(page.getByRole('status').first()).toContainText('Closed');
    await expect(page.getByRole('link', { name: /^Sign up for / })).toHaveCount(0);
    await expect(page.getByText(HINT)).toHaveCount(0);

    const archive = await page.request.post(`/api/signups/${open.id}/archive`);
    expect(archive.ok(), await archive.text()).toBe(true);
    await page.goto(`/s/${open.slug}/embed`);
    await expect(page.getByText('This signup is no longer available')).toBeVisible();

    const unknown = await page.goto(`/s/no-such-signup-${Date.now()}/embed`);
    expect(unknown?.status()).toBe(404);
    await expect(page.getByText('Sorry, this signup is no longer available')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
  });
});

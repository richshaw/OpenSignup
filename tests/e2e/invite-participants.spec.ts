import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { and, eq, gte } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { loginAsSeededOrganizer } from './helpers/auth';
import { loadSeed } from './helpers/fixtures';
import { createDisposableSession } from './helpers/seed';

const seed = loadSeed();

/**
 * The line under Done on the sign-up sheet's "You're in." screen, followed
 * from start to draft: the ref it carries must reach New signup through
 * sign-in, or nobody can tell whether it brings anyone. The home page's own
 * view isn't recorded here: Playwright's browser says HeadlessChrome, which
 * the view tracker skips as a bot (`classifyUa`).
 */
test('a participant can follow the line under Done to New signup, which records where they came from', async ({
  page,
  context,
}) => {
  const started = new Date();
  await page.goto(`/s/${seed.publicSlug}`);
  const row = page.locator('li').filter({ hasText: seed.openSlotLabel });
  await row.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('Your name').fill('Pat Tester');
  // Unique per attempt, so a retry isn't refused as already signed up.
  await page.getByLabel('Email').fill(`pat+invite-${Date.now()}@example.test`);
  await page.getByRole('button', { name: 'Confirm' }).click();
  const youreIn = page.getByRole('heading', { name: "You're in." });
  await expect(youreIn).toBeVisible();

  const invite = page.getByRole('link', { name: 'Make a free signup' });
  await expect(invite.locator('xpath=..')).toHaveText(
    'Organizing something yourself? Make a free signup',
  );
  // Grey and small, so its contrast and its link's underline are checked.
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual(
    [],
  );
  const [home] = await Promise.all([context.waitForEvent('page'), invite.click()]);
  // A new tab, so this screen and the private link on it stay where they were.
  await expect(youreIn).toBeVisible();

  await home.waitForURL(/\/\?ref=dialog_done$/);
  const start = home.getByRole('link', { name: 'Start a signup' });
  await expect(start).toHaveAttribute('href', '/app/signups/new?ref=dialog_done');
  await start.click();
  // Signed out, so sign-in first, coming back to New signup, ref and all.
  await home.waitForURL(/\/login\?/);
  expect(new URL(home.url()).searchParams.get('callbackUrl')).toBe(
    '/app/signups/new?ref=dialog_done',
  );

  // Once signed in, the sign-in page goes on to that callback.
  await loginAsSeededOrganizer(context, {
    sessionToken: await createDisposableSession(seed.organizerId),
  });
  await home.reload();
  await home.waitForURL(/\/app\/signups\/new\?ref=dialog_done$/);

  // Written after the page is sent, so it may take a moment.
  await expect
    .poll(async () => {
      const rows = await getDb()
        .select({ payload: activity.payload })
        .from(activity)
        .where(
          and(
            eq(activity.eventType, 'signup.draft_started'),
            eq(activity.actorId, seed.organizerId),
            gte(activity.occurredAt, started),
          ),
        );
      return rows.map((r) => (r.payload as { ref?: string }).ref);
    })
    .toContain('dialog_done');
});

test('the home page drops a ref that is not on the list', async ({ page }) => {
  await page.goto('/?ref=newsletter');
  await expect(page.getByRole('link', { name: 'Start a signup' })).toHaveAttribute(
    'href',
    '/app/signups/new',
  );
});

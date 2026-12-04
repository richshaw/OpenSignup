/**
 * Walkthrough for the help article "Run a signup again"
 * (src/help/articles/run-a-signup-again.tsx). It follows the article's steps
 * by the same on-screen names, on a computer and on a phone, so a renamed or
 * moved control fails here and points at the article. With
 * HELP_SCREENSHOTS=1 (`pnpm help:screenshots`) the computer's run also
 * refreshes the article's pictures.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { UI } from '@/help/articles/run-a-signup-again.ui';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpElementShot } from '../helpers/help-shots';
import { createOrganizerIn } from '../helpers/organizer-language';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'run-a-signup-again';
const TITLE = 'Snack duty — Spring season';
const NEXT_TITLE = 'Snack duty — Autumn season';

/**
 * Signs in as an organizer of this test's own, who stores no language, so the
 * app is in English as it is for the seeded organizer. Making the signup and
 * its copy each count against the organizer's hourly limit on new signups (a
 * copy is a new signup), and the seeded organizer's is shared by the rest of
 * the suite. `device` keeps this file's two tests apart, and the project's
 * name Playwright's projects, since they run side by side.
 */
async function signInAsOwnOrganizer(context: BrowserContext, device: 'computer' | 'phone') {
  const organizer = await createOrganizerIn(
    null,
    `run-again-${device}-${test.info().project.name}`,
  );
  await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
}

interface StoredSlot {
  values: { what?: string; date?: string };
  capacity: number | null;
}

/**
 * The signup to copy, published: two Saturday slots a week apart, of two
 * spots each. A new signup starts with an empty slot, which goes, so the
 * copy has only these two.
 */
async function snackDuty(request: APIRequestContext) {
  const signup = await createPublishedSignup(request, {
    title: TITLE,
    slot: { values: { what: 'Fruit and water', date: '2030-04-06' }, capacity: 2 },
  });
  const slots = await slotsOf(request, signup.id);
  for (const empty of slots.filter((slot) => !slot.values.what)) {
    expect((await request.delete(`/api/slots/${empty.id}`)).ok()).toBe(true);
  }
  const added = await request.post(`/api/signups/${signup.id}/slots`, {
    data: { values: { what: 'Orange slices', date: '2030-04-13' }, capacity: 2 },
  });
  expect(added.ok()).toBe(true);
  const fruit = slots.find((slot) => slot.values.what === 'Fruit and water');
  if (!fruit) throw new Error('the signup should have its Fruit and water slot');
  return { ...signup, fruitId: fruit.id };
}

async function slotsOf(
  request: APIRequestContext,
  id: string,
): Promise<(StoredSlot & { id: string })[]> {
  const listed = await request.get(`/api/signups/${id}/slots`);
  expect(listed.ok()).toBe(true);
  return (await listed.json()).data;
}

/** A signup's slots as the article describes them: what, date and spots, in order. */
async function slotLines(request: APIRequestContext, id: string) {
  return (await slotsOf(request, id)).map((slot) => ({
    what: slot.values.what,
    date: slot.values.date,
    spots: slot.capacity,
  }));
}

async function stored(request: APIRequestContext, id: string) {
  const res = await request.get(`/api/signups/${id}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).data as { title: string; status: string; slug: string };
}

/**
 * "On the Your signups page, choose the signup you want to run again. Choose
 * the Settings tab." Returns the Run it again card.
 */
async function openRunItAgain(page: Page, id: string) {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
  // Found by where it goes rather than by its title, which a copy keeps.
  await page.locator(`a[href="/app/signups/${id}/build"]`).click();
  await page.waitForURL(new RegExp(`/app/signups/${id}/build$`));
  await page.getByRole('tab', { name: UI.settings, exact: true }).click();
  await page.waitForURL(new RegExp(`/app/signups/${id}/settings$`));
  const card = page.getByRole('region', { name: UI.runItAgain });
  await expect(card).toBeVisible();
  // "Near the bottom, above Delete this signup"
  const danger = page.getByRole('region', { name: UI.deleteThisSignup });
  const [cardBox, dangerBox] = await Promise.all([card.boundingBox(), danger.boundingBox()]);
  if (!cardBox || !dangerBox) throw new Error('both cards should be on the page');
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(dangerBox.y);
  return card;
}

/** "The copy opens on its Build tab, marked draft." Returns the copy's id. */
async function copyOpens(page: Page, from: string, title: string): Promise<string> {
  await page.waitForURL(/\/app\/signups\/[^/]+\/build$/);
  const id = new URL(page.url()).pathname.split('/')[3] ?? '';
  expect(id).not.toBe(from);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  // Build's name goes on with how many slots it has, for a screen reader.
  await expect(page.getByRole('tab', { name: new RegExp(`^${UI.build}`) })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page.getByText(UI.draft, { exact: true }).locator('visible=true').first(),
  ).toBeVisible();
  return id;
}

test.describe('help: run a signup again', () => {
  // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
  test.use({ deviceScaleFactor: 2 });

  test('the steps work as written', async ({ page, context, browser, isMobile }) => {
    test.skip(isMobile, 'the phone path is its own test below');
    await signInAsOwnOrganizer(context, 'computer');
    const signup = await snackDuty(page.request);
    const before = await slotLines(page.request, signup.id);

    // Sam signs up for the signup being copied, from a browser of their own.
    const participant = await browser.newContext();
    try {
      const committed = await participant.request.post(`/api/slots/${signup.fruitId}/commitments`, {
        // An address of its own, from the range kept for documentation (RFC
        // 5737), so this sign-up doesn't count against the per-IP limit the
        // other specs' sign-ups share.
        headers: { 'x-forwarded-for': '203.0.113.85' },
        data: { name: 'Sam Example', email: `sam+${Date.now()}@example.test`, quantity: 1 },
      });
      expect(committed.ok()).toBe(true);
    } finally {
      await participant.close();
    }

    const card = await openRunItAgain(page, signup.id);
    // "In New title, give the copy its own title. It starts with your
    // signup's title."
    const title = card.getByRole('textbox', { name: UI.title });
    await expect(title).toHaveValue(TITLE);
    await title.fill(NEXT_TITLE);
    // "In New first date, choose the day the copy starts. Under the box you
    // can see the day your dates start now." "To keep each slot on the same
    // day of the week, choose the same day of the week as your first date.
    // The line under the box names it." A Saturday, as the first slot is.
    const firstDate = card.getByLabel(UI.firstDate);
    await expect(firstDate).toHaveValue('');
    await expect(firstDate).toHaveAccessibleDescription(
      /first date (is|was) Sat, Apr 6, 2030\. .* pick a Saturday /,
    );
    await firstDate.fill('2030-09-07');
    if (process.env.HELP_SCREENSHOTS === '1') {
      // No focus ring on the date box in the picture, and at a phone's width:
      // most people read the article on a phone, where a computer-wide card
      // shrinks too small to read.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const computer = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await helpElementShot(page, SLUG, card, 'use-it-again');
      if (computer) await page.setViewportSize(computer);
    }
    await card.getByRole('button', { name: UI.makeACopy }).click();

    const copyId = await copyOpens(page, signup.id, NEXT_TITLE);
    // "The earliest date in your slots moves to the day you choose. Every
    // other date moves by the same number of days." The same slots, in the
    // same order, with the same spots.
    expect(await slotLines(page.request, copyId)).toEqual([
      { what: 'Fruit and water', date: '2030-09-07', spots: 2 },
      { what: 'Orange slices', date: '2030-09-14', spots: 2 },
    ]);
    // "Nobody else can see it yet." "The copy has a new link."
    const copy = await stored(page.request, copyId);
    expect(copy.status).toBe('draft');
    expect(copy.slug).not.toBe(signup.slug);
    const visitor = await browser.newPage();
    try {
      await visitor.goto(`/s/${copy.slug}`);
      await expect(visitor.getByRole('button', { name: /^Sign up for/ })).toHaveCount(0);
    } finally {
      await visitor.close();
    }
    // "Nobody signed up."
    await page.getByRole('tab', { name: /^Responses/ }).click();
    await expect(
      page.getByText('Nobody has signed up yet. People can sign up once you publish and share it.'),
    ).toBeVisible();

    // "The signup you copied doesn't change. It keeps its link, its people
    // and whether it's open or closed."
    const original = await stored(page.request, signup.id);
    expect(original).toMatchObject({ title: TITLE, status: 'open', slug: signup.slug });
    expect(await slotLines(page.request, signup.id)).toEqual(before);
    await page.goto(`/app/signups/${signup.id}/responses`);
    await expect(page.getByRole('row').filter({ hasText: 'Sam Example' })).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('Run it again is on the Settings tab, and a blank first date keeps the dates', async ({
      page,
      context,
    }) => {
      await signInAsOwnOrganizer(context, 'phone');
      const signup = await snackDuty(page.request);
      const before = await slotLines(page.request, signup.id);

      const card = await openRunItAgain(page, signup.id);
      await expect(card.getByRole('textbox', { name: UI.title })).toHaveValue(TITLE);
      // "To keep the dates as they are, leave it blank."
      await expect(card.getByLabel(UI.firstDate)).toHaveValue('');
      await card.getByRole('button', { name: UI.makeACopy }).click();

      const copyId = await copyOpens(page, signup.id, TITLE);
      expect(await slotLines(page.request, copyId)).toEqual(before);
    });
  });
});

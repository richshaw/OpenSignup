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
const DESCRIPTION = 'Bring snacks to the field by 8:45. First game Saturday 6 April.';
const NEXT_DESCRIPTION = 'Bring snacks to the field by 8:45. First game Saturday 7 September.';

/**
 * Signs in as an organizer of this test's own, who stores no language, so the
 * app is in English as it is for the seeded organizer. Making a signup and a
 * copy each count against the organizer's hourly limit on new signups (a copy
 * is a new signup), and the seeded organizer's is shared by the rest of the
 * suite. Each test passes a `key` of its own, and the project's name is added
 * because Playwright's projects run side by side.
 */
async function signInAsOwnOrganizer(context: BrowserContext, key: string) {
  const organizer = await createOrganizerIn(null, `run-again-${key}-${test.info().project.name}`);
  await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
}

interface StoredSlot {
  values: { what?: string; date?: string };
  capacity: number | null;
}

/**
 * The signup to copy, published: two Saturday slots a week apart, of two
 * spots each, in 2030 unless `dates` says otherwise, and a description that
 * names the first. A new signup starts with an empty slot, which goes, so the
 * copy has only these two, and every slot has a date.
 */
async function snackDuty(
  request: APIRequestContext,
  dates: readonly [string, string] = ['2030-04-06', '2030-04-13'],
) {
  const signup = await createPublishedSignup(request, {
    title: TITLE,
    description: DESCRIPTION,
    slot: { values: { what: 'Fruit and water', date: dates[0] }, capacity: 2 },
  });
  const slots = await slotsOf(request, signup.id);
  for (const empty of slots.filter((slot) => !slot.values.what)) {
    expect((await request.delete(`/api/slots/${empty.id}`)).ok()).toBe(true);
  }
  const added = await request.post(`/api/signups/${signup.id}/slots`, {
    data: { values: { what: 'Orange slices', date: dates[1] }, capacity: 2 },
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
  return (await res.json()).data as {
    title: string;
    description: string;
    status: string;
    slug: string;
  };
}

async function close(request: APIRequestContext, id: string) {
  const closed = await request.post(`/api/signups/${id}/close`);
  expect(closed.ok(), await closed.text()).toBe(true);
}

/** A signup's row on Your signups, found by where its link goes. */
async function rowOnYourSignups(page: Page, id: string) {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
  return page
    .getByRole('listitem')
    .filter({ has: page.locator(`a[href="/app/signups/${id}/build"]`) });
}

/**
 * "It takes you straight to Run it again on the Settings tab, so you can
 * start at step 3": the card, with its New title box ready to type in.
 * Returns the card.
 */
async function startsAtTitle(page: Page, id: string, via: string) {
  await page.waitForURL(
    (url) =>
      url.pathname === `/app/signups/${id}/settings` &&
      url.searchParams.get('via') === via &&
      url.hash === '#use-again',
  );
  const card = page.getByRole('region', { name: UI.runItAgain });
  await expect(card).toBeVisible();
  const title = card.getByRole('textbox', { name: UI.title });
  await expect(title).toHaveValue(TITLE);
  await expect(title).toBeFocused();
  return card;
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
    // "The Description box starts with your signup's description. ... change
    // any dates or details that will be different next time."
    const description = card.getByRole('textbox', { name: UI.description });
    await expect(description).toHaveValue(DESCRIPTION);
    await description.fill(NEXT_DESCRIPTION);
    // "In New first date, choose the day the copy starts. It can be today or
    // a later day. Under the box you can see the day your dates start now."
    // "To keep each slot on the same day of the week, choose the same day of
    // the week as your first date. The line under the box names it."
    const firstDate = card.getByLabel(UI.firstDate);
    await expect(firstDate).toHaveValue('');
    await expect(firstDate).toHaveAccessibleDescription(
      /first date (is|was) Sat, Apr 6, 2030\. .* pick a Saturday /,
    );
    // A Saturday, as the first slot is.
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

    // "If you choose a day that has passed, no copy is made. A message under
    // the box asks for today or a later day. Change the date and choose Make
    // a copy again." A year typed wrong: 2020 for 2030. Only the date needs
    // changing: what was typed in the other boxes is still there.
    await firstDate.fill('2020-09-05');
    await card.getByRole('button', { name: UI.makeACopy }).click();
    await page.waitForURL(/copyReason=first_date_passed/);
    const passed = firstDate.locator('..').getByRole('alert');
    await expect(passed).toHaveText('That day has passed. Choose today or a later day.');
    await expect(firstDate).toHaveValue('2020-09-05');
    await expect(title).toHaveValue(NEXT_TITLE);
    await expect(description).toHaveValue(NEXT_DESCRIPTION);
    // Still on this signup's Settings tab: no copy opened.
    expect(new URL(page.url()).pathname).toBe(`/app/signups/${signup.id}/settings`);
    await firstDate.fill('2030-09-07');
    await card.getByRole('button', { name: UI.makeACopy }).click();

    const copyId = await copyOpens(page, signup.id, NEXT_TITLE);
    // "The earliest date in your slots moves to the day you choose. Every
    // other date moves by the same number of days." The same slots, in the
    // same order, with the same spots.
    expect(await slotLines(page.request, copyId)).toEqual([
      { what: 'Fruit and water', date: '2030-09-07', spots: 2 },
      { what: 'Orange slices', date: '2030-09-14', spots: 2 },
    ]);
    // "Nobody else can see it yet." "The copy has a new link." "The
    // description you left in the Description box."
    const copy = await stored(page.request, copyId);
    expect(copy.status).toBe('draft');
    expect(copy.description).toBe(NEXT_DESCRIPTION);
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
    expect(original).toMatchObject({
      title: TITLE,
      description: DESCRIPTION,
      status: 'open',
      slug: signup.slug,
    });
    expect(await slotLines(page.request, signup.id)).toEqual(before);
    await page.goto(`/app/signups/${signup.id}/responses`);
    await expect(page.getByRole('row').filter({ hasText: 'Sam Example' })).toBeVisible();
  });

  test('Run it again is there once your signup is over', async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'the phone path is its own test below');
    await signInAsOwnOrganizer(context, 'over');
    const signup = await snackDuty(page.request);

    // Open, with its slots still to come: not yet.
    let row = await rowOnYourSignups(page, signup.id);
    await expect(row).toBeVisible();
    await expect(row.getByRole('link', { name: UI.runItAgainLink })).toHaveCount(0);
    await page.goto(`/app/signups/${signup.id}/build`);
    await expect(
      page.getByRole('link', { name: UI.preview }).locator('visible=true'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: UI.runItAgainLink })).toHaveCount(0);

    // "When your signup is closed, you'll see Run it again." "On the Your
    // signups page, it's under your signup."
    await close(page.request, signup.id);
    row = await rowOnYourSignups(page, signup.id);
    const fromList = row.getByRole('link', { name: UI.runItAgainLink });
    await expect(fromList).toBeVisible();
    const title = row.getByText(TITLE, { exact: true });
    const [titleBox, linkBox] = await Promise.all([title.boundingBox(), fromList.boundingBox()]);
    if (!titleBox || !linkBox) throw new Error('the title and Run it again should be on screen');
    expect(linkBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
    if (process.env.HELP_SCREENSHOTS === '1') {
      // At a phone's width, as most people read the article. Every run makes
      // a signup with this title, so its address gets a number on the end:
      // the picture shows the first one's.
      const computer = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await row
        .getByText(`/s/${signup.slug}`, { exact: true })
        .evaluate((el) => (el.textContent = '/s/snack-duty-spring-season'));
      await helpElementShot(page, SLUG, row, 'run-it-again');
      if (computer) await page.setViewportSize(computer);
    }
    await fromList.click();
    await startsAtTitle(page, signup.id, 'list');

    // "On your signup's page, it's at the top, before Preview."
    await page.goto(`/app/signups/${signup.id}/build`);
    const fromHeader = page.getByRole('link', { name: UI.runItAgainLink }).locator('visible=true');
    const preview = page.getByRole('link', { name: UI.preview }).locator('visible=true');
    await expect(fromHeader).toBeVisible();
    const [headerBox, previewBox] = await Promise.all([
      fromHeader.boundingBox(),
      preview.boundingBox(),
    ]);
    if (!headerBox || !previewBox) throw new Error('Run it again and Preview should be on screen');
    const gap = previewBox.x - (headerBox.x + headerBox.width);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(16);
    expect(headerBox.y).toBeLessThan(150);
    await fromHeader.click();
    await startsAtTitle(page, signup.id, 'header');
    // It's at the top of every tab, the Settings tab itself too: chosen
    // there, the New title box still takes the focus.
    await page.getByRole('tab', { name: UI.settings, exact: true }).click();
    await page.waitForURL(new RegExp(`/app/signups/${signup.id}/settings$`));
    await expect(
      page.getByRole('region', { name: UI.runItAgain }).getByRole('textbox', { name: UI.title }),
    ).not.toBeFocused();
    await fromHeader.click();
    const card = await startsAtTitle(page, signup.id, 'header');
    // "...so you can start at step 3": type the title, and make the copy.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(NEXT_TITLE);
    await card.getByRole('button', { name: UI.makeACopy }).click();
    await copyOpens(page, signup.id, NEXT_TITLE);

    // "If every slot has a date, you'll also see it a day after the last
    // slot, even if you never close your signup."
    const over = await snackDuty(page.request, ['2020-04-04', '2020-04-11']);
    expect((await stored(page.request, over.id)).status).toBe('open');
    row = await rowOnYourSignups(page, over.id);
    await expect(row.getByRole('link', { name: UI.runItAgainLink })).toBeVisible();

    // "You'll see it too once an AI assistant has archived your signup, or
    // once a closing time it gave your signup has passed." Both through the
    // API, as an assistant would, on signups whose slots are still to come.
    const archived = await snackDuty(page.request);
    const archive = await page.request.post(`/api/signups/${archived.id}/archive`);
    expect(archive.ok(), await archive.text()).toBe(true);
    row = await rowOnYourSignups(page, archived.id);
    await expect(row.getByRole('link', { name: UI.runItAgainLink })).toBeVisible();
    const pastClosing = await snackDuty(page.request);
    const closesAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const timed = await page.request.patch(`/api/signups/${pastClosing.id}`, {
      data: { closesAt },
    });
    expect(timed.ok(), await timed.text()).toBe(true);
    expect((await stored(page.request, pastClosing.id)).status).toBe('open');
    row = await rowOnYourSignups(page, pastClosing.id);
    await expect(row.getByRole('link', { name: UI.runItAgainLink })).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('Run it again is behind the three dots once your signup is over', async ({
      page,
      context,
    }) => {
      await signInAsOwnOrganizer(context, 'over-phone');
      const signup = await snackDuty(page.request);
      await close(page.request, signup.id);

      // "On a phone, choose the three dots next to your signup's title first."
      await page.goto(`/app/signups/${signup.id}/build`);
      await page.getByRole('button', { name: UI.moreActions }).click();
      const sheet = page.getByRole('dialog', { name: TITLE });
      await sheet.getByRole('link', { name: UI.runItAgainLink }).click();
      await expect(sheet).toBeHidden();
      await startsAtTitle(page, signup.id, 'menu');
    });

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
      // The Description box left as it started: the signup's own.
      expect((await stored(page.request, copyId)).description).toBe(DESCRIPTION);
    });
  });
});

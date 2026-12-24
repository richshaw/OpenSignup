import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { removeRefusal } from '@/app/(organizer)/app/(chrome)/signups/[id]/responses/remove-refusal';
import { cancelledPage } from '@/app/s/[slug]/cancelled-message';
import { getTestTranslator } from '@/i18n/testing/translator';
import { signInAsOwnOrganizer } from './helpers/own-organizer';

// The participant's cancelled page, in English, from the catalog.
const CANCELLED_PAGE = cancelledPage(getTestTranslator('participant.cancelledPage'));

// What Remove says when it's refused, in English, from the catalog.
const REMOVE_REFUSED = removeRefusal(
  { code: 'not_found' },
  {
    responses: getTestTranslator('organizer.responses'),
    errors: getTestTranslator('organizer.errors'),
  },
);

/** Each row's Remove is named for its person and slot. */
const REMOVE_SAM = 'Remove Sam Example from Fruit and water';
const QUESTION =
  'Remove Sam Example from Fruit and water? Their spot opens up for someone else. ' +
  "They won't get an email about it.";

/**
 * A fresh published signup per test, with one single-spot slot: the test owns
 * its state, and the slot offering "Sign up" again shows the spot came back.
 * Each test makes it as an organizer of its own (signInAsOwnOrganizer), since
 * a new signup counts against its organizer's hourly limit, and the seeded
 * organizer's is shared by the whole suite.
 */
async function createSignupWithSlot(page: Page) {
  const created = await page.request.post('/api/signups', {
    data: {
      title: `Remove flow ${Date.now()}`,
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    },
  });
  expect(created.ok()).toBe(true);
  const { id: signupId, slug } = (await created.json()).data as { id: string; slug: string };
  const added = await page.request.post(`/api/signups/${signupId}/slots`, {
    data: { capacity: 1, values: { what: 'Fruit and water' } },
  });
  expect(added.ok()).toBe(true);
  const slotId = (await added.json()).data.id as string;
  expect((await page.request.post(`/api/signups/${signupId}/publish`)).ok()).toBe(true);
  return { signupId, slug, slotId };
}

/**
 * The sign-ups here come from an address of their own, from the range kept for
 * documentation (RFC 5737). The per-IP limit on signing up allows 10 a minute,
 * and every other spec's sign-ups share one bucket, so together they ran over.
 */
const SIGN_UP_HEADERS = { 'x-forwarded-for': '203.0.113.77' };

/**
 * The notes test's sign-ups come from a second one: with them, this spec's
 * own sign-ups ran over 10 in a minute too.
 */
const NOTES_SIGN_UP_HEADERS = { 'x-forwarded-for': '203.0.113.78' };

/**
 * Signs Sam Example, or someone else, up for the slot, with a note if given,
 * and returns their edit link.
 */
async function signUp(
  request: APIRequestContext,
  slotId: string,
  name = 'Sam Example',
  { notes, headers = SIGN_UP_HEADERS }: { notes?: string; headers?: Record<string, string> } = {},
) {
  const email = `${name.split(' ')[0]?.toLowerCase()}+${Date.now()}@example.test`;
  const committed = await request.post(`/api/slots/${slotId}/commitments`, {
    headers,
    data: { name, email, quantity: 1, ...(notes ? { notes } : {}) },
  });
  expect(committed.ok()).toBe(true);
  return (await committed.json()).data.editUrl as string;
}

/**
 * Wholly inside the window and inside the table's scroll box, which clips
 * whatever it has scrolled out of sight.
 */
async function expectOnScreen(page: Page, target: Locator) {
  const box = await target.boundingBox();
  const frame = await page.locator('table').locator('..').boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  if (!box || !frame) throw new Error('not on the page');
  expect(box.x).toBeGreaterThanOrEqual(Math.max(0, frame.x));
  expect(box.x + box.width).toBeLessThanOrEqual(Math.min(width, frame.x + frame.width));
}

/** Wholly inside the window, with at least `margin` pixels clear on each side. */
async function expectInWindow(page: Page, target: Locator, margin: number) {
  const box = await target.boundingBox();
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  if (!box) throw new Error('not on the page');
  expect(box.x).toBeGreaterThanOrEqual(margin);
  expect(box.y).toBeGreaterThanOrEqual(margin);
  expect(box.x + box.width).toBeLessThanOrEqual(width - margin);
  expect(box.y + box.height).toBeLessThanOrEqual(height - margin);
}

/** Tall enough for a thumb: 44px, the usual smallest touch target. */
async function expectTouchSize(target: Locator) {
  expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
}

/** Nothing sits on top of it: the point at its centre hits it, or something in it. */
async function expectUncovered(target: Locator) {
  const hit = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && el.contains(top);
  });
  expect(hit).toBe(true);
}

test.describe('Responses tab', () => {
  test('organizer removes one person and their spot opens up', async ({
    page,
    context,
    browser,
  }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slug, slotId } = await createSignupWithSlot(page);

    // The participant signs up from a browser of their own, which keeps the
    // cookie that marks their sign-up on the public page.
    const participant = await browser.newContext();
    try {
      const visitor = await participant.newPage();
      const editUrl = await signUp(visitor.request, slotId);

      await visitor.goto(`/s/${slug}`);
      const slotRow = visitor.locator('li').filter({ hasText: 'Fruit and water' });
      // Theirs: Edit in place of Sign up, and the banner.
      await expect(slotRow.getByRole('link', { name: 'Edit' })).toBeVisible();
      await expect(slotRow.getByRole('button', { name: 'Sign up' })).toHaveCount(0);
      await expect(visitor.getByText("You're signed up")).toBeVisible();
      // Their edit page stays open in another tab while they are removed.
      const form = await participant.newPage();
      await form.goto(editUrl);
      await expect(form.getByRole('heading', { name: 'Your spot' })).toBeVisible();

      await page.goto(`/app/signups/${signupId}/responses`);
      await expect(page.getByRole('tab', { name: 'Responses 1' })).toBeVisible();
      const row = page.getByRole('row').filter({ hasText: 'Sam Example' });
      const remove = row.getByRole('button', { name: REMOVE_SAM, exact: true });
      await remove.click();
      const confirm = page.getByRole('alertdialog', { name: 'Confirm removal' });
      await expect(confirm).toContainText(QUESTION);
      await expect(confirm).toHaveAccessibleDescription(QUESTION);
      await expect(confirm.getByRole('button', { name: 'Keep' })).toBeFocused();
      // Keep changes nothing, and hands focus back to Remove.
      await confirm.getByRole('button', { name: 'Keep' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(row.getByRole('cell', { name: 'confirmed' })).toBeVisible();
      await expect(remove).toBeFocused();
      // So does Escape.
      await page.keyboard.press('Enter');
      await expect(confirm).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(remove).toBeFocused();

      await remove.click();
      await confirm.getByRole('button', { name: 'Yes, remove' }).click();
      // Removed, not "cancelled", which is what they would do themselves.
      const status = row.getByRole('cell', { name: 'removed', exact: true });
      await expect(status).toBeVisible();
      await expect(remove).toHaveCount(0);
      // The button is gone; focus stays in the row, on what happened.
      await expect(status).toBeFocused();
      // The tab counts only the people still signed up.
      await expect(page.getByRole('tab', { name: 'Responses 0' })).toBeVisible();
      // So does the line above the table, which says where they went.
      await expect(page.getByText('0 sign-ups · 1 removed')).toBeVisible();

      // The spot is free again, and their page no longer says it is theirs.
      await visitor.reload();
      await expect(slotRow.getByRole('button', { name: 'Sign up' })).toBeVisible();
      await expect(slotRow.getByRole('link', { name: 'Edit' })).toHaveCount(0);
      await expect(visitor.getByText("You're signed up")).toHaveCount(0);

      // Their edit link says the organizer took them off which slot, and does
      // not invite them to sign up again.
      await visitor.goto(editUrl);
      await expect(
        visitor.getByRole('heading', { name: CANCELLED_PAGE.removed.title }),
      ).toBeVisible();
      await expect(visitor.getByText('Fruit and water', { exact: true })).toBeVisible();
      await expect(visitor.getByText(CANCELLED_PAGE.removed.body)).toBeVisible();
      await expect(visitor.getByText(/sign up again/)).toHaveCount(0);
      await expect(visitor.getByRole('link', { name: 'Back to the signup' })).toBeVisible();

      // A save from the page left open is refused, and it reloads to say so.
      await form.getByLabel('Notes (optional)').fill('Bringing cups');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form.getByRole('heading', { name: CANCELLED_PAGE.removed.title })).toBeVisible();
      await expect(form.getByLabel('Notes (optional)')).toHaveCount(0);
    } finally {
      await participant.close();
    }
  });

  test('the confirmation opens over the table, which keeps its size and place', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    await signUp(page.request, slotId);
    const added = await page.request.post(`/api/signups/${signupId}/slots`, {
      data: { capacity: 1, values: { what: 'Orange slices' } },
    });
    expect(added.ok()).toBe(true);
    await signUp(page.request, (await added.json()).data.id as string, 'Alex Example');

    await page.goto(`/app/signups/${signupId}/responses`);
    const remove = page.getByRole('button', { name: REMOVE_SAM, exact: true });
    const alexRemove = page.getByRole('button', {
      name: 'Remove Alex Example from Orange slices',
      exact: true,
    });
    await expect(alexRemove).toBeVisible();
    const layout = () =>
      Promise.all([
        page.locator('table').boundingBox(),
        ...['Email', 'Slot', 'Status'].map((name) =>
          page.getByRole('columnheader', { name }).boundingBox(),
        ),
      ]);
    const before = await layout();

    await remove.click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm removal' });
    await expect(confirm).toContainText(QUESTION);
    await expect(confirm).toHaveAccessibleDescription(QUESTION);
    await expect(confirm.getByRole('button', { name: 'Keep' })).toBeFocused();
    // The table and its columns stay where they were.
    expect(await layout()).toEqual(before);
    // The rest of the page is out of reach: the point over Alex's Remove hits
    // the dialog's backdrop, not the button.
    const hit = await alexRemove.evaluate((button) => {
      const r = button.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { onButton: button.contains(top), inDialog: top?.closest('dialog')?.open === true };
    });
    expect(hit).toEqual({ onButton: false, inDialog: true });

    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(remove).toBeFocused();
  });

  test('Status says moved for the sign-up a move left behind', async ({ page, context }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    const added = await page.request.post(`/api/signups/${signupId}/slots`, {
      data: { capacity: 1, values: { what: 'Orange slices' } },
    });
    expect(added.ok()).toBe(true);
    const otherSlotId = (await added.json()).data.id as string;
    const committed = await page.request.post(`/api/slots/${slotId}/commitments`, {
      headers: SIGN_UP_HEADERS,
      data: { name: 'Sam Example', email: `sam+${Date.now()}@example.test`, quantity: 1 },
    });
    expect(committed.ok()).toBe(true);
    const { commitment, editToken } = (await committed.json()).data as {
      commitment: { id: string };
      editToken: string;
    };
    const moved = await page.request.patch(`/api/commitments/${commitment.id}?token=${editToken}`, {
      data: { swapToSlotId: otherSlotId },
    });
    expect(moved.ok()).toBe(true);

    await page.goto(`/app/signups/${signupId}/responses`);
    const rows = page.getByRole('row').filter({ hasText: 'Sam Example' });
    await expect(
      rows.filter({ hasText: 'Fruit and water' }).getByRole('cell', { name: 'moved', exact: true }),
    ).toBeVisible();
    await expect(
      rows
        .filter({ hasText: 'Orange slices' })
        .getByRole('cell', { name: 'confirmed', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Responses 1' })).toBeVisible();
    // The old half of a move isn't someone dropping out.
    await expect(page.getByText('1 sign-up', { exact: true })).toBeVisible();
  });

  test('Download CSV sits above the table, and only once someone has signed up', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    const download = page.getByRole('link', { name: 'Download CSV' });

    await page.goto(`/app/signups/${signupId}/responses`);
    await expect(page.getByText('Nobody has signed up yet.', { exact: false })).toBeVisible();
    await expect(download).toHaveCount(0);
    // The header no longer offers it, on any tab.
    await expect(page.getByRole('link', { name: 'Export', exact: true })).toHaveCount(0);

    await signUp(page.request, slotId);
    await page.reload();
    await expect(page.getByText('1 sign-up', { exact: true })).toBeVisible();
    await expect(download).toHaveAttribute('href', `/api/signups/${signupId}/export.csv`);
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    expect(file.suggestedFilename()).toMatch(/-responses\.csv$/);
  });

  test('Keep and Escape wait while a removal is in flight', async ({ page, context }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    await signUp(page.request, slotId);

    // Hold the server action's request until the test lets it go.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/app/signups/${signupId}/responses`, async (route) => {
      if (route.request().method() === 'POST') await released;
      await route.continue();
    });

    await page.goto(`/app/signups/${signupId}/responses`);
    const row = page.getByRole('row').filter({ hasText: 'Sam Example' });
    await row.getByRole('button', { name: REMOVE_SAM, exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm removal' });
    await confirm.getByRole('button', { name: 'Yes, remove' }).click();
    await expect(confirm.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    await expect(confirm.getByRole('button', { name: 'Keep' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeVisible();

    release();
    await expect(row.getByRole('cell', { name: 'removed', exact: true })).toBeFocused();
  });

  test('a refusal shows in the confirmation, and is gone when it opens again', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    await signUp(page.request, slotId);

    await page.goto(`/app/signups/${signupId}/responses`);
    const row = page.getByRole('row').filter({ hasText: 'Sam Example' });
    await row.getByRole('button', { name: REMOVE_SAM, exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm removal' });

    // The signup is deleted in another tab while the confirmation is open.
    const other = await context.newPage();
    await other.goto(`/app/signups/${signupId}/settings`);
    await other.getByRole('button', { name: 'Delete signup' }).click();
    await other.getByRole('button', { name: 'Yes, delete signup' }).click();
    await other.waitForURL(/\/app$/);
    await other.close();

    await confirm.getByRole('button', { name: 'Yes, remove' }).click();
    // In plain words, not the service's "commitment not found".
    await expect(confirm.getByRole('alert')).toHaveText(REMOVE_REFUSED);
    // Focus left the button while it was disabled; it comes back to Keep, so
    // Escape still closes the confirmation.
    await expect(confirm.getByRole('button', { name: 'Keep' })).toBeFocused();
    await page.keyboard.press('Escape');
    const remove = row.getByRole('button', { name: REMOVE_SAM, exact: true });
    await expect(remove).toBeFocused();
    await remove.click();
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole('alert')).toHaveCount(0);
  });

  test('fits a phone screen: each person is a card, and nothing scrolls sideways', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    await page.setViewportSize({ width: 390, height: 844 });
    const { signupId, slotId } = await createSignupWithSlot(page);
    await signUp(page.request, slotId);
    // Someone to take off, on a slot whose name is too long for one line
    // beside the Remove button.
    const added = await page.request.post(`/api/signups/${signupId}/slots`, {
      data: { capacity: 1, values: { what: 'Orange slices, water and a first aid kit' } },
    });
    expect(added.ok()).toBe(true);
    await signUp(page.request, (await added.json()).data.id as string, 'Alex Example');

    await page.goto(`/app/signups/${signupId}/responses`);
    const sam = page.getByRole('row').filter({ hasText: 'Sam Example' });
    const alex = page.getByRole('row').filter({ hasText: 'Alex Example' });
    await expect(sam).toBeVisible();
    // Download CSV gets a row of its own, under the summary, thumb-sized.
    const download = page.getByRole('link', { name: 'Download CSV' });
    await expectTouchSize(download);
    const [line, button] = await Promise.all([
      page.getByText('2 sign-ups', { exact: true }).boundingBox(),
      download.boundingBox(),
    ]);
    if (!line || !button) throw new Error('not on the page');
    expect(button.y).toBeGreaterThanOrEqual(line.y + line.height);
    const fits = () =>
      page.evaluate(() => {
        const box = document.querySelector('table')?.parentElement;
        return (
          document.documentElement.scrollWidth <= window.innerWidth &&
          box !== null &&
          box !== undefined &&
          box.scrollWidth <= box.clientWidth
        );
      });
    expect(await fits()).toBe(true);

    // Each card shows the name with the status beside it, then the whole
    // slot, then Remove: all in view, none on top of another, Remove big
    // enough for a thumb.
    const removeAlex = alex.getByRole('button', {
      name: 'Remove Alex Example from Orange slices, water and a first aid kit',
      exact: true,
    });
    const cards = [
      [
        sam,
        'Sam Example',
        'Fruit and water',
        sam.getByRole('button', { name: REMOVE_SAM, exact: true }),
      ],
      [alex, 'Alex Example', 'Orange slices, water and a first aid kit', removeAlex],
    ] as const;
    for (const [row, name, slotName, remove] of cards) {
      const nameCell = row.getByRole('cell', { name, exact: true });
      const status = row.getByRole('cell', { name: 'confirmed', exact: true });
      // The slot's values, with no "What:" in front: the heading says Slot.
      const slot = row.getByRole('cell', { name: slotName, exact: true });
      for (const part of [nameCell, status, slot, remove]) {
        await expectOnScreen(page, part);
        await expectUncovered(part);
      }
      await expectTouchSize(remove);
      const [n, st, sl, r] = await Promise.all(
        [nameCell, status, slot, remove].map((l) => l.boundingBox()),
      );
      if (!n || !st || !sl || !r) throw new Error('not on the page');
      expect(st.x).toBeGreaterThan(n.x + n.width);
      expect(st.y).toBeLessThan(sl.y);
      expect(sl.y + sl.height).toBeLessThanOrEqual(r.y);
    }

    // The confirmation fits the screen with room to spare on each side, and
    // its buttons are as easy to hit.
    await removeAlex.click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm removal' });
    await expectInWindow(page, confirm, 16);
    for (const name of ['Keep', 'Yes, remove']) {
      await expectInWindow(page, confirm.getByRole('button', { name }), 16);
      await expectTouchSize(confirm.getByRole('button', { name }));
    }
    await confirm.getByRole('button', { name: 'Yes, remove' }).click();

    // A card without Remove still says why: its status is in view.
    const removed = alex.getByRole('cell', { name: 'removed', exact: true });
    await expect(removed).toBeVisible();
    await expect(removeAlex).toHaveCount(0);
    await expectOnScreen(page, removed);
    await expectUncovered(removed);
    expect(await fits()).toBe(true);
  });

  test('notes get a column once someone writes one, and on a phone end the card', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    const { signupId, slotId } = await createSignupWithSlot(page);
    await signUp(page.request, slotId, 'Sam Example', { headers: NOTES_SIGN_UP_HEADERS });
    const columnHeader = page.getByRole('columnheader', { name: 'Notes', exact: true });
    await page.goto(`/app/signups/${signupId}/responses`);
    await expect(page.getByText('1 sign-up', { exact: true })).toBeVisible();
    await expect(columnHeader).toHaveCount(0);

    // A note long enough to wrap, and someone who wrote none.
    const note =
      'Chocolate brownies, about two dozen. They contain eggs, milk and wheat, and ' +
      'are made in a kitchen that also handles peanuts.';
    const added = await page.request.post(`/api/signups/${signupId}/slots`, {
      data: { capacity: 2, values: { what: 'Dessert' } },
    });
    expect(added.ok()).toBe(true);
    const dessert = (await added.json()).data.id as string;
    await signUp(page.request, dessert, 'Alex Example', {
      notes: note,
      headers: NOTES_SIGN_UP_HEADERS,
    });
    await page.reload();
    await expect(columnHeader).toBeVisible();
    const alex = page.getByRole('row').filter({ hasText: 'Alex Example' });
    const sam = page.getByRole('row').filter({ hasText: 'Sam Example' });
    const alexNote = alex.getByRole('cell', { name: note, exact: true });
    await expect(alexNote).toBeVisible();
    await expectOnScreen(page, alexNote);
    // Sam's is there, empty, so the columns line up.
    await expect(sam.getByRole('cell')).toHaveCount(await alex.getByRole('cell').count());

    // On a phone the note ends Alex's card, under its own heading, and wraps
    // rather than pushing the card wider than the screen. Sam's card has none.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(alexNote).toBeVisible();
    await expect(alexNote.getByText('Notes', { exact: true })).toBeVisible();
    await expectOnScreen(page, alexNote);
    const [slot, email, noteBox] = await Promise.all([
      alex.getByRole('cell', { name: 'Dessert', exact: true }).boundingBox(),
      alex.getByRole('cell', { name: /@example\.test$/ }).boundingBox(),
      alexNote.boundingBox(),
    ]);
    if (!slot || !email || !noteBox) throw new Error('not on the page');
    expect(noteBox.y).toBeGreaterThanOrEqual(slot.y + slot.height);
    expect(noteBox.y).toBeGreaterThanOrEqual(email.y + email.height);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expect(sam.getByText('Notes', { exact: true })).toHaveCount(0);
  });

  test('on a phone, a closed signup’s ⋯ holds Reopen signup, and an archived one’s only its links', async ({
    page,
    context,
  }) => {
    await signInAsOwnOrganizer(context);
    await page.setViewportSize({ width: 390, height: 844 });
    const { signupId } = await createSignupWithSlot(page);
    await page.goto(`/app/signups/${signupId}/responses`);
    const more = page.getByRole('button', { name: 'More actions' });
    await expect(more).toBeVisible();
    expect((await page.request.post(`/api/signups/${signupId}/close`)).ok()).toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await more.click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('link', { name: 'Preview' })).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'Run it again' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Reopen signup' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Close signup' })).toHaveCount(0);

    // Archived, nothing can change its status, but Preview and Run it again
    // still go somewhere.
    expect((await page.request.post(`/api/signups/${signupId}/archive`)).ok()).toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await more.click();
    await expect(sheet.getByRole('link', { name: 'Preview' })).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'Run it again' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Reopen signup' })).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Close signup' })).toHaveCount(0);
  });
});

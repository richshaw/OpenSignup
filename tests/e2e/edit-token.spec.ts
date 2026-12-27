import { expect, test, type Locator, type Page } from '@playwright/test';
import { cancelledPage } from '@/app/s/[slug]/cancelled-message';
import { BEFORE_CANCEL } from '@/app/s/[slug]/c/[id]/before-cancel';
import { gonePage } from '@/app/s/[slug]/gone-message';
import { getTestTranslator } from '@/i18n/testing/translator';
import { loginAsSeededOrganizer } from './helpers/auth';
import { loadSeed } from './helpers/fixtures';

const seed = loadSeed();
// The pages' English, from the catalog.
const GONE_PAGE = gonePage(getTestTranslator('participant.gonePage'));
const CANCELLED_PAGE = cancelledPage(getTestTranslator('participant.cancelledPage'));

/**
 * A fresh published signup with these slots, made as the seeded organizer, so
 * a test can move, cancel and close without touching anyone else's state.
 */
async function freshSignup(page: Page, title: string, slotNames: string[]) {
  await loginAsSeededOrganizer(page.context());
  const created = await page.request.post('/api/signups', {
    data: {
      title: `${title} ${Date.now()}`,
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    },
  });
  expect(created.ok()).toBe(true);
  const { id, slug } = (await created.json()).data as { id: string; slug: string };
  const slotIds: string[] = [];
  for (const what of slotNames) {
    const added = await page.request.post(`/api/signups/${id}/slots`, {
      data: { capacity: 5, values: { what } },
    });
    expect(added.ok()).toBe(true);
    slotIds.push((await added.json()).data.id as string);
  }
  expect((await page.request.post(`/api/signups/${id}/publish`)).ok()).toBe(true);
  return { id, slug, slotIds };
}

/** Signs up on a slot through the API, as the sign-up dialog does. */
async function signUp(page: Page, slotId: string, name = 'Pat Example') {
  const created = await page.request.post(`/api/slots/${slotId}/commitments`, {
    data: { name, email: `pat+${Date.now()}@example.test`, quantity: 1 },
  });
  expect(created.ok()).toBe(true);
  const { commitment, editToken, editUrl } = (await created.json()).data as {
    commitment: { id: string };
    editToken: string;
    editUrl: string;
  };
  return {
    id: commitment.id,
    api: `/api/commitments/${commitment.id}?token=${editToken}`,
    editUrl,
  };
}

test.describe('several sign-ups on one slot from one browser', () => {
  // An address of their own: sign-ups are limited per address, and these would
  // use up what the other specs have.
  test.use({ extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.87' } });

  test('each can be opened and cancelled, and a long name stays in the page', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const { slug, slotIds } = await freshSignup(page, 'Two from one phone', ['Morning tour']);
    const longName = 'Robin'.repeat(16);
    const older = await signUp(page, slotIds[0]!, longName);
    const newer = await signUp(page, slotIds[0]!);

    // The row opens the newest, whose page links the other.
    await page.goto(`/s/${slug}`);
    await page.getByRole('link', { name: /^Edit your spot for/ }).click();
    await page.waitForURL(`**/c/${newer.id}?*`);
    await expect(
      page.getByText('This is number 2 of your 2 sign-ups for this slot.'),
    ).toBeVisible();
    const other = page.getByRole('link', { name: `Number 1: ${longName}, 1 spot` });
    const box = (await other.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.height).toBeGreaterThanOrEqual(44);

    await other.click();
    await page.waitForURL(`**/c/${older.id}?*`);
    await expect(page.getByLabel('Your name')).toHaveValue(longName);
    await page.getByRole('button', { name: 'Cancel signup' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();

    await page.goto(newer.editUrl);
    await expect(page.getByLabel('Your name')).toHaveValue('Pat Example');
    await expect(page.getByText(/sign-ups for this slot/)).toHaveCount(0);
  });

  test('the address for another opens the form, which this site still refuses', async ({
    page,
  }) => {
    const { slug, slotIds } = await freshSignup(page, 'Another spot', ['Morning tour']);
    await signUp(page, slotIds[0]!);

    await page.goto(`/s/${slug}?slot=${slotIds[0]}&another=1`);
    const sheet = page.getByRole('dialog', { name: /^Sign up for/ });
    await expect(sheet.getByLabel('Your name')).toHaveValue('Pat Example');
    await expect(sheet.getByLabel('Email')).toHaveValue(/^pat\+/);
    await sheet.getByRole('button', { name: 'Confirm' }).click();
    await expect(sheet.getByRole('alert')).toContainText("You're already signed up for this slot.");
    await expect(page).toHaveURL(`/s/${slug}`);
  });
});

test.describe('token-gated commitment editing', () => {
  test('participant edits notes, cancels, then finds the link says so', async ({ page }) => {
    // Own state per attempt: commit via the API so projects and retries never
    // edit/cancel the same commitment twice.
    const name = 'Casey Editor';
    const created = await page.request.post(`/api/slots/${seed.editSlotId}/commitments`, {
      data: { name, email: `casey+${Date.now()}@example.test`, quantity: 1 },
    });
    expect(created.ok()).toBe(true);
    const editUrl = (await created.json()).data.editUrl as string;

    await page.goto(editUrl);
    await expect(page.getByRole('heading', { name: 'Your spot' })).toBeVisible();
    await expect(page.getByLabel('Your name')).toHaveValue(name);

    await page.getByLabel('Notes (optional)').fill('Bringing plates');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved.');

    // Two-step cancel: confirm dialog, then the page itself says it worked,
    // rather than leaving the sheet to say so (its banner may name another
    // sign-up this browser holds).
    await page.getByRole('button', { name: 'Cancel signup' }).click();
    await expect(page.getByRole('alertdialog', { name: 'Confirm cancellation' })).toBeVisible();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.open.body)).toBeVisible();
    await page.getByRole('link', { name: 'Back to the signup' }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${seed.editSlug}$`));

    // The link in the confirmation email never changes. Followed again, it
    // says the sign-up was cancelled instead of offering a form that fails.
    await page.goto(editUrl);
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.open.body)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to the signup' })).toHaveAttribute(
      'href',
      `/s/${seed.editSlug}`,
    );
    await expect(page.getByLabel('Your name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel signup' })).toHaveCount(0);

    // Only the right token learns that: a wrong one still gets the page a
    // live sign-up's wrong token gets.
    const wrong = await page.goto(editUrl.replace(/token=[^&]+/, 'token=invalid-token'));
    expect(wrong?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: GONE_PAGE.editLink.title })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.open.title)).toHaveCount(0);
  });

  // A site's own words (src/site/edit-page.tsx), which is null in the app these
  // tests run, so they are put where the form puts them, in the same element.
  test('a site’s long words by Cancel leave Save on their row, except on a phone', async ({
    page,
  }) => {
    const mine = await signUp(page, seed.editSlotId);
    await page.goto(mine.editUrl);
    const cancel = page.getByRole('button', { name: 'Cancel signup' });
    const save = page.getByRole('button', { name: 'Save' });
    const line = page.locator(`#${BEFORE_CANCEL.id}`);
    await cancel.evaluate((button, { id, className }) => {
      button.firstChild!.nodeValue = 'Cancel signup and give up my place on the course';
      const div = document.createElement('div');
      div.id = id;
      div.className = className;
      div.textContent = 'If you cancel, your place on the course goes to someone else.';
      button.after(div);
    }, BEFORE_CANCEL);

    /** Whether the two stand side by side, with neither over the other. */
    const shareRow = async (left: Locator, right: Locator) => {
      const [a, b] = [(await left.boundingBox())!, (await right.boundingBox())!];
      return a.x + a.width <= b.x && a.y < b.y + b.height && b.y < a.y + a.height;
    };
    for (const width of [640, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await shareRow(cancel, line)).toBe(true);
      expect(await shareRow(line, save)).toBe(true);
      expect((await line.boundingBox())!.width).toBeGreaterThan(100);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await shareRow(cancel, line)).toBe(false);
    expect(await shareRow(line, save)).toBe(false);
  });

  // Cancelled in another tab while this one was open: the save is refused,
  // and the page reloads as the cancelled page rather than leave a dead form.
  test('a save after a cancel elsewhere turns the page into the cancelled one', async ({
    page,
  }) => {
    const mine = await signUp(page, seed.editSlotId);
    await page.goto(mine.editUrl);
    await expect(page.getByRole('heading', { name: 'Your spot' })).toBeVisible();
    expect((await page.request.delete(mine.api)).ok()).toBe(true);

    await page.getByLabel('Notes (optional)').fill('Bringing cups');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();
    await expect(page.getByLabel('Notes (optional)')).toHaveCount(0);
    await expect(page.getByText('not active')).toHaveCount(0);
  });

  test('a moved sign-up’s old link leads to the sign-up it moved to', async ({ page }) => {
    const signup = await freshSignup(page, 'Move flow', ['Morning', 'Afternoon']);
    const first = await signUp(page, signup.slotIds[0]!);
    const move = await page.request.patch(first.api, {
      data: { swapToSlotId: signup.slotIds[1] },
    });
    expect(move.ok()).toBe(true);
    const movedTo = (await move.json()).data.id as string;

    // Still signed up, so not "cancelled", and nothing inviting a second sign-up.
    await page.goto(first.editUrl);
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.moved.title })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.moved.body)).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.open.title)).toHaveCount(0);
    await page.getByRole('link', { name: 'See your new spot' }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${signup.slug}/c/${movedTo}\\?token=`));
    await expect(page.getByRole('heading', { name: 'Your spot' })).toBeVisible();
    // Named for the slot it moved to, not the one the old link was for.
    await expect(page.getByText('Afternoon', { exact: true })).toBeVisible();
    await expect(page.getByText('Morning', { exact: true })).toHaveCount(0);

    // Once the sign-up it moved to is cancelled too, the old link says so,
    // and names the slot it moved to.
    await page.getByRole('button', { name: 'Cancel signup' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();
    await expect(page.getByText('Afternoon', { exact: true })).toBeVisible();
    await page.goto(first.editUrl);
    await expect(page.getByRole('heading', { name: CANCELLED_PAGE.open.title })).toBeVisible();
    await expect(page.getByText('Afternoon', { exact: true })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.open.body)).toBeVisible();
  });

  test('a cancelled sign-up’s link says why it can’t be taken again once closed', async ({
    page,
  }) => {
    const signup = await freshSignup(page, 'Closed after cancel', ['Morning', 'Afternoon']);
    const mine = await signUp(page, signup.slotIds[0]!);
    expect((await page.request.delete(mine.api)).ok()).toBe(true);

    // Only its slot closed: the signup's other slots still take sign-ups.
    const slotClosed = await page.request.patch(`/api/slots/${signup.slotIds[0]}`, {
      data: { status: 'closed' },
    });
    expect(slotClosed.ok()).toBe(true);
    await page.goto(mine.editUrl);
    await expect(
      page.getByRole('heading', { name: CANCELLED_PAGE.slotClosed.title }),
    ).toBeVisible();
    await expect(page.getByText('Morning', { exact: true })).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.slotClosed.body)).toBeVisible();
    await expect(page.getByText(/sign up again/)).toHaveCount(0);

    expect((await page.request.post(`/api/signups/${signup.id}/close`)).ok()).toBe(true);
    await page.goto(mine.editUrl);
    await expect(
      page.getByRole('heading', { name: CANCELLED_PAGE.signupClosed.title }),
    ).toBeVisible();
    await expect(page.getByText(CANCELLED_PAGE.signupClosed.body)).toBeVisible();
    await expect(page.getByText(/sign up again/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Back to the signup' })).toHaveAttribute(
      'href',
      `/s/${signup.slug}`,
    );
  });

  // The token alone finds the sign-up, so the slug in the link could be any
  // signup's. Left as it was, the back link would lead there.
  test('an edit link with another signup’s slug goes to its own', async ({ page }) => {
    const path = `c/${seed.editCommitmentId}?token=${seed.editToken}`;
    await page.goto(`/s/${seed.publicSlug}/${path}`);
    const url = new URL(page.url());
    expect(`${url.pathname}${url.search}`).toBe(`/s/${seed.editSlug}/${path}`);
    await expect(page.getByRole('heading', { name: 'Your spot' })).toBeVisible();
    await expect(page.getByRole('link', { name: '← Back to signup' })).toHaveAttribute(
      'href',
      `/s/${seed.editSlug}`,
    );
  });
});

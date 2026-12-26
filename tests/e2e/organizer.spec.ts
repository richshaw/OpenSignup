import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginAsSeededOrganizer } from './helpers/auth';
import { BASE_URL, loadSeed } from './helpers/fixtures';
import { expectInside, expectOneLine } from './helpers/label-fit';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { createClosedSignup, createDraft, createPublishedSignup } from './helpers/signups';

const seed = loadSeed();

// A test that makes signups of its own does it as an organizer of its own
// (signInAsOwnOrganizer): each new signup counts against its organizer's
// hourly limit, and the seeded organizer's is shared by the whole suite. A
// test that reads the seed's signups signs in as the seeded organizer.

test.describe('Your signups', () => {
  test('dashboard lists workspace signups', async ({ page, context }) => {
    await loginAsSeededOrganizer(context);
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'Your signups' })).toBeVisible();
    await expect(page.getByText(seed.publicTitle)).toBeVisible();
    await expect(page.getByText(seed.draftTitle)).toBeVisible();

    // A published row shows its address; a draft's would only say it isn't
    // ready, so it says who can see it instead.
    const published = page
      .locator(`a[href^="/app/signups/"]`, { hasText: seed.publicTitle })
      .first();
    await expect(published.getByText(`/s/${seed.publicSlug}`, { exact: true })).toBeVisible();
    const draft = page.locator(`a[href="/app/signups/${seed.draftSignupId}/build"]`);
    await expect(draft.getByText('Only you can see this draft', { exact: true })).toBeVisible();
    await expect(draft.getByText(/\/s\//)).toHaveCount(0);
  });
});

test.describe('organizer flow', () => {
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  test('organizer publishes a draft signup', async ({ page }) => {
    // Create a fresh draft via the API (session cookie carries auth) so the
    // test owns its state — projects and retries never compete over one draft.
    // Its slot says what it is, so Publish's check has nothing to stop.
    const { id: draftId } = await createDraft(page.request, {
      title: `Publish flow ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });

    await page.goto(`/app/signups/${draftId}/build`);
    // At the top on a computer, in the bar at the bottom on a phone: the one
    // on screen.
    await page.getByRole('button', { name: 'Publish and share', exact: true }).click();
    // It stays on the tab and opens the share panel, a sheet on a phone.
    await expect(page.getByRole('dialog', { name: 'Now send people the link' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/app/signups/${draftId}/build$`));
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Copy link' })).toBeVisible();
  });

  test("a renamed draft publishes at its new title's address", async ({ page }) => {
    const stamp = Date.now();
    const { id: draftId } = await createDraft(page.request, {
      title: `Bake sail ${stamp}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    const storedSlug = async () =>
      ((await (await page.request.get(`/api/signups/${draftId}`)).json()).data as { slug: string })
        .slug;
    const before = await storedSlug();

    await page.goto(`/app/signups/${draftId}/build`);
    await page.getByRole('button', { name: 'Signup title' }).click();
    await page.getByRole('textbox', { name: 'Signup title' }).fill(`Bake sale ${stamp}`);
    await page.getByRole('textbox', { name: 'Signup title' }).blur();
    await expect.poll(storedSlug).toMatch(new RegExp(`^bake-sale-${stamp}-[0-9a-z]{5}$`));
    const after = await storedSlug();
    expect(after).not.toBe(before);

    await page.getByRole('button', { name: 'Publish and share', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Now send people the link' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('textbox', { name: 'Public link' }).first()).toHaveValue(
      `${BASE_URL}/s/${after}`,
    );
  });

  test('Close signup asks first, and Not yet leaves the signup open', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const signup = await createPublishedSignup(page.request, {
      title: `Close flow ${Date.now()}`,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
    });
    const storedStatus = async () =>
      (await (await page.request.get(`/api/signups/${signup.id}`)).json()).data.status;
    const pill = (status: string) =>
      page.getByText(status, { exact: true }).locator('visible=true');
    const banner = page.getByText('Signup closed', { exact: true });

    await page.goto(`/app/signups/${signup.id}/build`);
    const more = page.getByRole('button', { name: 'More actions' });
    const panel = page.getByRole('dialog', { name: 'More actions' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await panel.getByRole('button', { name: 'Close signup' }).click();
    await expect(panel).toContainText(
      "Nobody has signed up yet. People can't sign up until you reopen it.",
    );
    const notYet = panel.getByRole('button', { name: 'Not yet' });
    await expect(notYet).toBeFocused();
    await notYet.click();
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();
    await expect(pill('open')).toBeVisible();
    await expect(banner).toHaveCount(0);
    expect(await storedStatus()).toBe('open');

    // Someone signs up meanwhile. The question counts them, though the page
    // hasn't reloaded.
    const slots = (await (await page.request.get(`/api/signups/${signup.id}/slots`)).json())
      .data as { id: string; values: { what?: string } }[];
    const juice = slots.find((slot) => slot.values.what === 'Juice');
    const signedUp = await page.request.post(`/api/slots/${juice?.id}/commitments`, {
      headers: { 'x-forwarded-for': '203.0.113.78' },
      data: { name: 'Sam Example', email: `sam+${Date.now()}@example.test`, quantity: 1 },
    });
    expect(signedUp.ok()).toBe(true);

    await more.click();
    await panel.getByRole('button', { name: 'Close signup' }).click();
    // The signup's empty first slot and Juice: 1 + 5 spots, 1 taken.
    await expect(panel).toContainText('5 of 6 spots are still open.');
    // Someone has signed up, so it says what happens to them.
    await expect(panel).toContainText('Everyone already signed up keeps their spot.');
    await panel.getByRole('button', { name: 'Close signup' }).click();
    await expect(pill('closed')).toBeVisible();
    await expect(banner).toBeVisible();
    await expect(
      page.getByText("People can't sign up now. Everyone already signed up keeps their spot."),
    ).toBeVisible();
    // It ends with a link to the help page on closing, in the same tab.
    const help = page.getByRole('link', { name: 'How closing and reopening work' });
    await expect(help).toHaveAttribute('href', '/help/close-or-reopen-a-signup');
    await expect(help).not.toHaveAttribute('target');
    expect(await storedStatus()).toBe('closed');
    // The ⋯ went with it, so focus is on the title, and a screen reader hears
    // what happened.
    await expect(more).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: "Closed. People can't sign up now." }),
    ).toHaveCount(1);

    // The box stays on the other tabs, and goes for good with its ✕, which
    // gives focus to the title. The header still says it's closed, and the
    // next page load shows no box.
    await page.getByRole('tab', { name: /^Settings/ }).click();
    await page.waitForURL(/\/settings$/);
    await expect(banner).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(pill('closed')).toBeVisible();
    await page.reload();
    await expect(pill('closed')).toBeVisible();
    await expect(banner).toHaveCount(0);
  });

  test('on a phone, Close signup asks first in the More actions sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const title = `Close on a phone ${Date.now()}`;
    const signup = await createPublishedSignup(page.request, {
      title,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
    });
    const storedStatus = async () =>
      (await (await page.request.get(`/api/signups/${signup.id}`)).json()).data.status;

    await page.goto(`/app/signups/${signup.id}/build`);
    const more = page.getByRole('button', { name: 'More actions' });
    const sheet = page.getByRole('dialog', { name: title });
    await more.click();
    await sheet.getByRole('button', { name: 'Close signup' }).click();
    await expect(
      sheet.getByRole('group', { name: /^Nobody has signed up yet\. People can't sign up/ }),
    ).toBeVisible();
    const notYet = sheet.getByRole('button', { name: 'Not yet' });
    await expect(notYet).toBeFocused();
    for (const name of ['Not yet', 'Close signup']) {
      const box = await sheet.getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await notYet.click();
    await expect(sheet).toBeHidden();
    expect(await storedStatus()).toBe('open');

    await more.click();
    await sheet.getByRole('button', { name: 'Close signup' }).click();
    await sheet.getByRole('button', { name: 'Close signup' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText('closed', { exact: true }).locator('visible=true')).toBeVisible();
    await expect(page.getByText('Signup closed', { exact: true })).toBeVisible();
    expect(await storedStatus()).toBe('closed');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

    // ⋯ stays, now with Reopen signup in place of Close's question. Reopened
    // from it, the signup is open again and the sheet shuts.
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(sheet.getByRole('button', { name: 'Not yet' })).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Close signup' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Reopen signup' }).click();
    await expect(page.getByText('open', { exact: true }).locator('visible=true')).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet).toBeHidden();
    expect(await storedStatus()).toBe('open');

    // Opened again, the sheet starts from its menu, not Close's question.
    await more.click();
    await expect(sheet.getByRole('link', { name: 'Preview' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Close signup' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Not yet' })).toHaveCount(0);
  });

  test('a signup closed some other way shows as closed, without the announcement or the box', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const signup = await createPublishedSignup(page.request, {
      title: `Closed elsewhere ${Date.now()}`,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
    });
    await page.goto(`/app/signups/${signup.id}/settings`);
    await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible();

    // As another tab or an AI assistant would, then a save on this page
    // brings the header up to date.
    expect((await page.request.post(`/api/signups/${signup.id}/close`)).ok()).toBe(true);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Reopen signup' })).toBeVisible();
    await expect(page.getByText('Signup closed', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: "Closed. People can't sign up now." }),
    ).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
  });

  test('Close, then Reopen, doesn’t put Reopen under the confirm’s button', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const signup = await createPublishedSignup(page.request, {
      title: `Close then reopen ${Date.now()}`,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
    });
    await page.goto(`/app/signups/${signup.id}/build`);
    const panel = page.getByRole('dialog', { name: 'More actions' });
    await page.getByRole('button', { name: 'More actions' }).click();
    await panel.getByRole('button', { name: 'Close signup' }).click();
    const confirm = panel.getByRole('group').getByRole('button', { name: 'Close signup' });
    await expect(confirm).toBeVisible();
    // Read before pressing it: the panel goes once the signup closes.
    const confirmBox = await confirm.boundingBox();
    await confirm.click();
    const reopen = page.getByRole('button', { name: 'Reopen signup' });
    await expect(reopen).toBeVisible();
    const reopenBox = await reopen.boundingBox();
    if (!confirmBox || !reopenBox) throw new Error('both buttons should have been on screen');

    // Reopen takes the header's row, at its right where Share and the ⋯
    // were, and the panel hung below the ⋯, so its red button was under the
    // header: a second click on it lands below Reopen, not on it.
    expect(reopenBox.y + reopenBox.height).toBeLessThanOrEqual(confirmBox.y);
    const overlap =
      reopenBox.x < confirmBox.x + confirmBox.width &&
      confirmBox.x < reopenBox.x + reopenBox.width &&
      reopenBox.y < confirmBox.y + confirmBox.height &&
      confirmBox.y < reopenBox.y + reopenBox.height;
    expect(overlap).toBe(false);
  });

  test('the slot editor takes no date before 1900', async ({ page }) => {
    // A fresh signup per run. createSignup applies the default template: fields
    // `what` (text) and `date`.
    const created = await page.request.post('/api/signups', {
      data: {
        title: `Date floor ${Date.now()}`,
        description: '',
        tags: [],
        visibility: 'unlisted',
        settings: {},
      },
    });
    expect(created.ok()).toBe(true);
    const signupId = (await created.json()).data.id as string;
    const added = await page.request.post(`/api/signups/${signupId}/slots`, {
      data: { capacity: 1, values: { what: 'Juice', date: '2030-04-06' } },
    });
    expect(added.ok()).toBe(true);
    const slotId = (await added.json()).data.id as string;

    async function storedDate() {
      const res = await page.request.get(`/api/signups/${signupId}/slots`);
      expect(res.ok()).toBe(true);
      const rows = (await res.json()).data as { id: string; values: { date?: string } }[];
      return rows.find((r) => r.id === slotId)?.values.date;
    }
    const slotSaved = () =>
      page.waitForResponse(
        (r) => r.request().method() === 'PATCH' && r.url().endsWith(`/api/slots/${slotId}`),
      );

    await page.goto(`/app/signups/${signupId}/build`);
    await page.getByRole('button', { name: /^Edit slot .*Juice.*taken$/ }).click();
    const date = page.getByLabel('Date value');
    // The picker starts where the services do.
    await expect(date).toHaveAttribute('min', '1900-01-01');

    // An earlier date is out of the picker's range, and the save says why it
    // was refused.
    let saved = slotSaved();
    await date.fill('1899-12-31');
    expect(await date.evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);
    expect((await saved).status()).toBe(400);
    await expect(page.getByText('Dates must be in 1900 or later.')).toBeVisible();
    expect(await storedDate()).toBe('2030-04-06');

    // The first day of 1900 is in range and saves.
    saved = slotSaved();
    await date.fill('1900-01-01');
    expect(await date.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(true);
    expect((await saved).ok()).toBe(true);
    expect(await storedDate()).toBe('1900-01-01');
  });

  test('the Settings tab makes the email optional, and required again', async ({
    page,
    browser,
  }) => {
    const signup = await createPublishedSignup(page.request, {
      title: `Email setting ${Date.now()}`,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
    });
    const storedRequireEmail = async () => {
      const res = await page.request.get(`/api/signups/${signup.id}`);
      return (await res.json()).data.settings.requireEmail as boolean;
    };
    // The public form in a fresh browser each time, as a participant sees it.
    const openForm = async () => {
      const visitor = await browser.newPage();
      await visitor.goto(`/s/${signup.slug}`);
      await visitor.getByRole('button', { name: /^Sign up for Juice/ }).click();
      await expect(visitor.getByLabel('Your name')).toBeVisible();
      return visitor;
    };

    const settings = `/app/signups/${signup.id}/settings`;
    await page.goto(settings);
    // The tab's settings are one form, with one Save and its Saved under them
    // all. The header has a live region of its own.
    const saved = page
      .locator('form')
      .filter({ has: page.getByRole('group', { name: 'Ask for an email address' }) })
      .getByRole('status');
    const required = page.getByRole('radio', { name: 'Required' });
    const optional = page.getByRole('radio', { name: 'Optional' });
    await expect(required).toBeChecked();
    // Only the line for the choice picked shows, and it follows the radio
    // before a save. Each radio is described by its own line.
    const requiredHelp = page.getByText('We email everyone their link');
    const optionalHelp = page.getByText('People can leave it blank.');
    await expect(requiredHelp).toBeVisible();
    await expect(optionalHelp).toBeHidden();
    await expect(required).toHaveAccessibleDescription(/We email everyone their link/);
    await expect(optional).toHaveAccessibleDescription(/People can leave it blank\./);

    await optional.check();
    await expect(optionalHelp).toBeVisible();
    await expect(requiredHelp).toBeHidden();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saved).toHaveText('Saved');
    expect(await storedRequireEmail()).toBe(false);
    await page.reload();
    await expect(optional).toBeChecked();

    let visitor = await openForm();
    await expect(visitor.getByLabel('Email (optional)')).toHaveJSProperty('required', false);
    await visitor.getByLabel('Your name').fill('Sam Example');
    await visitor.getByRole('button', { name: 'Confirm' }).click();
    await expect(visitor.getByRole('heading', { name: "You're in." })).toBeVisible();
    await visitor.close();

    await page.goto(settings);
    await required.check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(saved).toHaveText('Saved');
    expect(await storedRequireEmail()).toBe(true);
    await expect(required).toBeChecked();

    visitor = await openForm();
    await expect(visitor.getByLabel('Email', { exact: true })).toHaveJSProperty('required', true);
    await expect(visitor.getByLabel('Email (optional)')).toHaveCount(0);
    await visitor.close();
  });

  test('unauthenticated visitor is redirected to login', async ({ browser }) => {
    const anonContext = await browser.newContext();
    const page = await anonContext.newPage();
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login/);
    await anonContext.close();
  });
});

/**
 * Reopen signup on a closed signup's page: beside Preview on a computer, or
 * on a phone in the More actions sheet, which this opens.
 */
async function reopenSignup(page: Page, device: 'a computer' | 'a phone'): Promise<Locator> {
  if (device === 'a computer') return page.getByRole('button', { name: 'Reopen signup' });
  await page.getByRole('button', { name: 'More actions' }).click();
  return page.getByRole('dialog').getByRole('button', { name: 'Reopen signup' });
}

// Reopen signup, at a computer's size, beside Preview, and a phone's, in the
// ⋯ sheet.
for (const [device, viewport] of [
  ['a computer', { width: 1280, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test.describe(`Reopen signup on ${device}`, () => {
    test.use({ viewport });
    test.beforeEach(async ({ context }) => {
      await signInAsOwnOrganizer(context);
    });

    test('Reopen signup opens a closed signup again', async ({ page }) => {
      const signup = await createClosedSignup(page.request, {
        title: `Reopen flow ${Date.now()}`,
        slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
      });
      const storedStatus = async () =>
        (await (await page.request.get(`/api/signups/${signup.id}`)).json()).data.status;
      const pill = (status: string) =>
        page.getByText(status, { exact: true }).locator('visible=true');
      const banner = page.getByText('Signup closed', { exact: true });

      await page.goto(`/app/signups/${signup.id}/build`);
      await expect(pill('closed')).toBeVisible();
      // Closed before the page loaded, so no box: the header says it.
      await expect(banner).toHaveCount(0);
      const reopen = await reopenSignup(page, device);
      await expect(reopen).toBeVisible();
      if (device === 'a phone') {
        const box = await reopen.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      } else {
        // Beside Preview, where a draft has Publish and share.
        const preview = page.getByRole('link', { name: 'Preview' }).locator('visible=true');
        const [previewBox, reopenBox] = await Promise.all([
          preview.boundingBox(),
          reopen.boundingBox(),
        ]);
        if (!previewBox || !reopenBox) throw new Error('Preview and Reopen should be on screen');
        const gap = reopenBox.x - (previewBox.x + previewBox.width);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThan(16);
        expect(Math.abs(reopenBox.y - previewBox.y)).toBeLessThan(2);
      }
      await reopen.click();

      await expect(banner).toHaveCount(0);
      await expect(reopen).toHaveCount(0);
      await expect(pill('open')).toBeVisible();
      // The button went once the signup opened, so focus is on the title,
      // and a screen reader hears what happened.
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      await expect(
        page.getByRole('status').filter({ hasText: 'Reopened. People can sign up again.' }),
      ).toHaveCount(1);
      expect(await storedStatus()).toBe('open');

      // People can sign up again.
      await page.goto(`/s/${signup.slug}`);
      await expect(page.getByRole('button', { name: /^Sign up for Juice/ })).toBeEnabled();
    });

    test('an open signup past its closing time shows as closed, and Reopen signup opens it', async ({
      page,
    }) => {
      const title = `Past its closing time ${Date.now()}`;
      const signup = await createPublishedSignup(page.request, {
        title,
        slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
      });
      // A closing time that has passed, as an AI assistant could set it.
      const set = await page.request.patch(`/api/signups/${signup.id}`, {
        data: { closesAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      });
      expect(set.ok()).toBe(true);
      const stored = async () =>
        (await (await page.request.get(`/api/signups/${signup.id}`)).json()).data as {
          status: string;
          closesAt: string | null;
        };
      const pill = (status: string) =>
        page.getByText(status, { exact: true }).locator('visible=true');

      await page.goto('/app');
      await expect(page.getByRole('link', { name: new RegExp(title) })).toContainText('closed');

      await page.goto(`/app/signups/${signup.id}/build`);
      await expect(pill('closed')).toBeVisible();
      await expect(page.getByText('Signup closed', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
      const reopen = await reopenSignup(page, device);
      await expect(reopen).toBeVisible();
      await reopen.click();

      await expect(reopen).toHaveCount(0);
      await expect(pill('open')).toBeVisible();
      await expect(
        page.getByRole('status').filter({ hasText: 'Reopened. People can sign up again.' }),
      ).toHaveCount(1);
      expect(await stored()).toMatchObject({ status: 'open', closesAt: null });

      await page.goto(`/s/${signup.slug}`);
      await expect(page.getByRole('button', { name: /^Sign up for Juice/ })).toBeEnabled();
    });

    test('a refused Reopen signup keeps the keyboard on the button', async ({ page }) => {
      const signup = await createClosedSignup(page.request, {
        title: `Reopen refused ${Date.now()}`,
        slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 5 },
      });
      await page.goto(`/app/signups/${signup.id}/build`);
      const reopen = await reopenSignup(page, device);
      await expect(reopen).toBeVisible();

      // Reopened somewhere else meanwhile, so this page's press is refused.
      expect((await page.request.post(`/api/signups/${signup.id}/reopen`)).ok()).toBe(true);
      await reopen.focus();
      await page.keyboard.press('Enter');

      await expect(
        page.getByText('This signup changed since the page loaded. Reload to see the latest.'),
      ).toBeVisible();
      // The button was disabled while the press was in flight, which takes
      // focus off it in a browser; the refusal gives it back.
      await expect(reopen).toBeFocused();
    });
  });
}

// Publish checks the page first (#503), at a computer's size and a phone's:
// the header's popover, or a sheet over the bar at the bottom of the screen.
for (const [device, viewport] of [
  ['a computer', { width: 1280, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test.describe(`Publish’s check on ${device}`, () => {
    test.use({ viewport });
    test.beforeEach(async ({ context }) => {
      await signInAsOwnOrganizer(context);
    });

    // At the top on a computer, in the bar on a phone: the one on screen.
    const publishButton = (page: Page) =>
      page.getByRole('button', { name: 'Publish and share', exact: true });
    const storedStatus = async (page: Page, id: string) =>
      (await (await page.request.get(`/api/signups/${id}`)).json()).data.status;
    // What the header's live region says once Publish and share has the focus back.
    const ready = (page: Page) =>
      page.getByRole('status').filter({ hasText: "Publish and share when you're ready." });

    test('an empty slot stops Publish, and Fill it in opens it', async ({ page }) => {
      const draft = await createDraft(page.request, { title: `Empty slot ${Date.now()}` });
      await page.goto(`/app/signups/${draft.id}/build`);
      const publish = publishButton(page);
      await publish.click();
      const check = page.getByRole('dialog', { name: 'Nothing to sign up for yet' });
      await expect(check).toBeVisible();
      await expect(check).toContainText(
        'The slot is empty. Say what people sign up for, then publish.',
      );
      await expect(check.getByRole('button', { name: 'Fill it in' })).toBeFocused();
      expect(await storedStatus(page, draft.id)).toBe('draft');

      // Escape puts focus back on Publish and share.
      await page.keyboard.press('Escape');
      await expect(check).toBeHidden();
      await expect(publish).toBeFocused();

      await publish.click();
      await check.getByRole('button', { name: 'Fill it in' }).click();
      await expect(check).toBeHidden();
      const editor = page.getByTestId(`slot-editor-${draft.slotId}`);
      await expect(editor.getByRole('textbox', { name: 'What value' })).toBeFocused();
      expect(await storedStatus(page, draft.id)).toBe('draft');
    });

    // A site's own rule can refuse a publish too, with labels of its own of
    // any length and a link in place of the fix. The app under test has no
    // rule, so the server's answer is reworded on its way to the page.
    for (const [labels, action, dismiss] of [
      ['short labels', 'Add a venue', 'Later'],
      ['labels too long to sit side by side', 'Go to your venue list to finish this', 'Not now'],
      [
        'labels longer than a line',
        'Choose a venue for every slot, then come back here to publish and share',
        'Leave this signup as a draft until every slot has a venue',
      ],
      ['labels with a word longer than a line', 'Veranstaltungsort'.repeat(4), 'Nicht jetzt'],
    ] as const) {
      test(`a site’s own ${labels} stay inside their buttons`, async ({ page }) => {
        const draft = await createDraft(page.request, { title: `Site labels ${Date.now()}` });
        await page.goto(`/app/signups/${draft.id}/build`);
        await page.route(`**/app/signups/${draft.id}/build`, async (route) => {
          const response = await route.fetch();
          const body = (await response.text())
            .replace('"copy":{', '"href":"/app/venues","copy":{')
            .replace(/"fix":"[^"]*"/, `"fix":${JSON.stringify(action)}`)
            .replace(/"secondary":"[^"]*"/, `"secondary":${JSON.stringify(dismiss)}`);
          await route.fulfill({ response, body });
        });
        await publishButton(page).click();

        const check = page.getByRole('dialog', { name: 'Nothing to sign up for yet' });
        const link = check.getByRole('link', { name: action, exact: true });
        const other = check.getByRole('button', { name: dismiss, exact: true });
        await expect(link).toBeFocused();
        for (const button of [link, other]) await expectInside(button, `on ${device}`);

        // Each on a line of its own, neither has to break.
        if (labels === 'labels too long to sit side by side') {
          for (const button of [link, other]) await expectOneLine(button, `on ${device}`);
        }

        // Short ones look as OpenSignup's own do: side by side on a computer.
        if (labels === 'short labels') {
          const [a, b] = [(await link.boundingBox())!, (await other.boundingBox())!];
          expect([a.height, b.height]).toEqual(viewport.width < 768 ? [48, 48] : [34, 34]);
          if (viewport.width >= 768) expect(a.y).toBe(b.y);
        }
      });
    }

    test('a slot that says TBD is not marked, and publishes without a stop', async ({ page }) => {
      const draft = await createDraft(page.request, {
        title: `Still TBD ${Date.now()}`,
        values: { what: 'Cashier TBD', date: '2030-04-06' },
      });
      await page.goto(`/app/signups/${draft.id}/build`);
      const slot = page.getByTestId(`wysiwyg-slot-${draft.slotId}`);
      // Organizers often mean TBD, so the row reads like any other.
      await expect(
        slot.getByRole('button', { name: /^Edit slot — Cashier TBD, \d+ of \d+ taken$/ }),
      ).toBeVisible();
      await expect(slot.getByText(/still says/i)).toHaveCount(0);

      await publishButton(page).click();
      await expect(page.getByRole('dialog', { name: 'Now send people the link' })).toBeVisible();
      expect(await storedStatus(page, draft.id)).toBe('open');
    });

    test('Enter after Fill it in goes back to Publish and share, which publishes', async ({
      page,
    }) => {
      const draft = await createDraft(page.request, { title: `Filled in ${Date.now()}` });
      await page.goto(`/app/signups/${draft.id}/build`);
      const slot = page.getByTestId(`wysiwyg-slot-${draft.slotId}`);

      const publish = publishButton(page);
      await publish.click();
      await page
        .getByRole('dialog', { name: 'Nothing to sign up for yet' })
        .getByRole('button', { name: 'Fill it in' })
        .click();
      const editor = page.getByTestId(`slot-editor-${draft.slotId}`);
      const what = editor.getByRole('textbox', { name: 'What value' });
      await expect(what).toBeFocused();
      await what.fill('Cashier');
      // Enter in the box does what Done does, in a slot the check opened.
      await what.press('Enter');
      await expect(editor).toHaveCount(0);

      // Focus is back on Publish and share, ringed for a moment (as after a
      // click on Done, where no focus ring would show), and the header says
      // it can be published.
      await expect(publish).toBeFocused();
      await expect(publish).toHaveCSS('outline-offset', '3px');
      await expect(ready(page)).toHaveCount(1);
      await expect(slot.getByRole('button', { name: /^Edit slot — Cashier, / })).toBeVisible();
      await expect(publish).not.toHaveCSS('outline-offset', '3px');
      await expect(publish).toBeFocused();

      // Enter publishes from there, with the edit saved first.
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Now send people the link' })).toBeVisible();
      expect(await storedStatus(page, draft.id)).toBe('open');
    });

    test('Enter or Done after opening a slot by hand doesn’t move focus to Publish and share', async ({
      page,
    }) => {
      const draft = await createDraft(page.request, {
        title: `Opened by hand ${Date.now()}`,
        values: { what: 'Cashier TBD', date: '2030-04-06' },
      });
      await page.goto(`/app/signups/${draft.id}/build`);
      await page.getByRole('button', { name: /^Edit slot — Cashier TBD, / }).click();
      const editor = page.getByTestId(`slot-editor-${draft.slotId}`);
      // Enter does nothing new in a slot opened by hand.
      await editor.getByRole('textbox', { name: 'What value' }).press('Enter');
      await expect(editor).toBeVisible();
      await expect(editor.getByRole('textbox', { name: 'What value' })).toBeFocused();
      await editor.getByRole('button', { name: 'Done' }).click();
      await expect(publishButton(page)).not.toBeFocused();
      await expect(ready(page)).toHaveCount(0);
    });
  });
}

// What Publish waits for and where its fix goes, at a computer's size.
test.describe('Publish’s check, around the Build tab', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  const publishButton = (page: Page) =>
    page.getByRole('button', { name: 'Publish and share', exact: true });
  const storedStatus = async (page: Page, id: string) =>
    (await (await page.request.get(`/api/signups/${id}`)).json()).data.status;
  const storedSlots = async (page: Page, id: string) =>
    (await (await page.request.get(`/api/signups/${id}/slots`)).json()).data as {
      id: string;
      values: Record<string, unknown>;
    }[];

  test('Add a slot from another tab opens one on Build, and Back and Forward add no more', async ({
    page,
  }) => {
    const draft = await createDraft(page.request, { title: `No slots ${Date.now()}` });
    expect((await page.request.delete(`/api/slots/${draft.slotId}`)).ok()).toBe(true);

    await page.goto(`/app/signups/${draft.id}/settings`);
    await publishButton(page).click();
    const check = page.getByRole('dialog', { name: 'Nothing to sign up for yet' });
    await expect(check).toContainText('There are no slots yet. Add one, then publish.');
    await check.getByRole('button', { name: 'Add a slot' }).click();
    // The address is Build's own: the slot to open never goes in it.
    await expect(page).toHaveURL(new RegExp(`/app/signups/${draft.id}/build$`));
    const editor = page.locator('[data-testid^="slot-editor-"]');
    await expect(editor.getByRole('textbox', { name: 'What value' })).toBeFocused();
    expect(await storedSlots(page, draft.id)).toHaveLength(1);

    // Back and Forward bring Build back without adding a slot. (What Build
    // then shows is the router's copy from the first visit: Next keeps it for
    // Back and Forward, and Build's own saves don't refresh it.)
    const added: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith(`/api/signups/${draft.id}/slots`)) {
        added.push(r.url());
      }
    });
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/app/signups/${draft.id}/settings$`));
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/app/signups/${draft.id}/build$`));
    await expect(page.getByRole('button', { name: 'Signup title' })).toBeVisible();
    expect(added).toEqual([]);
    expect(await storedSlots(page, draft.id)).toHaveLength(1);
  });

  test('a change that didn’t save stops Publish, and says so', async ({ page }) => {
    const draft = await createDraft(page.request, {
      title: `Unsaved ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.getByRole('button', { name: /^Edit slot .*Juice.*taken$/ }).click();
    // The server refuses every slot save from here on.
    await page.route(`**/api/slots/${draft.slotId}`, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'internal', message: 'Down for a moment' } }),
          })
        : route.continue(),
    );
    await page.getByRole('textbox', { name: 'What value' }).fill('Juice boxes');
    await publishButton(page).click();
    await expect(
      page
        .getByText("A change didn't save. Fix it, then publish.", { exact: true })
        .locator('visible=true'),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await storedStatus(page, draft.id)).toBe('draft');
  });

  test('an edit typed just before going to another tab is what Publish checks', async ({
    page,
  }) => {
    const draft = await createDraft(page.request, {
      title: `Typed then left ${Date.now()}`,
      values: { what: 'Juice' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.getByRole('button', { name: /^Edit slot .*Juice.*taken$/ }).click();
    // Well inside the 800 ms a cell waits before it saves.
    await page.getByRole('textbox', { name: 'What value' }).fill('');
    await page.getByRole('tab', { name: 'Responses' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/signups/${draft.id}/responses$`));
    await publishButton(page).click();
    const check = page.getByRole('dialog', { name: 'Nothing to sign up for yet' });
    await expect(check).toContainText('The slot is empty.');
    expect((await storedSlots(page, draft.id))[0]?.values.what ?? '').toBe('');
    expect(await storedStatus(page, draft.id)).toBe('draft');
  });
});

// A reload doesn't unmount the builder, so its edits go out on pagehide (#598).
test.describe('a Build edit and a reload', () => {
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  const storedValues = async (page: Page, id: string) =>
    (
      (await (await page.request.get(`/api/signups/${id}/slots`)).json()).data as {
        values: Record<string, unknown>;
      }[]
    )[0]?.values ?? {};

  test('an edit typed just before a reload is kept', async ({ page }) => {
    const draft = await createDraft(page.request, {
      title: `Typed then reloaded ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.getByRole('button', { name: /^Edit slot .*Juice.*taken$/ }).click();
    // Well inside the 800 ms a cell waits before it saves.
    await page.getByRole('textbox', { name: 'What value' }).fill('Juice boxes');
    await expect(page.getByText('Saving…').locator('visible=true')).toBeVisible();
    await page.reload();
    // The edit goes out on pagehide, alongside the reload's own request, so
    // the reloaded page can be drawn before it lands; the server has it.
    await expect.poll(async () => (await storedValues(page, draft.id)).what).toBe('Juice boxes');
    await page.reload();
    await expect(
      page.getByRole('button', { name: /^Edit slot .*Juice boxes.*taken$/ }),
    ).toBeVisible();
  });

  // The title and description keep their text in the field until it blurs,
  // and a reload blurs nothing (#699).
  const storedMeta = async (page: Page, id: string) =>
    (await (await page.request.get(`/api/signups/${id}`)).json()).data as {
      title: string;
      description: string;
    };

  test('a title typed just before a reload is kept', async ({ page }) => {
    const draft = await createDraft(page.request, {
      title: `Title then reloaded ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    const title = `Renamed then reloaded ${Date.now()}`;
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.getByRole('button', { name: 'Signup title' }).click();
    await page.getByRole('textbox', { name: 'Signup title' }).fill(title);
    await page.reload();
    await expect.poll(async () => (await storedMeta(page, draft.id)).title).toBe(title);
  });

  test('a description typed just before a reload is kept', async ({ page }) => {
    const draft = await createDraft(page.request, {
      title: `Description then reloaded ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.getByRole('button', { name: 'Signup description' }).click();
    await page.getByRole('textbox', { name: 'Signup description' }).fill('Bring a reusable cup.');
    await page.reload();
    await expect
      .poll(async () => (await storedMeta(page, draft.id)).description)
      .toBe('Bring a reusable cup.');
  });
});

test.describe('deleting a slot people hold on the Build tab', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  test('takes their sign-ups off the Responses count, as a reload would', async ({ page }) => {
    const signup = await createPublishedSignup(page.request, {
      title: `Delete a held slot ${Date.now()}`,
      slot: { values: { what: 'Juice', date: '2030-04-06' }, capacity: 2 },
    });
    const slots = (await (await page.request.get(`/api/signups/${signup.id}/slots`)).json())
      .data as { id: string; values: Record<string, unknown> }[];
    const juice = slots.find((s) => s.values.what === 'Juice');
    if (!juice) throw new Error('no Juice slot');
    const committed = await page.request.post(`/api/slots/${juice.id}/commitments`, {
      // An address of its own (RFC 5737), off the per-IP limit other specs share.
      headers: { 'x-forwarded-for': '203.0.113.86' },
      data: { name: 'Pat Example', email: `pat+${Date.now()}@example.test`, quantity: 1 },
    });
    expect(committed.ok(), await committed.text()).toBe(true);

    const responses = page.getByRole('tab', { name: /^Responses/ });
    await page.goto(`/app/signups/${signup.id}/build`);
    await expect(responses).toHaveText(/^Responses\s*1$/);
    // Something typed on the tab, which the page loading again must keep.
    const description = page.getByLabel('Signup description');
    await description.click();
    await page.keyboard.type('Bring a cooler');

    // The row's own Delete is off while someone holds a spot; its editor's isn't.
    await page.getByRole('button', { name: /^Edit slot .*Juice.*1 of 2 taken$/ }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Edit slot .*Juice/ })).toHaveCount(0);
    await expect(responses).toHaveText(/^Responses\s*0$/);
    await expect(page.getByText('Bring a cooler')).toBeVisible();

    // What a reload shows.
    await page.reload();
    await expect(responses).toHaveText(/^Responses\s*0$/);
    await expect(page.getByRole('button', { name: /^Edit slot .*Juice/ })).toHaveCount(0);
  });
});

test.describe('signed-out organizer links', () => {
  test('a deep link goes to sign-in and comes back to the same page', async ({ page, context }) => {
    const deepLink = `/app/signups/${seed.draftSignupId}/build?from=email`;
    await page.goto(deepLink);
    await expect(page).toHaveURL(`${BASE_URL}/login?callbackUrl=${encodeURIComponent(deepLink)}`);

    // Every way of signing in from this page (the emailed link, the code, a
    // provider, or the page noticing a session) goes to the callbackUrl it read
    // from its own URL. A reload with a session cookie is the shortest of them,
    // and it sends no email, so it cannot retire the code login-code.spec.ts
    // mints for the same organizer.
    await loginAsSeededOrganizer(context);
    await page.reload();
    await expect(page).toHaveURL(`${BASE_URL}${deepLink}`);
    await expect(page.getByRole('heading', { level: 1, name: seed.draftTitle })).toBeVisible();
  });

  test('a session that ends mid-visit sends the next page to sign-in', async ({
    page,
    context,
  }) => {
    await loginAsSeededOrganizer(context);
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'Your signups' })).toBeVisible();

    await context.clearCookies();
    // A client-side navigation re-renders the page but not the shared layout,
    // so it is the page's own check that has to send the organizer to sign in.
    await page.locator('header').getByTitle('Settings').click();
    await expect(page).toHaveURL(
      `${BASE_URL}/login?callbackUrl=${encodeURIComponent('/app/settings')}`,
    );
  });
});

test.describe('the header on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('names the account link Account, so Settings is only the signup’s tab', async ({
    page,
    context,
  }) => {
    await loginAsSeededOrganizer(context);
    await page.goto(`/app/signups/${seed.draftSignupId}/build`);
    await expect(page.getByRole('tab', { name: /^Settings/ })).toBeVisible();
    // The tabs have role="tab", so the header link is the only link that could match.
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await page.locator('header').getByRole('link', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(`${BASE_URL}/app/settings`);
  });
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { createDraft } from './helpers/signups';

/**
 * Coming back to the Build tab from another tab of the signup (#1509). Back,
 * and the tab's own link after Publish, draw the tab from the client router's
 * memory, with what the server sent when it was last read. The tab reads
 * again and shows that, and an edit made before the reading arrives saves
 * only what it changes, so nothing saved earlier is written over.
 */
test.describe('coming back to the Build tab', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  /** A draft with a slot that has Juice for `what` and 22 for its Number field, Chairs. */
  async function createChairs(page: Page) {
    const draft = await createDraft(page.request, {
      title: `Coming back ${Date.now()}`,
      values: { what: 'Juice' },
    });
    const field = await page.request.post(`/api/signups/${draft.id}/fields`, {
      data: {
        ref: 'chairs',
        label: 'Chairs',
        fieldType: 'number',
        config: { fieldType: 'number' },
      },
    });
    expect(field.ok(), await field.text()).toBe(true);
    const filled = await page.request.patch(`/api/slots/${draft.slotId}`, {
      data: { values: { what: 'Juice', chairs: 22 } },
    });
    expect(filled.ok(), await filled.text()).toBe(true);
    return { ...draft, chairsId: ((await field.json()).data as { id: string }).id };
  }

  /** The values of the signup's first slot, on the server. */
  async function savedValues(page: Page, signupId: string) {
    const res = await page.request.get(`/api/signups/${signupId}/slots`);
    expect(res.ok()).toBe(true);
    return ((await res.json()).data as { values: Record<string, unknown> }[])[0]?.values;
  }

  const openSlot = (page: Page) =>
    page.getByRole('button', { name: /^Edit slot — Juice,/ }).click();
  const chairsBox = (page: Page) => page.getByLabel('Chairs value');
  const whatBox = (page: Page) => page.getByLabel('What value');
  const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name });

  /** Fills `box`, a heading's with Enter after it, and waits for the save to be answered. */
  async function save(page: Page, box: Locator, value: string, { commit = false } = {}) {
    const saved = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().includes('/api/slots/'),
    );
    await box.fill(value);
    if (commit) await box.press('Enter');
    expect((await saved).ok()).toBe(true);
  }

  /** Holds back what the tab reads as it's opened again, until the function returned is called. */
  async function holdReadings(page: Page) {
    let letThemCome = () => {};
    const held = new Promise<void>((resolve) => {
      letThemCome = resolve;
    });
    await page.route('**/api/signups/*/build', async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    return () => letThemCome();
  }

  /** Settles once `count` readings from now have come, and the tab has had time to show the last. */
  async function readingsCame(page: Page, count: number) {
    let left = count;
    await page.waitForResponse(
      (r) => /\/api\/signups\/[^/]+\/build$/.test(r.url()) && --left === 0,
    );
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  }

  async function goToResponses(page: Page) {
    await tab(page, /^Responses/).click();
    await expect(page).toHaveURL(/\/responses$/);
    await expect(chairsBox(page)).toHaveCount(0);
  }

  async function publish(page: Page) {
    await page.getByRole('button', { name: 'Publish and share', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Now send people the link' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  const routes = [
    { by: 'Back', first: async () => {}, back: (page: Page) => page.goBack() },
    {
      by: "the tab's link after Publish",
      first: publish,
      back: (page: Page) => tab(page, /^Build/).click(),
    },
  ];

  for (const { by, first, back } of routes) {
    test(`by ${by}, shows what was saved, and keeps it when the slot is changed again`, async ({
      page,
    }) => {
      const { id } = await createChairs(page);
      await page.goto(`/app/signups/${id}/build`);
      await first(page);
      await openSlot(page);
      await save(page, chairsBox(page), '100');
      expect(await savedValues(page, id)).toEqual({ what: 'Juice', chairs: 100 });

      await goToResponses(page);
      await back(page);
      await openSlot(page);
      await expect(chairsBox(page)).toHaveValue('100');
      await save(page, whatBox(page), 'Lemonade');
      expect(await savedValues(page, id)).toEqual({ what: 'Lemonade', chairs: 100 });
    });

    test(`by ${by}, an edit made before the tab has read again keeps what was saved`, async ({
      page,
    }) => {
      const { id } = await createChairs(page);
      await page.goto(`/app/signups/${id}/build`);
      await first(page);
      await openSlot(page);
      await save(page, chairsBox(page), '100');
      await goToResponses(page);

      // The reading waits until the edit has been made and saved.
      const letItCome = await holdReadings(page);
      await back(page);
      await openSlot(page);
      await save(page, whatBox(page), 'Lemonade');
      expect(await savedValues(page, id)).toEqual({ what: 'Lemonade', chairs: 100 });

      // It was read before the edit, so the tab doesn't take it: the edit stays.
      letItCome();
      await expect(chairsBox(page)).toHaveValue('100');
      await expect(whatBox(page)).toHaveValue('Lemonade');
    });
  }

  // Groups are drawn by their value, so a reading that moves a slot to another
  // one takes down the box in use and puts up a new one without the focus.
  // Such a reading waits until the box is left.
  test.describe('in a grouped signup, where the reading moves the slot to another group', () => {
    const heading = (page: Page, name: string) =>
      page.getByRole('button', { name: `Group header — ${name}`, exact: true });

    async function groupBy(page: Page, id: string, ref: string) {
      const grouped = await page.request.patch(`/api/signups/${id}`, {
        data: { settings: { groupByFieldRefs: [ref] } },
      });
      expect(grouped.ok(), await grouped.text()).toBe(true);
    }

    test('a heading being typed is kept, and saved', async ({ page }) => {
      const { id } = await createChairs(page);
      await groupBy(page, id, 'what');
      await page.goto(`/app/signups/${id}/build`);
      await heading(page, 'Juice').click();
      await save(page, page.getByRole('textbox', { name: 'Group header — Juice' }), 'Drinks', {
        commit: true,
      });
      await goToResponses(page);

      const letItCome = await holdReadings(page);
      await page.goBack();
      await heading(page, 'Juice').click();
      const box = page.getByRole('textbox', { name: 'Group header — Juice' });
      await box.fill('Cold');
      const came = readingsCame(page, 1);
      letItCome();
      await came;
      await expect(box).toBeFocused();
      const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
      await page.keyboard.type(' drinks');
      await page.keyboard.press('Enter');
      expect((await saved).ok()).toBe(true);
      await expect(heading(page, 'Cold drinks')).toBeVisible();
      expect(await savedValues(page, id)).toEqual({ what: 'Cold drinks', chairs: 22 });
    });

    test('a value being typed is kept, and the slot moves once its box is left', async ({
      page,
    }) => {
      const { id, slotId } = await createChairs(page);
      await groupBy(page, id, 'date');
      const dated = await page.request.patch(`/api/slots/${slotId}`, {
        data: { values: { date: '2040-05-01' } },
      });
      expect(dated.ok(), await dated.text()).toBe(true);
      await page.goto(`/app/signups/${id}/build`);
      await openSlot(page);
      await save(page, page.getByLabel('Date value'), '2040-05-02');
      await goToResponses(page);

      const letItCome = await holdReadings(page);
      await page.goBack();
      await openSlot(page);
      await save(page, whatBox(page), 'Juice box');
      // Asked for before that edit, so the tab asks for a second reading,
      // which moves the slot while the box still has focus.
      const came = readingsCame(page, 2);
      letItCome();
      await came;
      await expect(whatBox(page)).toBeFocused();
      const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
      await page.keyboard.type(' two');
      expect((await saved).ok()).toBe(true);
      expect(await savedValues(page, id)).toEqual({
        what: 'Juice box two',
        chairs: 22,
        date: '2040-05-02',
      });

      await expect(page.getByLabel('Date value')).toHaveValue('2040-05-01');
      await whatBox(page).blur();
      await expect(page.getByLabel('Date value')).toHaveValue('2040-05-02');
      await expect(whatBox(page)).toHaveValue('Juice box two');
    });
  });

  test('by Back with no connection, the tab is still there, and saves once the connection is back', async ({
    page,
    context,
  }) => {
    const { id } = await createChairs(page);
    await page.goto(`/app/signups/${id}/build`);
    await openSlot(page);
    await save(page, chairsBox(page), '100');
    await goToResponses(page);

    await context.setOffline(true);
    const reading = page.waitForEvent('requestfailed', (r) => r.url().endsWith(`/${id}/build`));
    await page.goBack();
    await openSlot(page);
    await reading;
    await whatBox(page).press('End');
    await whatBox(page).pressSequentially(' box');
    await expect(whatBox(page)).toHaveValue('Juice box');
    await expect(whatBox(page)).toBeFocused();
    // As any save with no connection says.
    await expect(page.getByText('Save failed.').first()).toBeVisible();

    await context.setOffline(false);
    await save(page, whatBox(page), 'Lemonade');
    expect(await savedValues(page, id)).toEqual({ what: 'Lemonade', chairs: 100 });
  });

  test('by Back, shows columns, slots, their order, Spots and the title as they are now', async ({
    page,
  }) => {
    const { id, slotId, chairsId } = await createChairs(page);
    await page.goto(`/app/signups/${id}/build`);
    const slots = page.getByRole('button', { name: /^Edit slot — .*taken/ });
    await expect(slots).toHaveCount(1);
    await goToResponses(page);

    // Another window, or an assistant, changes the signup meanwhile.
    const send = async (method: string, url: string, data: unknown) => {
      const res = await page.request.fetch(url, { method, data });
      expect(res.ok(), `${url}: ${await res.text()}`).toBe(true);
      return (await res.json()).data as { id: string };
    };
    const bread = await send('POST', `/api/signups/${id}/slots`, {
      values: { what: 'Bread' },
      capacity: 1,
    });
    await send('PUT', `/api/signups/${id}/slots/order`, { slotIds: [bread.id, slotId] });
    await send('PATCH', `/api/slots/${slotId}`, { capacity: 7 });
    const helpers = await send('POST', `/api/signups/${id}/fields`, {
      ref: 'helpers',
      label: 'Helpers',
      fieldType: 'text',
      config: { fieldType: 'text', maxLength: 200 },
    });
    const fields = await page.request.get(`/api/signups/${id}/fields`);
    const [what, ...others] = ((await fields.json()).data as { id: string }[])
      .map((f) => f.id)
      .filter((f) => f !== helpers.id && f !== chairsId);
    await send('PUT', `/api/signups/${id}/fields/order`, {
      fieldIds: [what, chairsId, helpers.id, ...others],
    });
    await send('PATCH', `/api/signups/${id}`, { title: 'Chairs and juice' });

    await page.goBack();
    await expect(slots).toHaveCount(2);
    await expect(slots.first()).toHaveAccessibleName(/Bread/);
    await expect(page.getByRole('button', { name: 'Signup title' })).toHaveText('Chairs and juice');
    await openSlot(page);
    const editor = page.getByRole('group', { name: /^Editing slot — / });
    await expect(editor.getByLabel('Spots')).toHaveValue('7');
    expect(
      await editor
        .locator('[data-field-ref]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-field-ref'))),
    ).toEqual(['what', 'chairs', 'helpers', 'date']);
  });
});

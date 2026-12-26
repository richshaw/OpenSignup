import { expect, test, type Locator, type Page } from '@playwright/test';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { createDraft } from './helpers/signups';

/**
 * Coming back to the Build tab from another tab of the signup (#1509). Back,
 * and the tab's own link after Publish, draw the tab from the client router's
 * memory. It opens as this window last showed it, then reads the signup again
 * for what has changed elsewhere (what if that lands mid-action:
 * build-tab-reading.spec.ts), and an edit saves only what it changes, so
 * nothing saved earlier is written over.
 */
test.describe('coming back to the Build tab', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  /** A draft with a slot that has Juice for `what` and 22 for its Number field, Chairs. */
  async function createChairs(page: Page) {
    const title = `Coming back ${Date.now()}`;
    const draft = await createDraft(page.request, { title, values: { what: 'Juice' } });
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
    return { ...draft, title, chairsId: ((await field.json()).data as { id: string }).id };
  }

  /** The values of a slot on the server, the signup's first if it isn't named. */
  async function savedValues(page: Page, signupId: string, slotId?: string) {
    const res = await page.request.get(`/api/signups/${signupId}/slots`);
    expect(res.ok()).toBe(true);
    const slots = (await res.json()).data as { id: string; values: Record<string, unknown> }[];
    return slots.find((s) => !slotId || s.id === slotId)?.values;
  }

  const slot = (page: Page) => page.getByRole('button', { name: /^Edit slot — Juice,/ });
  const openSlot = (page: Page) => slot(page).click();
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
    test(`by ${by}, shows what was saved, here and elsewhere, and keeps it when the slot is changed again`, async ({
      page,
    }) => {
      const { id } = await createChairs(page);
      await page.goto(`/app/signups/${id}/build`);
      await first(page);
      await openSlot(page);
      await save(page, chairsBox(page), '100');
      expect(await savedValues(page, id)).toEqual({ what: 'Juice', chairs: 100 });

      await goToResponses(page);
      const title = 'Named elsewhere';
      const renamed = await page.request.patch(`/api/signups/${id}`, { data: { title } });
      expect(renamed.ok(), await renamed.text()).toBe(true);
      await back(page);
      await expect(page.getByRole('button', { name: 'Signup title' })).toHaveText(title);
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

  test.describe('with a save still on its way', () => {
    /** The link to Your signups in the header, there on a phone too. */
    async function goToYourSignups(page: Page) {
      await page.getByRole('banner').getByRole('link').first().click();
      await onYourSignups(page);
    }
    const onYourSignups = (page: Page) =>
      expect(page.getByRole('heading', { name: 'Your signups' })).toBeVisible();

    /** Out of the Build tab and back. The first two draw it from the router's memory. */
    const waysBack: { by: string; go: (page: Page, title: string) => Promise<unknown> }[] = [
      {
        by: 'Back to Your signups, then Forward',
        go: async (page) => {
          await page.goBack();
          await onYourSignups(page);
          await page.goForward();
        },
      },
      {
        by: 'the link to Your signups, then Back',
        go: async (page) => {
          await goToYourSignups(page);
          await page.goBack();
        },
      },
      {
        by: "the link to Your signups, then the signup's own",
        go: async (page, title) => {
          await goToYourSignups(page);
          await page.getByRole('link', { name: title }).click();
        },
      },
      {
        by: "Responses, then the tab's link",
        go: async (page) => {
          await goToResponses(page);
          await tab(page, /^Build/).click();
        },
      },
    ];

    for (const { by, go } of waysBack) {
      test(`by ${by}, what was changed is shown once it has saved`, async ({ page }) => {
        const { id, title } = await createChairs(page);
        await page.goto('/app');
        await page.getByRole('link', { name: title }).click();

        let letItGo = () => {};
        const held = new Promise<void>((resolve) => {
          letItGo = resolve;
        });
        await page.route('**/api/slots/*', async (route) => {
          await held;
          await route.continue();
        });
        await openSlot(page);
        await chairsBox(page).fill('100');
        await go(page, title);
        await expect(slot(page)).toBeVisible();
        // Changed elsewhere too, so that the title says when the reading shows.
        const renamed = await page.request.patch(`/api/signups/${id}`, {
          data: { title: 'Named elsewhere' },
        });
        expect(renamed.ok(), await renamed.text()).toBe(true);

        letItGo();
        await expect(page.getByRole('button', { name: 'Signup title' })).toHaveText(
          'Named elsewhere',
        );
        await expect(slot(page)).toContainText('100');
        expect(await savedValues(page, id)).toEqual({ what: 'Juice', chairs: 100 });
      });
    }
  });

  test.describe('by Back, before the tab has read again', () => {
    const heading = (page: Page, name: string) =>
      page.getByRole('button', { name: `Group header — ${name}`, exact: true });

    test('Duplicate copies what was saved', async ({ page }) => {
      const { id } = await createChairs(page);
      await page.goto(`/app/signups/${id}/build`);
      await openSlot(page);
      await save(page, chairsBox(page), '100');
      await goToResponses(page);

      await holdReadings(page);
      await page.goBack();
      await openSlot(page);
      const copied = page.waitForResponse((r) => r.url().endsWith('/slots/bulk'));
      await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
      const [copy] = (await (await copied).json()).data as { values: unknown }[];
      expect(copy?.values).toEqual({ what: 'Juice', chairs: 100 });
    });

    test("a slot moved to another group is there, and the old heading's new name isn't its", async ({
      page,
    }) => {
      const { id, slotId } = await createChairs(page);
      const send = async (method: string, url: string, data: unknown) => {
        const res = await page.request.fetch(url, { method, data });
        expect(res.ok(), `${url}: ${await res.text()}`).toBe(true);
      };
      await send('POST', `/api/signups/${id}/slots`, {
        values: { what: 'Bread', chairs: 22 },
        capacity: 1,
      });
      await send('PATCH', `/api/signups/${id}`, { settings: { groupByFieldRefs: ['chairs'] } });
      await page.goto(`/app/signups/${id}/build`);
      await openSlot(page);
      await save(page, chairsBox(page), '100');
      await goToResponses(page);

      await holdReadings(page);
      await page.goBack();
      await expect(heading(page, '100')).toBeVisible();
      await heading(page, '22').click();
      await save(page, page.getByLabel('Group header — 22'), '30', { commit: true });
      await expect(heading(page, '30')).toBeVisible();
      expect(await savedValues(page, id, slotId)).toEqual({ what: 'Juice', chairs: 100 });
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

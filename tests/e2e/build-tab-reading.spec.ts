import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { createDraft } from './helpers/signups';

/**
 * A Build tab drawn from the client router's memory reads the signup again by
 * itself, and that reading can land while the organizer is in the middle of
 * something. It's shown only while the tab isn't in use (`tabInUse`), so here
 * is a test for each way of using it: the reading lands halfway, nothing on
 * the tab may change, what was begun ends as it should, and then the reading
 * shows. Each runs on a signup grouped by a date, where the reading moves the
 * slot in use under another heading, and on one that isn't grouped.
 *
 * What differs in the reading was all changed elsewhere, as by another window
 * or an assistant: this window's own changes the tab still has.
 */
const READING_MS = 400;
/** Long enough for the tab to drop a reading, look again (after 300 ms) and be sent another. */
const NEXT_READING_MS = READING_MS + 800;

interface Draft {
  id: string;
  juice: string;
  bread: string;
}

interface MidAction {
  /** What the organizer is in the middle of. */
  doing: string;
  /** How far they have got when the reading lands. */
  begin: (page: Page, draft: Draft) => Promise<void>;
  /** The rest of it, and a check that it did what it does with no reading. */
  finish: (page: Page, draft: Draft) => Promise<void>;
  /** There's nothing like it on a signup that isn't grouped. */
  groupedOnly?: boolean;
  /** No slot is added elsewhere: the server refuses a new order that lacks one. */
  sameSlots?: boolean;
}

/** The description another window gives the signup, which shows once the reading does. */
const NEW_DESCRIPTION = 'Bring two friends.';

async function send(request: APIRequestContext, method: string, url: string, data: unknown) {
  const res = await request.fetch(url, { method, data });
  expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBe(true);
  return (await res.json()).data as { id: string };
}

/** Two slots on April 6, Juice and Bread, each with an area picked from a list. */
async function makeDraft(request: APIRequestContext, groupBy: string | null): Promise<Draft> {
  const { id, slotId: juice } = await createDraft(request, { title: 'Spring fair' });
  await send(request, 'POST', `/api/signups/${id}/fields`, {
    ref: 'area',
    label: 'Area',
    fieldType: 'enum',
    config: { fieldType: 'enum', choices: ['North', 'South', 'East'] },
  });
  const values = { date: '2040-04-06', area: 'North' };
  await send(request, 'PATCH', `/api/slots/${juice}`, { values: { what: 'Juice', ...values } });
  const { id: bread } = await send(request, 'POST', `/api/signups/${id}/slots`, {
    values: { what: 'Bread', ...values },
    capacity: 1,
  });
  await send(request, 'PATCH', `/api/signups/${id}`, {
    description: 'Bring a friend.',
    ...(groupBy ? { settings: { groupByFieldRefs: [groupBy] } } : {}),
  });
  return { id, juice, bread };
}

/** Moves Juice to April 7 and South, adds a column after What and a slot above, and retitles. */
async function changeElsewhere(request: APIRequestContext, draft: Draft, sameSlots = false) {
  const { id, juice, bread } = draft;
  await send(request, 'PATCH', `/api/slots/${juice}`, {
    values: { date: '2040-04-07', area: 'South' },
  });
  await send(request, 'PATCH', `/api/signups/${id}`, {
    title: 'Spring fair, moved',
    description: NEW_DESCRIPTION,
  });
  const helpers = await send(request, 'POST', `/api/signups/${id}/fields`, {
    ref: 'helpers',
    label: 'Helpers',
    fieldType: 'text',
    config: { fieldType: 'text', maxLength: 200 },
  });
  const fields = await request.get(`/api/signups/${id}/fields`);
  const [what, ...others] = ((await fields.json()).data as { id: string }[]).map((f) => f.id);
  await send(request, 'PUT', `/api/signups/${id}/fields/order`, {
    fieldIds: [what, helpers.id, ...others.filter((f) => f !== helpers.id)],
  });
  if (sameSlots) return;
  const cups = await send(request, 'POST', `/api/signups/${id}/slots`, {
    values: { what: 'Cups', date: '2040-04-05' },
    capacity: 1,
  });
  await send(request, 'PUT', `/api/signups/${id}/slots/order`, {
    slotIds: [cups.id, juice, bread],
  });
}

/** Leaves the Build tab, changes the signup elsewhere, and goes Back with the readings held. */
async function comeBack(page: Page, draft: Draft, change: () => Promise<void>) {
  await page.goto(`/app/signups/${draft.id}/build`);
  await expect(row(page, 'Juice')).toBeVisible();
  await page.getByRole('tab', { name: /^Responses/ }).click();
  await expect(page).toHaveURL(/\/responses$/);
  await expect(row(page, 'Juice')).toHaveCount(0);
  await change();

  let letThemCome = () => {};
  const held = new Promise<void>((resolve) => {
    letThemCome = resolve;
  });
  await page.route('**/api/signups/*/build', async (route) => {
    const response = await route.fetch();
    await Promise.all([held, new Promise((resolve) => setTimeout(resolve, READING_MS))]);
    await route.fulfill({ response });
  });
  const asked = page.waitForRequest('**/api/signups/*/build');
  await page.goBack();
  await expect(row(page, 'Juice')).toBeVisible();
  await asked;
  return {
    /** Lets the reading land, and the next, if the tab asks for one. */
    async land() {
      const came = page.waitForResponse('**/api/signups/*/build');
      letThemCome();
      await came;
      await page.waitForTimeout(NEXT_READING_MS);
    },
  };
}

const row = (page: Page, what: string) =>
  page.getByRole('button', { name: new RegExp(`^Edit slot — ${what},`) });
const cell = (page: Page, label: string) => page.getByLabel(`${label} value`);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const areaMenu = (page: Page) => page.getByRole('listbox', { name: 'Area value' });
const columns = (page: Page) => page.getByRole('dialog');
const heading = (page: Page, day: number) =>
  page.getByRole('button', { name: new RegExp(`^Group header — .*Apr(il)? ${day}\\b`) });

async function openColumn(page: Page, name: string) {
  await page.getByRole('button', { name: /^Fields \(/ }).click();
  await columns(page).getByRole('button', { name, exact: true }).click();
}

/** Presses the mouse on `control` and holds it there. */
async function press(page: Page, control: Locator) {
  await control.hover();
  await page.mouse.down();
}

/** Does `act`, and waits for the save it makes to be answered. */
async function saves(page: Page, method: string, url: RegExp, act: () => Promise<unknown>) {
  const saved = page.waitForResponse((r) => r.request().method() === method && url.test(r.url()));
  await act();
  expect((await saved).ok()).toBe(true);
}
const SLOT = /\/api\/slots\/[^/]+$/;

async function slotValues(page: Page, draft: Draft, slotId = draft.juice) {
  const res = await page.request.get(`/api/signups/${draft.id}/slots`);
  const slots = (await res.json()).data as { id: string; values: Record<string, unknown> }[];
  return slots.find((s) => s.id === slotId)?.values;
}

/** Notes every control on the page: which element it is, what it says, and which has the focus. */
const CONTROLS = 'button, input, textarea, select, [role="button"], [role="option"], [draggable]';
async function noteControls(page: Page) {
  await page.evaluate((selector) => {
    const says = (el: Element) => (el as HTMLInputElement).value || el.textContent;
    const now = () => Array.from(document.querySelectorAll(selector), (el) => [el, says(el)]);
    const before = now();
    const focus = document.activeElement;
    Object.assign(window, {
      controlsChanged: () => {
        const after = now();
        const changes = before.flatMap(([el, said], i) => {
          const [nowEl, nowSays] = after[i] ?? [];
          if (nowEl !== el) return [`${String(said)}: another element in its place`];
          return nowSays === said ? [] : [`${String(said)}: now ${String(nowSays)}`];
        });
        if (after.length !== before.length) changes.push(`${after.length - before.length} more`);
        if (document.activeElement !== focus) changes.push('the focus moved');
        return changes;
      },
    });
  }, CONTROLS);
}
const controlsChanged = (page: Page) =>
  page.evaluate(() => (window as unknown as { controlsChanged: () => string[] }).controlsChanged());

/** Closes what's open and clicks beside the sheet, so nothing on the tab is in use. */
async function stopUsingTheTab(page: Page) {
  if (await button(page, 'Done').isVisible()) await button(page, 'Done').click();
  await page.mouse.click(8, 500);
}

const expectReading = (page: Page) =>
  expect(button(page, 'Signup description')).toHaveText(NEW_DESCRIPTION);
const closed = (page: Page) => expect(button(page, 'Done')).toHaveCount(0);

const MID_ACTIONS: MidAction[] = [
  {
    doing: "typing in a slot's box",
    begin: async (page) => {
      await row(page, 'Juice').click();
      await cell(page, 'What').press('End');
      await page.keyboard.type(' box');
    },
    finish: async (page, draft) => {
      await saves(page, 'PATCH', SLOT, () => page.keyboard.type(' two'));
      await expect
        .poll(() => slotValues(page, draft))
        .toEqual({ what: 'Juice box two', date: '2040-04-07', area: 'South' });
    },
  },
  {
    doing: 'looking at an open slot',
    begin: (page) => row(page, 'Juice').click(),
    finish: async (page) => {
      await button(page, 'Done').click();
      await expect(row(page, 'Juice')).toBeFocused();
    },
  },
  {
    doing: "choosing from a slot's list, whose own value the reading changes",
    begin: async (page) => {
      await row(page, 'Juice').click();
      await cell(page, 'Area').click();
      await expect(areaMenu(page)).toBeVisible();
    },
    finish: async (page, draft) => {
      await saves(page, 'PATCH', SLOT, () =>
        areaMenu(page).getByRole('option', { name: 'East' }).click(),
      );
      expect((await slotValues(page, draft))?.area).toBe('East');
    },
  },
  {
    doing: "typing a new item for a slot's list",
    begin: async (page) => {
      await row(page, 'Juice').click();
      await cell(page, 'Area').click();
      await areaMenu(page).getByRole('button', { name: 'Add to list' }).click();
      await page.keyboard.type('We');
    },
    finish: async (page, draft) => {
      await page.keyboard.type('st');
      await saves(page, 'PATCH', SLOT, () => page.keyboard.press('Enter'));
      expect((await slotValues(page, draft))?.area).toBe('West');
    },
  },
  {
    doing: 'moving through an open slot by keyboard, on Done',
    begin: async (page) => {
      await row(page, 'Juice').focus();
      await page.keyboard.press('Enter');
      await expect(cell(page, 'What')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(button(page, 'Done')).toBeFocused();
    },
    finish: async (page) => {
      await page.keyboard.press('Enter');
      await expect(row(page, 'Juice')).toBeFocused();
    },
  },
  {
    doing: 'moving through the slots by keyboard',
    begin: (page) => row(page, 'Juice').focus(),
    finish: async (page) => {
      await page.keyboard.press('Enter');
      await expect(cell(page, 'What')).toBeFocused();
    },
  },
  {
    doing: "typing a group's heading",
    groupedOnly: true,
    begin: async (page) => {
      await heading(page, 6).click();
      await page.getByLabel(/^Group header — /).fill('2040-04-09');
    },
    finish: async (page, draft) => {
      await saves(page, 'PATCH', new RegExp(`/api/slots/${draft.bread}$`), () =>
        page.keyboard.press('Enter'),
      );
      expect((await slotValues(page, draft, draft.bread))?.date).toBe('2040-04-09');
    },
  },
  {
    doing: 'typing the title',
    begin: async (page) => {
      await button(page, 'Signup title').click();
      await page.keyboard.press('End');
      await page.keyboard.type(' and');
    },
    finish: async (page) => {
      await page.keyboard.type(' market');
      await saves(page, 'PATCH', /\/api\/signups\/[^/]+$/, () => page.keyboard.press('Enter'));
      await expect(button(page, 'Signup title')).toHaveText('Spring fair and market');
    },
  },
  {
    doing: 'reading the description in its open box',
    begin: (page) => button(page, 'Signup description').click(),
    // Nothing was typed, so leaving it must not write the old words back.
    finish: async (page) => {
      await page.mouse.click(8, 500);
      await expectReading(page);
    },
  },
  {
    doing: "typing a column's name",
    begin: async (page) => {
      await openColumn(page, 'Area');
      await columns(page).getByLabel('Field name').fill('Zo');
    },
    finish: async (page) => {
      await page.keyboard.type('ne');
      await saves(page, 'PATCH', /\/fields\/[^/]+$/, () => page.keyboard.press('Enter'));
      await expect(columns(page).getByRole('button', { name: 'Zone', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
    },
  },
  {
    doing: "moving through a column's form by keyboard",
    begin: async (page) => {
      await openColumn(page, 'Area');
      await page.keyboard.press('Tab');
      await expect(columns(page).getByRole('button', { name: 'Short text' })).toBeFocused();
    },
    finish: async (page) => {
      await columns(page).getByRole('button', { name: 'Cancel' }).click();
      await page.keyboard.press('Escape');
      await expect(columns(page)).toHaveCount(0);
    },
  },
  {
    doing: 'choosing what to group by',
    begin: async (page) => {
      await page.getByRole('button', { name: /^Fields \(/ }).click();
      await columns(page).locator('[aria-haspopup="listbox"]').click();
      await expect(page.getByRole('listbox', { name: 'Group slots by' })).toBeVisible();
    },
    finish: async (page, { id }) => {
      await saves(page, 'PATCH', new RegExp(`/api/signups/${id}$`), () =>
        page
          .getByRole('listbox', { name: 'Group slots by' })
          .getByRole('option', { name: 'Area' })
          .click(),
      );
      await page.keyboard.press('Escape');
      await expect(button(page, 'Group header — North')).toBeVisible();
    },
  },
  {
    doing: 'pressing a closed slot',
    begin: (page) => press(page, row(page, 'Juice')),
    finish: async (page) => {
      await page.mouse.up();
      await expect(cell(page, 'What')).toHaveValue('Juice');
    },
  },
  {
    doing: 'pressing Done from a box',
    begin: async (page) => {
      await row(page, 'Juice').click();
      await cell(page, 'What').click();
      await press(page, button(page, 'Done'));
    },
    finish: async (page) => {
      await page.mouse.up();
      await closed(page);
    },
  },
  {
    doing: 'pressing Duplicate from a box',
    begin: async (page) => {
      await row(page, 'Juice').click();
      await cell(page, 'What').click();
      await press(page, button(page, 'Duplicate'));
    },
    finish: async (page) => {
      await saves(page, 'POST', /\/slots\/bulk$/, () => page.mouse.up());
      await expect(cell(page, 'What')).toBeFocused();
    },
  },
  {
    doing: 'pressing Add a slot',
    begin: (page) => press(page, page.getByRole('button', { name: 'Add a slot' })),
    finish: async (page) => {
      await saves(page, 'POST', /\/slots$/, () => page.mouse.up());
      await expect(cell(page, 'What')).toBeFocused();
    },
  },
  {
    doing: 'dragging a slot',
    sameSlots: true,
    begin: async (page, { juice }) => {
      await row(page, 'Juice').hover();
      await page.getByTestId(`wysiwyg-slot-${juice}`).locator('[draggable]').hover();
      await page.mouse.down();
      await row(page, 'Bread').hover();
      await row(page, 'Bread').hover({ position: { x: 60, y: 8 } });
      // The browser ends the press as a drag begins, which Playwright's doesn't.
      await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel')));
    },
    finish: async (page, { id, juice, bread }) => {
      await saves(page, 'PUT', /\/slots\/order$/, () => page.mouse.up());
      const res = await page.request.get(`/api/signups/${id}/slots`);
      expect(((await res.json()).data as { id: string }[]).map((s) => s.id)).toEqual([
        bread,
        juice,
      ]);
    },
  },
];

for (const groupBy of ['date', null]) {
  test.describe(`a fresh reading that lands mid-action, ${groupBy ? 'grouped by date' : 'not grouped'}`, () => {
    test.use({ viewport: { width: 1280, height: 900 } });
    test.beforeEach(async ({ context }) => {
      await signInAsOwnOrganizer(context);
    });

    for (const { doing, begin, finish, groupedOnly, sameSlots } of MID_ACTIONS) {
      if (groupedOnly && !groupBy) continue;
      test(`${doing}: nothing moves, and the reading shows after`, async ({ page }) => {
        const draft = await makeDraft(page.request, groupBy);
        const reading = await comeBack(page, draft, () =>
          changeElsewhere(page.request, draft, sameSlots),
        );
        await begin(page, draft);
        await noteControls(page);
        await reading.land();
        expect(await controlsChanged(page)).toEqual([]);

        await finish(page, draft);
        await stopUsingTheTab(page);
        await expectReading(page);
        await expect(row(page, 'Cups')).toHaveCount(sameSlots ? 0 : 1);
      });
    }

    test('a save still out: the reading shows once it has saved', async ({ page }) => {
      const draft = await makeDraft(page.request, groupBy);
      const reading = await comeBack(page, draft, () => changeElsewhere(page.request, draft));
      let answer = () => {};
      const held = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route('**/api/slots/*', async (route) => {
        const response = await route.fetch();
        await held;
        await route.fulfill({ response });
      });
      const sent = page.waitForRequest((r) => r.method() === 'PATCH' && SLOT.test(r.url()));
      await row(page, 'Juice').click();
      await cell(page, 'What').fill('Juice box');
      await stopUsingTheTab(page);
      await sent;

      await noteControls(page);
      await reading.land();
      expect(await controlsChanged(page)).toEqual([]);

      answer();
      await expectReading(page);
      await expect(row(page, 'Juice box')).toBeVisible();
      if (groupBy) await expect(heading(page, 7)).toBeVisible();
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

      test('a finger held on a slot: nothing moves, and the tap opens it', async ({ page }) => {
        const draft = await makeDraft(page.request, groupBy);
        const reading = await comeBack(page, draft, () => changeElsewhere(page.request, draft));
        const box = (await row(page, 'Juice').boundingBox())!;
        const at = { x: box.x + 60, y: box.y + box.height / 2 };
        const touch = await page.context().newCDPSession(page);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
        await noteControls(page);
        await reading.land();
        expect(await controlsChanged(page)).toEqual([]);

        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(cell(page, 'What')).toHaveValue('Juice');
        await stopUsingTheTab(page);
        await expectReading(page);
      });
    });
  });
}

test.describe("a fresh reading while a List heading's menu is open", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await signInAsOwnOrganizer(context);
  });

  test('nothing moves, and what is picked is saved', async ({ page }) => {
    const draft = await makeDraft(page.request, 'area');
    const reading = await comeBack(page, draft, () => changeElsewhere(page.request, draft));
    await button(page, 'Group header — North').click();
    const menu = page.getByRole('listbox', { name: 'Group header — North' });
    await noteControls(page);
    await reading.land();
    expect(await controlsChanged(page)).toEqual([]);

    await saves(page, 'PATCH', new RegExp(`/api/slots/${draft.bread}$`), () =>
      menu.getByRole('option', { name: 'East' }).click(),
    );
    expect((await slotValues(page, draft, draft.bread))?.area).toBe('East');
    await stopUsingTheTab(page);
    await expectReading(page);
  });
});

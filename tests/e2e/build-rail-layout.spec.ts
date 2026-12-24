import { expect, test, type Locator } from '@playwright/test';
import { loginAsSeededOrganizer } from './helpers/auth';
import { createDraft } from './helpers/signups';

type Box = { x: number; y: number; width: number; height: number };

async function box(target: Locator): Promise<Box> {
  const found = await target.boundingBox();
  if (!found) throw new Error('expected a visible box');
  return found;
}

/**
 * Browser-level geometry for the Build tab's top bar while it shows a long
 * refusal. The message is the only thing in the bar that may give up room: it
 * wraps, and the Editing chip, both icons and the Fields button keep their
 * size. jsdom computes no layout, so only a browser can tell.
 *
 * Viewports are set per test rather than left to the project, because CI runs
 * `--project=chromium` only.
 */
for (const viewport of [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`a long refusal in the Build tab's bar leaves the rest of it whole at ${viewport.width}px`, async ({
    context,
    page,
  }) => {
    await loginAsSeededOrganizer(context);
    await page.setViewportSize(viewport);
    const draft = await createDraft(page.request, {
      title: `Rail refusal ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    await page.waitForLoadState('networkidle');

    const fields = page.getByRole('button', { name: /^Fields/ });
    // The bar is the sticky row that holds the Fields button.
    const rail = fields.locator('xpath=ancestor::div[contains(@class, "sticky")][1]');
    const gear = fields.locator('svg');
    const rest = { rail: await box(rail), fields: await box(fields) };

    await page.getByRole('button', { name: /^Edit slot .*Juice.*taken$/ }).click();
    // The server refuses every slot save from here on, with one of the
    // longest lines the bar can show.
    await page.route(`**/api/slots/${draft.slotId}`, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                code: 'invalid_input',
                message: 'Slot ids do not match',
                details: { reason: 'slot_ids_mismatch' },
              },
            }),
          })
        : route.continue(),
    );
    await page.getByRole('textbox', { name: 'What value' }).fill('Juice boxes');

    const status = rail.getByRole('status');
    await expect(status).toHaveText(
      "The slots changed in another window, so your move wasn't saved. Drag it again.",
    );
    const warning = status.locator('svg');

    const shown = {
      rail: await box(rail),
      fields: await box(fields),
      gear: await box(gear),
      status: await box(status),
      warning: await box(warning),
    };
    const detail = JSON.stringify(shown);
    // The Fields button stays on one line, at the size it had before.
    expect(shown.fields.height, detail).toBeCloseTo(rest.fields.height, 0);
    expect(shown.fields.width, detail).toBeCloseTo(rest.fields.width, 0);
    // Both icons keep their 12px.
    expect(shown.gear.width, detail).toBeCloseTo(12, 0);
    expect(shown.warning.width, detail).toBeCloseTo(12, 0);
    expect(shown.warning.height, detail).toBeCloseTo(12, 0);
    // Nothing runs past the bar, or into the button.
    expect(shown.status.x + shown.status.width, detail).toBeLessThanOrEqual(shown.fields.x);
    expect(shown.fields.x + shown.fields.width, detail).toBeLessThanOrEqual(
      shown.rail.x + shown.rail.width,
    );
    expect(
      await rail.evaluate((el) => el.scrollWidth <= el.clientWidth),
      'the bar has nothing to scroll sideways',
    ).toBe(true);
  });
}

import { expect, test, type Locator } from '@playwright/test';
import { TEST_LOCALES, type TestLocale } from '@/i18n/testing/locales';
import { loginAsSeededOrganizer } from './helpers/auth';
import { loadSeed } from './helpers/fixtures';
import { escaped, messagesIn } from './helpers/languages';
import { createDraft } from './helpers/signups';
import { unshippedHint } from './helpers/unshipped-locales';

type Box = { x: number; y: number; width: number; height: number };

async function box(target: Locator): Promise<Box> {
  const found = await target.boundingBox();
  if (!found) throw new Error('expected a visible box');
  return found;
}

/** Whether two boxes share any area. */
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where an element's text is painted, which can run past the element's own
 * box when a word is longer than the room it's given.
 */
const textBox = (target: Locator): Promise<Box> =>
  target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });

const seed = loadSeed();

/**
 * Browser-level geometry for the Build tab's top bar during an ordinary save,
 * whose Saving and Saved leave the bar's height and the Fields button where
 * they were, and show their word whole or their icon alone, never a cut-off
 * word, and while it shows a long refusal. The message is the only thing in
 * the bar that may give up room: it wraps, and the Editing chip, both icons
 * and the Fields button keep their size, and its text stays clear of the
 * button. jsdom computes no layout, so
 * only a browser can tell. Each test language runs at phone widths, where its
 * longer words have the least room.
 *
 * Viewports are set per test rather than left to the project, because CI runs
 * `--project=chromium` only.
 */
const RUNS: { locale: TestLocale | null; width: number; height: number }[] = [
  ...[320, 390, 1280].map((width) => ({ locale: null, width, height: 800 })),
  ...TEST_LOCALES.flatMap((locale) => [320, 390].map((width) => ({ locale, width, height: 844 }))),
];

for (const { locale, ...viewport } of RUNS) {
  const language = locale ?? 'en';
  test(`a save, and a long refusal, in the Build tab's bar leave the rest of it whole at ${viewport.width}px, in ${language}`, async ({
    context,
    page,
  }) => {
    await loginAsSeededOrganizer(
      context,
      locale ? { sessionToken: seed.languages[locale].organizer.sessionToken } : {},
    );
    const build = messagesIn(locale ?? 'en', 'organizer.build');
    await page.setViewportSize(viewport);
    const draft = await createDraft(page.request, {
      title: `Rail refusal ${Date.now()}`,
      values: { what: 'Juice', date: '2030-04-06' },
    });
    await page.goto(`/app/signups/${draft.id}/build`);
    if (locale) {
      await expect(page.locator('html'), unshippedHint(locale)).toHaveAttribute('lang', locale);
    }
    await page.waitForLoadState('networkidle');

    const fields = page.getByRole('button', {
      name: build('rail.fields', { count: 2 }),
      exact: true,
    });
    // The bar is the sticky row that holds the Fields button.
    const rail = fields.locator('xpath=ancestor::div[contains(@class, "sticky")][1]');
    const gear = fields.locator('svg');
    const rest = { rail: await box(rail), fields: await box(fields) };

    // The slot's row, whose name runs on into the spots it says are taken.
    const editSlot = build('slot.edit', { kind: 'named', name: 'Juice' });
    await page.getByRole('button', { name: new RegExp(`^${escaped(editSlot)}.`) }).click();
    const whatValue = () =>
      page.getByRole('textbox', { name: build('editor.value', { field: what }) });
    // A draft's fields are named in its language, which is English until
    // its organizer's has shipped.
    const signup = await page.request.get(`/api/signups/${draft.id}`);
    expect(signup.ok()).toBe(true);
    const { fields: drafted } = (
      (await signup.json()) as {
        data: { fields: { ref: string; label: string }[] };
      }
    ).data;
    const what = drafted.find((field) => field.ref === 'what')?.label ?? 'What';

    // An ordinary save leaves the bar as it was: Saving and Saved show
    // beside the chip, and the Fields button keeps its place on that row.
    // The save is held back a moment so Saving can be measured.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/slots/${draft.slotId}`, async (route) => {
      if (route.request().method() === 'PATCH') await held;
      await route.continue();
    });
    await whatValue().fill('Juice cartons');
    const notices = [
      { text: build('rail.saving'), done: release },
      { text: messagesIn(language, 'organizer.saveNotice')('saved'), done: () => {} },
    ];
    for (const { text, done } of notices) {
      const word = rail.getByText(text, { exact: true });
      await expect(word).toBeAttached();
      // The notice is the word's line with its icon. Where the word doesn't
      // fit whole, it drops to a line the notice clips and the icon shows
      // alone, so it's either all inside the notice or all below it.
      const notice = word.locator('xpath=..');
      const during = {
        rail: await box(rail),
        fields: await box(fields),
        notice: await box(notice),
        word: await box(word),
        icon: await box(notice.locator('svg, [class*="animate-spin"]').first()),
      };
      const detail = JSON.stringify({ rest, during });
      expect(during.rail.height, detail).toBeCloseTo(rest.rail.height, 0);
      expect(during.fields.y, detail).toBeCloseTo(rest.fields.y, 0);
      expect(during.fields.width, detail).toBeCloseTo(rest.fields.width, 0);
      expect(overlap(during.notice, during.fields), detail).toBe(false);
      expect(during.icon.width, detail).toBeGreaterThan(10);
      expect(overlap(during.icon, during.notice), detail).toBe(true);
      const whole =
        (await word.evaluate((el) => el.scrollWidth <= el.clientWidth)) &&
        during.word.x + during.word.width <= during.notice.x + during.notice.width + 0.5 &&
        during.word.y + during.word.height <= during.notice.y + during.notice.height + 0.5;
      const hidden = during.word.y >= during.notice.y + during.notice.height - 0.5;
      expect(whole || hidden, `${text}: whole or not shown at all; ${detail}`).toBe(true);
      done();
    }
    await page.unroute(`**/api/slots/${draft.slotId}`);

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
    await whatValue().fill('Juice boxes');

    const status = rail.getByRole('status');
    await expect(status).toHaveText(build('refusal.slotsMoved'));
    const message = status.locator('xpath=./span');
    const warning = status.locator('svg');

    const shown = {
      rail: await box(rail),
      fields: await box(fields),
      gear: await box(gear),
      status: await box(status),
      text: await textBox(message),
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
    // The message, and every word of it, stays clear of the button and
    // inside the bar.
    expect(overlap(shown.status, shown.fields), detail).toBe(false);
    expect(overlap(shown.text, shown.fields), detail).toBe(false);
    expect(shown.text.x + shown.text.width, detail).toBeLessThanOrEqual(
      shown.status.x + shown.status.width + 0.5,
    );
    expect(
      await message.evaluate((el) => el.scrollWidth <= el.clientWidth),
      'no word of the message runs past it',
    ).toBe(true);
    expect(shown.fields.x + shown.fields.width, detail).toBeLessThanOrEqual(
      shown.rail.x + shown.rail.width,
    );
    expect(
      await rail.evaluate((el) => el.scrollWidth <= el.clientWidth),
      'the bar has nothing to scroll sideways',
    ).toBe(true);
  });
}

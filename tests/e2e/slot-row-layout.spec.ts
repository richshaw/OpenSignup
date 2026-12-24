import { expect, type Locator, type Page, test } from '@playwright/test';
import { englishName, TEST_LOCALES } from '@/i18n/testing/locales';
import { loadSeed } from './helpers/fixtures';
import { gotoIn, messagesIn, remember, signUpButton } from './helpers/languages';

const seed = loadSeed();

const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 568 };
const DESKTOP = { width: 1280, height: 800 };

/**
 * Browser-level geometry for the slot row.
 *
 * These assertions exist because the jsdom tests cannot carry them: jsdom
 * computes no layout, so a class-name assertion still passes when a later
 * utility overrides the width. Every width and height claim made about this
 * row during review was measured in a throwaway harness, and two were wrong —
 * one because the harness rendered the *preview* button rather than the real
 * one. Pinning the numbers here is what stops that recurring.
 *
 * Viewports are set per test rather than left to the project, because CI runs
 * `--project=chromium` only: a phone-only assertion gated on the mobile-safari
 * project would silently skip on every run.
 *
 * Each runs on the English seed signup and on each test language's
 * (`TEST_LOCALES`), whose labels can be longer (Swedish says "Anmäl dig" where
 * English has "Sign up"): `ACTION_SIZING` in slot-format.ts was sized for
 * English, and the sign-up sheet's Spots box (`NotesAndSpots` in
 * participant-fields.tsx) is 80px wide in every language. Each language's
 * labels come from its catalog.
 *
 * `sheet` is a slot with room for more than one person, so its sheet asks how
 * many spots, and with email optional, so it shows every field the sheet has.
 * `shows` are the labels a signup's rows must include, so a change to the seed
 * can't quietly stop a label being measured: a language's open signup has no
 * closed slot and no sign-up of the browser's own, so its closed one, with a
 * sign-up the browser remembers, is here for Closed and Edit, and one with
 * held sign-ups for Held. `barLink` is the link in the bar above the slots
 * that names the browser's own sign-up, where it has one: final on the closed
 * signup, held on the other.
 */
interface LayoutCase {
  name: string;
  path: string;
  labels: { full: string; held: string; closed: string };
  shows: string[];
  goto: (page: Page, path: string) => Promise<unknown>;
  sheet: { path: string; slot: string; signUp: RegExp } | null;
  barLink: string | null;
}

const SIGNUPS: LayoutCase[] = [
  {
    name: 'in English',
    path: `/s/${seed.publicSlug}`,
    labels: { full: 'Full', held: 'Held', closed: 'Closed' },
    shows: [],
    goto: (page, path) => page.goto(path),
    sheet: {
      path: `/s/${seed.optionalEmailSlug}`,
      slot: seed.optionalEmailSlotLabel,
      signUp: /^Sign up for /,
    },
    barLink: null,
  },
  ...TEST_LOCALES.flatMap((locale): LayoutCase[] => {
    const language = englishName(locale);
    const view = messagesIn(locale, 'participant.signupView');
    const labels = { full: view('full'), held: view('held'), closed: view('closed') };
    const { open, closed, organizer } = seed.languages[locale];
    return [
      {
        name: `in ${language}`,
        path: `/s/${open.slug}`,
        labels,
        shows: [view('full')],
        goto: (page, path) => gotoIn(page, locale, path),
        sheet: { path: `/s/${open.slug}`, slot: open.slots.many, signUp: signUpButton(locale) },
        barLink: null,
      },
      {
        name: `in ${language}, closed, with your own sign-up`,
        path: `/s/${closed.slug}`,
        labels,
        shows: [view('closed'), view('edit')],
        goto: async (page, path) => {
          await remember(page.context(), closed.remembered);
          await gotoIn(page, locale, path);
        },
        sheet: null,
        barLink: view('editOrCancel'),
      },
      {
        name: `in ${language}, with a held slot`,
        path: `/s/${organizer.held.slug}`,
        labels,
        shows: [view('held')],
        goto: (page, path) => gotoIn(page, locale, path),
        sheet: null,
        barLink: null,
      },
      {
        name: `in ${language}, with a spot held for you`,
        path: `/s/${organizer.held.slug}`,
        labels,
        shows: [view('edit')],
        goto: async (page, path) => {
          await remember(page.context(), organizer.held.remembered);
          await gotoIn(page, locale, path);
        },
        sheet: null,
        barLink: view('editOrCancel'),
      },
    ];
  }),
];

/**
 * How many lines `el`'s text takes, and whether it spills out of its box. A
 * box of fixed width still measures the same with a label too long for it,
 * so its size alone can't show the label wrapping or spilling.
 */
function measureFit(el: Element): { lines: number; spills: boolean } {
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = [...range.getClientRects()]
    .filter((rect) => rect.width > 0)
    .map((rect) => rect.top)
    .sort((a, b) => a - b);
  const lines = tops.filter((top, i) => i === 0 || top - tops[i - 1]! > 2).length;
  return { lines, spills: el.scrollWidth > el.clientWidth };
}

/** How far `link` runs past the right edge of the text area of the bar it's in, in pixels. */
function pastItsBar(link: Element): number {
  const bar = link.parentElement!;
  const right = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
  return Math.round(link.getBoundingClientRect().right - right);
}

async function expectOneLine(target: Locator, where: string): Promise<void> {
  expect(await target.evaluate(measureFit), `"${await target.textContent()}" ${where}`).toEqual({
    lines: 1,
    spills: false,
  });
}

for (const { name, path, labels, shows, goto, sheet, barLink } of SIGNUPS) {
  const ACTIONS = [
    'button',
    'a[href*="/c/"]',
    ...Object.values(labels).map((label) => `span:text-is("${label}")`),
  ].join(', ');

  test.describe(`slot row layout ${name}`, () => {
    test('every action state occupies the same box, on a phone and on desktop', async ({
      page,
    }) => {
      for (const viewport of [PHONE, DESKTOP]) {
        await page.setViewportSize(viewport);
        await goto(page, path);

        const actions = page.locator('ul li').locator(ACTIONS);
        const count = await actions.count();
        expect(count, 'seed should render several slot rows').toBeGreaterThan(1);

        const widths = new Set<number>();
        for (let i = 0; i < count; i += 1) {
          const box = await actions.nth(i).boundingBox();
          expect(box).not.toBeNull();
          widths.add(Math.round(box!.width));
        }
        // The point of the change: Full, Held, Closed, Edit and Sign up are states of
        // one control and share a width, rather than a narrow label hugging the
        // row's edge beside a wider pill.
        expect([...widths], `one width at ${viewport.width}px`).toHaveLength(1);
      }
    });

    test('actions meet a 44px touch target on a phone, and stay compact on desktop', async ({
      page,
    }) => {
      await page.setViewportSize(PHONE);
      await goto(page, path);
      for (const action of await page.locator('ul li').locator(ACTIONS).all()) {
        const box = await action.boundingBox();
        // iOS HIG 44pt / Material 48dp. Sub-pixel rounding, hence the 0.5.
        expect(box!.height, 'phone touch target').toBeGreaterThanOrEqual(43.5);
      }

      await page.setViewportSize(DESKTOP);
      await goto(page, path);
      for (const action of await page.locator('ul li').locator(ACTIONS).all()) {
        const box = await action.boundingBox();
        // 36px: the height the real Sign-up button already was before this work.
        expect(box!.height, 'desktop stays compact').toBeLessThan(44);
      }
    });

    // The box is a fixed width, so a label too long for it wraps or spills
    // out while every box still measures the same.
    test('every action’s label fits its box on one line, down to 320px', async ({ page }) => {
      for (const viewport of [NARROW, PHONE, DESKTOP]) {
        await page.setViewportSize(viewport);
        await goto(page, path);
        const actions = page.locator('ul li').locator(ACTIONS);
        for (const label of shows) {
          await expect(actions.filter({ hasText: label }).first()).toBeVisible();
        }
        for (const action of await actions.all()) {
          await expectOneLine(action, `at ${viewport.width}px`);
        }
      }
    });

    // The Spots box is 80px wide, so a longer label wraps there and pushes its
    // input below the Notes input beside it. A closed signup has no sheet.
    if (sheet)
      test('the sign-up sheet’s field labels fit on one line, down to 320px', async ({ page }) => {
        for (const viewport of [NARROW, PHONE, DESKTOP]) {
          await page.setViewportSize(viewport);
          await goto(page, sheet.path);
          await page
            .locator('li')
            .filter({ hasText: sheet.slot })
            .getByRole('button', { name: sheet.signUp })
            .click();
          const dialog = page.getByRole('dialog');
          const notes = dialog.locator('input[name="notes"]');
          const spots = dialog.locator('input[name="quantity"]');
          await expect(spots, 'the sheet should ask how many spots').toBeVisible();

          const labels = dialog.locator('label > span:first-child');
          expect(await labels.count(), 'name, email, notes and spots').toBe(4);
          for (const label of await labels.all()) {
            await expectOneLine(label, `at ${viewport.width}px`);
          }
          const [notesBox, spotsBox] = [await notes.boundingBox(), await spots.boundingBox()];
          expect(Math.round(spotsBox!.y), `Notes and Spots line up at ${viewport.width}px`).toBe(
            Math.round(notesBox!.y),
          );
        }
      });

    // The bar names the slot, which can be one long word ("Gemeindezentrum"),
    // beside a link that keeps to one line. Together they can be wider than a
    // narrow phone, and the link used to be pushed out of the bar.
    if (barLink)
      test('the link in the bar for your own sign-up stays inside it, down to 320px', async ({
        page,
      }) => {
        for (const viewport of [NARROW, PHONE, DESKTOP]) {
          await page.setViewportSize(viewport);
          await goto(page, path);
          const link = page.locator('main').getByRole('link', { name: barLink, exact: true });
          await expectOneLine(link, `at ${viewport.width}px`);
          expect(await link.evaluate(pastItsBar), `at ${viewport.width}px`).toBeLessThanOrEqual(0);
        }
      });

    test('no horizontal overflow down to 320px', async ({ page }) => {
      for (const viewport of [NARROW, PHONE, DESKTOP]) {
        await page.setViewportSize(viewport);
        await goto(page, path);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow, `no overflow at ${viewport.width}px`).toBe(false);
      }
    });
  });
}

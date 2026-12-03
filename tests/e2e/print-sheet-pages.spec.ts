import { expect, test, type Page } from '@playwright/test';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { drawsText, pdfPages } from './helpers/pdf';
import { createListSignup, type ListSlot } from './helpers/signups';

// A signup's sheet on paper (src/app/s/[slug]/print), as Chromium prints it
// to PDF with the sheet's own margins: how many pages it takes on US Letter
// and A4, and whether the line that dates its counts ever prints alone on the
// last one, wherever the list ends on its page. `page.pdf` is Chromium's
// alone, so the other projects skip this file (playwright.config.ts).

/** CSS pixels in a millimetre. */
const MM = 96 / 25.4;
/** The sheet's own margin on every side (its `@page`). */
const MARGIN = 14 * MM;
/** What a page holds inside those margins, in CSS pixels. */
const PAPER = {
  Letter: { width: 8.5 * 96 - 2 * MARGIN, height: 11 * 96 - 2 * MARGIN },
  A4: { width: 210 * MM - 2 * MARGIN, height: 297 * MM - 2 * MARGIN },
} as const;
type Paper = keyof typeof PAPER;
const PAPERS = Object.keys(PAPER) as Paper[];

/** What each page of the sheet draws, printed on `paper`. */
async function printed(page: Page, paper: Paper): Promise<string[]> {
  return pdfPages(await page.pdf({ format: paper }));
}

/** Runs `run` with `css` added to the page, then takes it away again. */
async function withStyle<T>(page: Page, css: string, run: () => Promise<T>): Promise<T> {
  const tag = await page.addStyleTag({ content: css });
  try {
    return await run();
  } finally {
    await tag.evaluate((el) => el.parentNode?.removeChild(el));
  }
}

/** The sheet printed on `paper` with the dated line in its place but not drawn, which moves nothing. */
function printedUndated(page: Page, paper: Paper): Promise<string[]> {
  return withStyle(page, 'main footer { visibility: hidden !important; }', () =>
    printed(page, paper),
  );
}

/** Whether the dated line prints on a page of its own: the last page then shows no text at all. */
async function lineAlone(page: Page, paper: Paper): Promise<boolean> {
  return !drawsText((await printedUndated(page, paper)).at(-1) ?? '');
}

/**
 * The tops, in CSS pixels, at which the sheet prints its dated line alone:
 * the sheet is pushed down the first page in steps smaller than the line and
 * the gap above it, so the end of a list as short as a page lands everywhere
 * on it. A longer list's rows aren't split and start each page at its top,
 * so this moves the end of its last page by whole rows, if at all
 * (`strandedAtLengths`).
 */
async function strandedAt(page: Page, paper: Paper): Promise<number[]> {
  const stranded: number[] = [];
  for (let top = 0; top < PAPER[paper].height; top += 20) {
    const alone = await withStyle(page, `main { padding-top: ${top}px !important; }`, () =>
      lineAlone(page, paper),
    );
    if (alone) stranded.push(top);
  }
  return stranded;
}

/** A day `days` from today, as a date field stores it. */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** A sheet as small as most: seven slots on three days, with a time each. */
const SNACK_DUTY = {
  title: 'Snack duty: spring season',
  description:
    'Bring snacks for the under-10s after each home game. Fruit, water and something salty work best. Swap with someone if your day doesn’t suit.',
  byDate: true,
  slots: [
    { what: 'Fruit and water', date: dayFromNow(30), time: '09:00', capacity: 3 },
    { what: 'Granola bars', date: dayFromNow(30), time: '09:00', capacity: 1 },
    { what: 'Juice boxes', date: dayFromNow(37), time: '10:30', capacity: 1 },
    {
      what: 'Orange slices for both teams at halftime and after the final whistle',
      date: dayFromNow(37),
      time: '10:30',
      capacity: 20,
    },
    { what: 'Cleanup crew', date: dayFromNow(44), time: '11:00', capacity: null },
    { what: 'Cooler and ice', date: dayFromNow(44), time: '11:00', capacity: 2 },
    { what: 'Extra helper', date: dayFromNow(44), time: '11:00', capacity: null },
  ],
};

/** `count` slots on one day, each named `what` and its number. */
function day(count: number, what: string, days: number): ListSlot[] {
  return Array.from({ length: count }, (_, i) => ({
    what: `${what} ${i + 1}`,
    date: dayFromNow(days),
    capacity: 2,
  }));
}

/** A list a few pages long with no groups and a line a slot: trays for a bake sale. */
const BAKE_SALE = {
  title: 'Bake sale: trays to bring',
  description: 'One tray each, dropped at the hall by nine.',
  byDate: false,
  slots: Array.from({ length: 50 }, (_, i) => ({ what: `Tray of cookies ${i + 1}`, capacity: 1 })),
};

/** A long list on three days, of 12, 9 and 40 slots: the last runs on across pages. */
const LIBRARY = {
  title: 'Library shelving: three afternoons',
  description: 'Three afternoons at the school library.',
  byDate: true,
  slots: [
    ...day(12, 'Shelve returns, cart', 30),
    ...day(9, 'Cover new books, box', 37),
    ...day(40, 'Read-aloud helper, table', 44),
  ],
};

async function openSheet(page: Page, slug: string): Promise<void> {
  await page.goto(`/s/${slug}/print`);
  await expect(page.getByRole('main').locator('footer time')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/**
 * The lengths at which the sheet of `list` prints its dated line alone, and
 * those at which the line takes a page the rows don't need, on each paper:
 * printed with all its slots, then again each time its last slot is taken
 * away, down to `shortest` slots. Each slot taken away moves the end of the
 * list a row up its last page, so lengths that run through more rows than a
 * page holds put the end everywhere on it, the bottom too, where the line
 * doesn't fit under the rows. That's where it would print alone if nothing
 * kept it with them, so a sweep that never gets there tests nothing
 * (`turnsPage`).
 */
async function strandedAtLengths(
  page: Page,
  list: { slug: string; slotIds: string[] },
  shortest: number,
): Promise<{ alone: Record<Paper, number[]>; turnsPage: Record<Paper, number[]> }> {
  const alone: Record<Paper, number[]> = { Letter: [], A4: [] };
  const turnsPage: Record<Paper, number[]> = { Letter: [], A4: [] };
  for (let length = list.slotIds.length; length >= shortest; length -= 1) {
    if (length < list.slotIds.length) {
      const removed = await page.request.delete(`/api/slots/${list.slotIds[length]}`);
      expect(removed.ok(), await removed.text()).toBe(true);
    }
    await openSheet(page, list.slug);
    for (const paper of PAPERS) {
      const pages = await printedUndated(page, paper);
      if (!drawsText(pages.at(-1) ?? '')) alone[paper].push(length);
      const undated = await withStyle(page, 'main footer { display: none !important; }', () =>
        printed(page, paper),
      );
      if (pages.length > undated.length) turnsPage[paper].push(length);
    }
  }
  return { alone, turnsPage };
}

test.beforeEach(async ({ context }) => {
  await signInAsOwnOrganizer(context);
});

test('a small signup’s sheet fits one page on US Letter and on A4, with room to spare', async ({
  page,
}) => {
  const { slug } = await createListSignup(page.request, SNACK_DUTY);
  await openSheet(page, slug);
  for (const paper of PAPERS) {
    expect((await printed(page, paper)).length, `pages on ${paper}`).toBe(1);
    // Laid out as on the paper, to measure: its width, in print.
    const { width, height } = PAPER[paper];
    await page.setViewportSize({ width: Math.floor(width), height: 2000 });
    await page.emulateMedia({ media: 'print' });
    const sheet = await page
      .locator('main article')
      .evaluate((el) => el.getBoundingClientRect().height);
    // About 6 mm to spare, so a line that wraps differently still fits.
    expect(sheet, `the sheet’s height on ${paper}`).toBeLessThanOrEqual(height - 24);
    // The code stays big enough to scan from a step back: 45 mm or more.
    const code = await page
      .getByRole('figure')
      .locator('svg')
      .evaluate((el) => el.getBoundingClientRect().width);
    expect(code, `the code’s width on ${paper}`).toBeGreaterThanOrEqual(45 * MM);
    await page.emulateMedia({ media: null });
  }
});

test('the dated line stays with a short last group wherever the list ends', async ({ page }) => {
  test.slow();
  const { slug } = await createListSignup(page.request, SNACK_DUTY);
  await openSheet(page, slug);
  expect(await strandedAt(page, 'Letter'), 'tops where it prints alone on Letter').toEqual([]);
  expect(await strandedAt(page, 'A4'), 'tops where it prints alone on A4').toEqual([]);
});

for (const [shape, list, shortest] of [
  ['a list with no groups', BAKE_SALE, 26],
  ['a long last group', LIBRARY, 36],
] as const) {
  test(`the dated line never prints alone at the end of ${shape}, however long`, async ({
    page,
  }) => {
    test.slow();
    const made = await createListSignup(page.request, list);
    const { alone, turnsPage } = await strandedAtLengths(page, made, shortest);
    expect(alone, 'lengths at which it prints alone').toEqual({ Letter: [], A4: [] });
    for (const paper of PAPERS) {
      expect(turnsPage[paper], `lengths that fill the last page on ${paper}`).not.toEqual([]);
    }
  });
}

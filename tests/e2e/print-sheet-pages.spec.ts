import { expect, test, type Page } from '@playwright/test';
import { signInAsOwnOrganizer } from './helpers/own-organizer';
import { drawsText, pdfPages } from './helpers/pdf';
import { createDatedSignup, type DatedSlot } from './helpers/signups';

// A signup's sheet on paper (src/app/s/[slug]/print), as Chromium prints it
// to PDF with the sheet's own margins: how many pages it takes on US Letter
// and A4, and whether the line that dates its counts ever prints alone on the
// last one. `page.pdf` is Chromium's alone, so the other projects skip this
// file (playwright.config.ts).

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

/**
 * Whether the dated line prints on a page of its own: printed with the line
 * in its place but not drawn, which moves nothing, the last page then shows
 * no text at all.
 */
async function lineAlone(page: Page, paper: Paper): Promise<boolean> {
  const pages = await withStyle(page, 'main footer { visibility: hidden !important; }', () =>
    printed(page, paper),
  );
  return !drawsText(pages.at(-1) ?? '');
}

/**
 * The tops, in CSS pixels, at which the sheet prints its dated line alone:
 * the sheet is pushed down the first page in steps smaller than the line and
 * the gap above it, so the end of the list lands everywhere on its page.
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
function day(count: number, what: string, days: number): DatedSlot[] {
  return Array.from({ length: count }, (_, i) => ({
    what: `${what} ${i + 1}`,
    date: dayFromNow(days),
    time: '15:00',
    capacity: 2,
  }));
}

/** A long list, on three days of 12, 9 and 14 slots: the last runs on across pages. */
const LIBRARY = {
  title: 'Library shelving: three afternoons',
  description: 'Three afternoons at the school library.',
  slots: [
    ...day(12, 'Shelve returns, cart', 30),
    ...day(9, 'Cover new books, box', 37),
    ...day(14, 'Read-aloud helper, table', 44),
  ],
};

async function openSheet(
  page: Page,
  signup: Parameters<typeof createDatedSignup>[1],
): Promise<void> {
  const { slug } = await createDatedSignup(page.request, signup);
  await page.goto(`/s/${slug}/print`);
  await expect(page.getByRole('main').locator('footer time')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test.beforeEach(async ({ context }) => {
  await signInAsOwnOrganizer(context);
});

test('a small signup’s sheet fits one page on US Letter and on A4, with room to spare', async ({
  page,
}) => {
  await openSheet(page, SNACK_DUTY);
  for (const paper of ['Letter', 'A4'] as const) {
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
  await openSheet(page, SNACK_DUTY);
  expect(await strandedAt(page, 'Letter'), 'tops where it prints alone on Letter').toEqual([]);
  expect(await strandedAt(page, 'A4'), 'tops where it prints alone on A4').toEqual([]);
});

test('the dated line stays with the last row of a long last group wherever it ends', async ({
  page,
}) => {
  test.slow();
  await openSheet(page, LIBRARY);
  expect(await strandedAt(page, 'Letter'), 'tops where it prints alone on Letter').toEqual([]);
  expect(await strandedAt(page, 'A4'), 'tops where it prints alone on A4').toEqual([]);
});

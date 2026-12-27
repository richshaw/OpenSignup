import type { Locator, Page } from '@playwright/test';
import { helpImagePath } from '@/help/screenshots';
import type { CatalogLocale } from '@/i18n/config';

/**
 * Set by `pnpm help:screenshots`. Without it both functions return at once,
 * so CI and an ordinary e2e run leave the articles' pictures as they are.
 */
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';

/** How much of the page to show around the targets, in CSS pixels. */
type Padding = number | { top: number; right: number; bottom: number; left: number };

/** Gives late fonts, a moving focus ring and the "Saved" note time to finish. */
const settle = (page: Page) => page.waitForTimeout(300);

/** What both kinds of picture have in common: the file, and nothing caught mid-animation. */
const output = (locale: CatalogLocale, slug: string, name: string) => ({
  path: `public${helpImagePath(locale, slug, name)}`,
  animations: 'disabled' as const,
});

/**
 * Takes a picture for the help article `slug` of the smallest part of the page
 * with all of `targets` in it, and `pad` around that. It goes to
 * `public/help/<slug>/<name>.png` for English and to
 * `public/help/<locale>/<slug>/<name>.png` for any other language.
 *
 * Every target has to be showing. One further down the page than the screen
 * reaches is fine; one scrolled out of sight inside a panel is not.
 */
export async function helpShot(
  page: Page,
  slug: string,
  targets: Locator[],
  name: string,
  pad: Padding = 16,
  locale: CatalogLocale = 'en',
): Promise<void> {
  if (!CAPTURE) return;
  await settle(page);

  const boxes = [];
  for (const target of targets) {
    // Asked first because boundingBox() would wait for a missing element until
    // the test timed out, and then not say which picture it was for.
    const box = (await target.isVisible()) ? await target.boundingBox() : null;
    if (!box) throw new Error(`Help picture ${slug}/${name} (${locale}): no ${target} on the page`);
    boxes.push(box);
  }

  const around = typeof pad === 'number' ? { top: pad, right: pad, bottom: pad, left: pad } : pad;
  // Boxes are measured from the corner of the screen, a full-page picture from
  // the corner of the page.
  const scrolled = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  // Out to whole pixels: at 2x the file is then exactly twice the width and
  // height the article gives, which a fraction of a pixel would throw off.
  const left = Math.floor(Math.min(...boxes.map((b) => b.x)) + scrolled.x - around.left);
  const top = Math.floor(Math.min(...boxes.map((b) => b.y)) + scrolled.y - around.top);
  const right = Math.ceil(Math.max(...boxes.map((b) => b.x + b.width)) + scrolled.x + around.right);
  const bottom = Math.ceil(
    Math.max(...boxes.map((b) => b.y + b.height)) + scrolled.y + around.bottom,
  );

  await page.screenshot({
    ...output(locale, slug, name),
    fullPage: true,
    clip: { x: left, y: top, width: right - left, height: bottom - top },
  });
}

/**
 * Takes a picture for the help article `slug` of `target` alone, edge to edge,
 * scrolling to it if need be. The file goes where `helpShot` puts its own:
 * `public/help/<slug>/<name>.png`, with the language's folder before the slug
 * for any but English.
 */
export async function helpElementShot(
  page: Page,
  slug: string,
  target: Locator,
  name: string,
  locale: CatalogLocale = 'en',
): Promise<void> {
  if (!CAPTURE) return;
  await settle(page);
  await target.screenshot(output(locale, slug, name));
}

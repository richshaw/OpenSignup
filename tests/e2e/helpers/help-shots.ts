import type { Locator, Page } from '@playwright/test';
import { helpImagePath } from '@/help/screenshots';
import type { CatalogLocale } from '@/i18n/config';

/**
 * Set by `pnpm help:screenshots`. Without it both functions return at once,
 * so CI and an ordinary e2e run leave the articles' pictures as they are.
 */
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';

/** A number of CSS pixels for each side of a box: a margin, or where its edges are. */
type Sides = { top: number; right: number; bottom: number; left: number };

/** Gives late fonts, a moving focus ring and the "Saved" note time to finish. */
const settle = (page: Page) => page.waitForTimeout(300);

/** What both kinds of picture have in common: the file, and nothing caught mid-animation. */
const output = (locale: CatalogLocale, slug: string, name: string) => ({
  path: `public${helpImagePath(locale, slug, name)}`,
  animations: 'disabled' as const,
});

/** The margin `pad` asks for on each side: one number means the same all round. */
function marginOf(pad: number | Sides): Sides {
  if (typeof pad !== 'number') return pad;
  return { top: pad, right: pad, bottom: pad, left: pad };
}

/** Where the edges are of the smallest box with every one of `boxes` in it. */
function edgesAround(boxes: { x: number; y: number; width: number; height: number }[]): Sides {
  const edges = { top: Infinity, right: -Infinity, bottom: -Infinity, left: Infinity };
  for (const { x, y, width, height } of boxes) {
    edges.top = Math.min(edges.top, y);
    edges.right = Math.max(edges.right, x + width);
    edges.bottom = Math.max(edges.bottom, y + height);
    edges.left = Math.min(edges.left, x);
  }
  return edges;
}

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
  pad: number | Sides = 16,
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

  const edges = edgesAround(boxes);
  const margin = marginOf(pad);
  // The edges are measured from the corner of the screen, a full-page picture
  // from the corner of the page.
  const scrolled = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  // Outwards to whole pixels: at 2x the file is then exactly twice the width
  // and height the article gives, which a fraction of a pixel would throw off.
  const start = {
    x: Math.floor(scrolled.x + edges.left - margin.left),
    y: Math.floor(scrolled.y + edges.top - margin.top),
  };
  const end = {
    x: Math.ceil(scrolled.x + edges.right + margin.right),
    y: Math.ceil(scrolled.y + edges.bottom + margin.bottom),
  };

  await page.screenshot({
    ...output(locale, slug, name),
    fullPage: true,
    clip: { ...start, width: end.x - start.x, height: end.y - start.y },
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

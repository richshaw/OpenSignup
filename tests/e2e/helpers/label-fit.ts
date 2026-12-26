import { expect, type Locator } from '@playwright/test';

/**
 * How many lines the text in `el` takes, and whether `el` cuts it off: its
 * content is wider than its box, as a label too long for a button of fixed
 * width, or one that `truncate` ends with "…", is. Lines are counted from
 * its text alone, so an icon beside a label isn't taken for a line of its
 * own, and from text people can see: words only a screen reader hears
 * (`sr-only`, a box 1px square) are on no line. Runs in the page.
 */
function measureLabel(el: Element): { lines: number; spills: boolean } {
  const tops: number[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const box = node.parentElement?.getBoundingClientRect();
    if (box && box.width <= 1 && box.height <= 1) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width > 0) tops.push(rect.top);
  }
  tops.sort((a, b) => a - b);
  const lines = tops.filter((top, i) => i === 0 || top - tops[i - 1]! > 2).length;
  return { lines, spills: el.scrollWidth > el.clientWidth };
}

/** Checks `target`'s label is on one line and fits its box. */
export async function expectOneLine(target: Locator, where: string): Promise<void> {
  expect(await target.evaluate(measureLabel), `"${await target.textContent()}" ${where}`).toEqual({
    lines: 1,
    spills: false,
  });
}

/**
 * How far the text in `el` runs past each edge of its box, and how far its
 * middle is from the box's, in pixels. Runs in the page.
 */
function measureSpill(el: Element): { past: number; offCentre: number } {
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const middle = (box.left + box.right) / 2;
  const offsets = Array.from(range.getClientRects(), (line) =>
    Math.abs((line.left + line.right) / 2 - middle),
  );
  return {
    past: Math.max(
      box.left - text.left,
      text.right - box.right,
      box.top - text.top,
      text.bottom - box.bottom,
    ),
    offCentre: Math.max(...offsets),
  };
}

/** Checks `target`'s label, on however many lines, is centred and inside its box. */
export async function expectInside(target: Locator, where: string): Promise<void> {
  const label = `"${await target.textContent()}" ${where}`;
  const { past, offCentre } = await target.evaluate(measureSpill);
  expect(past, `${label} stays inside its button`).toBeLessThanOrEqual(0);
  expect(offCentre, `${label} is centred`).toBeLessThanOrEqual(3);
}

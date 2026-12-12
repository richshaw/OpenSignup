import type { Page } from '@playwright/test';

/**
 * Requests, from now on, in which the client router has the server render
 * `pathname` for it: `RSC: 1` and not a prefetch. A link into another root
 * layout must make none: the router throws that render away and loads the
 * whole page, so the page, and the view it records, is rendered twice.
 */
export function routerRendersOf(page: Page, pathname: string): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const headers = request.headers();
    if (
      new URL(request.url()).pathname === pathname &&
      headers['rsc'] === '1' &&
      headers['next-router-prefetch'] === undefined
    ) {
      seen.push(request.url());
    }
  });
  return seen;
}

/**
 * Has next/link prefetch nothing on the pages `page` loads from now on, as
 * when a link is followed before its prefetch has come back. Next prefetches
 * a link once an IntersectionObserver reports it on screen, and this one never
 * reports anything. With a prefetch in hand, a next/link into another root
 * layout goes straight to the full load; without one, it has the page
 * rendered for the router first. So a test of a link with no query, which
 * Next prefetches, needs this to see what a plain link avoids.
 */
export async function withoutLinkPrefetch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.IntersectionObserver = class {
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds = [];
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;
  });
}

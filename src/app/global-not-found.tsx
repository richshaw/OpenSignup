import type { Metadata } from 'next';
import { INSTANCE_NAME } from '@/lib/site-config';
import { withSiteName } from '@/lib/tab-title';
import { NOT_FOUND_PAGE } from './not-found-message';
import { RootShell, rootMetadata, rootViewport } from './root-shell';
import { SiteNotFound } from './site-not-found';

export const metadata: Metadata = {
  ...rootMetadata,
  title: withSiteName(NOT_FOUND_PAGE.tabTitle, INSTANCE_NAME),
};
export const viewport = rootViewport;

/**
 * What an address no page matches gets, with a 404 (`globalNotFound` in
 * next.config.mjs). With several root layouts and none above them, nothing else
 * could give it a `<html lang>`. It renders outside every layout, so it brings
 * its own shell, and it's prerendered. A `notFound()` from a page renders the
 * nearest not-found page instead, inside the page's own root layout: a
 * signup's pages have theirs (`s/[slug]/not-found.tsx`), and a home page
 * address in a language that has none gets this same page
 * (`(home)/localized-home.tsx`).
 */
export default function GlobalNotFound() {
  return (
    <RootShell lang="en">
      <SiteNotFound />
    </RootShell>
  );
}

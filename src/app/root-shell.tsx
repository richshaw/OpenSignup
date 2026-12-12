import type { Metadata, Viewport } from 'next';
import { openGraphLocale, type CatalogLocale } from '@/i18n/config';
import { SHARE_IMAGES } from '@/lib/seo';
import { APP_ORIGIN, INSTANCE_NAME } from '@/lib/site-config';
import { withSiteName } from '@/lib/tab-title';
import { inter } from './fonts';
import './globals.css';

// What the root layouts share: `(site)/layout.tsx` (home, help, legal), the
// home page in each other language, `(home)/<code>/layout.tsx`, the
// organizer's three, `(organizer)/app/layout.tsx` (the organizer app),
// `(organizer)/oauth/layout.tsx` (OAuth consent) and
// `(organizer)/login/layout.tsx` (sign-in), and `s/[slug]/layout.tsx` (a
// signup's pages), plus `global-not-found.tsx`. Each is a root layout so it
// can set `<html lang>` itself: the organizer's pages in the organizer's
// language, the sign-in pages in the site's without reading a session, and a
// signup's pages in the signup's language, while help and legal stay static.
// One layout above every page couldn't see a signup's slug or tell sign-in
// from the pages after it, and reading the request there would make every
// page dynamic. Moving between root layouts is a full page load.

// Kept under 160 characters so search engines don't truncate it, and over 110
// so crawlers (Ahrefs, Screaming Frog) don't flag it as too thin.
const DESCRIPTION =
  'Ad-free, open-source sign-up coordination for potlucks, volunteer shifts, snack rotations, and carpools. Share a link — participants need no account.';

/**
 * Every root layout exports this as its `metadata`.
 *
 * It names the share image (`SHARE_IMAGES`), so a page that sets no `openGraph`
 * or `twitter` of its own inherits these, image included. The image files are
 * plain static files in `public/`, not metadata files in `src/app/`: there
 * Next would attach them to the `src/app` segment, which has no layout and so
 * no `metadataBase`, and warn on every build and server start that it used
 * localhost for them, when the `openGraph` and `twitter` below, one segment
 * down, replace them anyway.
 */
export const rootMetadata: Metadata = {
  metadataBase: new URL(APP_ORIGIN),
  title: {
    default: INSTANCE_NAME,
    template: withSiteName('%s', INSTANCE_NAME),
  },
  description: DESCRIPTION,
  applicationName: INSTANCE_NAME,
  // No `url`: a page that sets no openGraph of its own then gives no og:url,
  // rather than the home page's. Public pages set theirs (`pageMetadata`).
  openGraph: {
    type: 'website',
    siteName: INSTANCE_NAME,
    locale: openGraphLocale('en'),
    title: INSTANCE_NAME,
    description: DESCRIPTION,
    images: SHARE_IMAGES.openGraph,
  },
  twitter: {
    card: 'summary_large_image',
    title: INSTANCE_NAME,
    description: DESCRIPTION,
    images: SHARE_IMAGES.twitter,
  },
};

/** Every root layout exports this as its `viewport`. */
export const rootViewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#0b1220',
};

/** The `<html>` and `<body>` every root layout renders, in the page's language. */
export function RootShell({ lang, children }: { lang: CatalogLocale; children: React.ReactNode }) {
  return (
    <html lang={lang} className={inter.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-surface text-ink antialiased">{children}</body>
    </html>
  );
}

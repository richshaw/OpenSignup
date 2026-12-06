import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { HomePage, homeMetadata } from '@/app/(site)/_components/HomePage';
import type { CatalogLocale } from '@/i18n/config';
import { homeLocaleAt } from '@/i18n/locale';
import { inviteRef } from '@/lib/landing-cta';
import { recordLandingView, trackAfterResponse } from '@/lib/view-tracker';
import { NOT_FOUND_PAGE } from '../not-found-message';
import { RootShell } from '../root-shell';
import { SiteNotFound } from '../site-not-found';

/*
 * The home page in each language but English, at its own address (`/sv`):
 * a folder per language here, each with a layout, a page and a not-found
 * page that hand their language to these. A folder per language, rather than
 * one `[locale]` segment, because a dynamic segment at the top would take
 * every one-segment address (`/no-such-page`) from the site's prerendered
 * 404 (`global-not-found.tsx`). A test in ./localized-home.test.ts fails
 * while a language with a catalog has no folder.
 *
 * Whether the language has a page is decided on each request (`homeLocaleAt`),
 * never at build time, so the e2e run's server shows one that hasn't shipped
 * without a build of its own.
 */

/** The root layout for `code`'s home page: in that language, or English for the 404. */
export function HomeLayout({ code, children }: { code: CatalogLocale; children: React.ReactNode }) {
  return <RootShell lang={homeLocaleAt(code) ?? 'en'}>{children}</RootShell>;
}

/** `code`'s home page's metadata, or none where it has no page. */
export function homeMetadataAt(code: CatalogLocale): Metadata {
  const locale = homeLocaleAt(code);
  return locale ? homeMetadata(locale) : {};
}

type SearchParams = Promise<{ ref?: string | string[] }>;

/**
 * The home page in `code`'s language, once it has shipped to `site`, else
 * the site's 404. As `/` does, it records the view and carries the visitor's
 * ref (see `src/app/(site)/page.tsx`).
 */
export async function LocalizedHomePage({
  code,
  searchParams,
}: {
  code: CatalogLocale;
  searchParams: SearchParams;
}) {
  // Rendered on each request: the build mustn't prerender the 404 it gets
  // for a language that hasn't shipped.
  await connection();
  const locale = homeLocaleAt(code);
  if (!locale) notFound();
  const ref = inviteRef((await searchParams).ref);
  await trackAfterResponse(recordLandingView, { ref });
  return <HomePage locale={locale} cameFrom={ref} />;
}

/** What a home page address shows while its language has no page: the site's 404. */
export const homeNotFoundMetadata: Metadata = { title: NOT_FOUND_PAGE.tabTitle };
export const HomeNotFound = SiteNotFound;

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { PublicPageFrame } from '@/components/public-page-frame';
import { HelpIndex, helpIndexMetadata } from '@/help/index-page';
import type { CatalogLocale } from '@/i18n/config';
import { homeLocaleAt } from '@/i18n/locale';

/*
 * Help in each language but English, at `/<code>/help` and
 * `/<code>/help/<slug>`, under that language's home page folder (see
 * ./localized-home.tsx), so its root layout is the language's. Like the home
 * page there, a language has help once it has shipped to `site`
 * (`homeLocaleAt`), decided on each request, and an article has a page in it
 * once it's `translated` (src/help/articles.ts); anything else is the site's
 * 404. English help stays prerendered at `/help`. The article page is
 * ./localized-help-article.tsx, apart, since it brings every article's body.
 */

/** The frame around `code`'s help pages, in that language. */
export function HelpLayout({ code, children }: { code: CatalogLocale; children: React.ReactNode }) {
  return <PublicPageFrame locale={homeLocaleAt(code) ?? 'en'}>{children}</PublicPageFrame>;
}

/** `code`'s help index's metadata, or none where it has no page. */
export function helpIndexMetadataAt(code: CatalogLocale): Metadata {
  const locale = homeLocaleAt(code);
  return locale ? helpIndexMetadata(locale) : {};
}

/** The help index in `code`'s language, once it has shipped to `site`, else the site's 404. */
export async function LocalizedHelpIndex({ code }: { code: CatalogLocale }) {
  // Rendered on each request: the build doesn't know the e2e run's languages.
  await connection();
  const locale = homeLocaleAt(code);
  if (!locale) notFound();
  return <HelpIndex locale={locale} />;
}

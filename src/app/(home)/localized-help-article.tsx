import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { HelpArticlePage, helpArticleMetadata } from '@/help/article-page';
import { articleReadsIn, findHelpArticle } from '@/help/articles';
import type { CatalogLocale } from '@/i18n/config';
import { homeLocaleAt } from '@/i18n/locale';

/* A help article in each language but English: see ./localized-help.tsx. */

type SlugParams = Promise<{ slug: string }>;

/** The article at `slug`, if it reads in `code`'s language, or none. */
function articleAt(code: CatalogLocale, slug: string) {
  const article = findHelpArticle(slug);
  return article && articleReadsIn(article, code) ? article : undefined;
}

/** An article's metadata in `code`'s language, or none where it has no page. */
export async function helpArticleMetadataAt(
  code: CatalogLocale,
  params: SlugParams,
): Promise<Metadata> {
  const locale = homeLocaleAt(code);
  const article = articleAt(code, (await params).slug);
  return locale && article ? helpArticleMetadata(locale, article) : {};
}

/** An article in `code`'s language, where both have shipped, else the site's 404. */
export async function LocalizedHelpArticle({
  code,
  params,
}: {
  code: CatalogLocale;
  params: SlugParams;
}) {
  await connection();
  const locale = homeLocaleAt(code);
  const article = articleAt(code, (await params).slug);
  if (!locale || !article) notFound();
  return <HelpArticlePage locale={locale} article={article} />;
}

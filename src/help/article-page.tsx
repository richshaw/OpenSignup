import type { Metadata } from 'next';
import Link from 'next/link';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { helpAlternates, helpPathIn, pageMetadata } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';
import type { HelpArticle } from './articles';
import { HELP_BODIES } from './bodies';
import { HelpContact } from './contact';
import { helpArticleText, helpLocales } from './index-page';

/** An article's metadata in `locale`. */
export function helpArticleMetadata(locale: CatalogLocale, article: HelpArticle): Metadata {
  const { title, description } = helpArticleText(locale, article);
  return pageMetadata({
    path: helpPathIn(locale, article.slug),
    title,
    description,
    siteName: INSTANCE_NAME,
    locale,
    languages: helpAlternates(helpLocales(locale, article), article.slug),
  });
}

/** An article in `locale`, under a link back to the index. */
export function HelpArticlePage({
  locale,
  article,
}: {
  locale: CatalogLocale;
  article: HelpArticle;
}) {
  const t = getServerTranslator(locale, 'site.help');
  const { Body } = HELP_BODIES[article.slug];
  return (
    <>
      <header className="space-y-2">
        <Link
          href={helpPathIn(locale)}
          className="text-sm text-ink-muted transition hover:text-ink"
        >
          {t('title')}
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">
          {helpArticleText(locale, article).title}
        </h1>
      </header>
      <Body locale={locale} />
      <HelpContact locale={locale} />
    </>
  );
}

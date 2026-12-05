import type { Metadata } from 'next';
import Link from 'next/link';
import { type CatalogLocale, SHIPPED } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { helpAlternates, helpPathIn, pageMetadata } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';
import { type HelpArticle, helpArticlesIn } from './articles';
import { HelpContact } from './contact';

/*
 * The help index in any language, and what the article page shares with it
 * (./article-page.tsx), which imports every article's body, so it stays out
 * of the index's module. The help pages are `/help` and `/help/<slug>` in English
 * (`src/app/(site)/(help)`), and the same under each other language's code
 * (`src/app/(home)/<code>/help`), whose root layout is that language's. The
 * words are `site.help` in the catalog; each article's are its section of
 * `site.help.articles`.
 */

/**
 * The languages a help page is offered in, `locale` among them: those
 * shipped to `site`, and `locale` itself, which the e2e run may show before
 * it ships (`homeLocaleAt`). Only English, for an article that isn't
 * translated.
 */
export function helpLocales(locale: CatalogLocale, article?: HelpArticle): CatalogLocale[] {
  if (article && !article.translated) return ['en'];
  const shipped: readonly CatalogLocale[] = SHIPPED.site;
  return shipped.includes(locale) ? [...shipped] : [...shipped, locale];
}

/** An article's title, summary and description in `locale`. */
export function helpArticleText(locale: CatalogLocale, article: HelpArticle) {
  const t = getServerTranslator(locale, 'site.help.articles');
  return {
    title: t(`${article.key}.title`),
    summary: t(`${article.key}.summary`),
    description: t(`${article.key}.description`),
  };
}

/** The help index's metadata in `locale`. */
export function helpIndexMetadata(locale: CatalogLocale): Metadata {
  const t = getServerTranslator(locale, 'site.help');
  return pageMetadata({
    path: helpPathIn(locale),
    title: t('title'),
    description: t('description'),
    siteName: INSTANCE_NAME,
    locale,
    languages: helpAlternates(helpLocales(locale)),
  });
}

/** The help index in `locale`: every article that reads in it, in order. */
export function HelpIndex({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help');
  return (
    <>
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-ink-muted">{t('intro')}</p>
      </header>

      <ul className="divide-y divide-surface-sunk overflow-hidden rounded-xl border border-surface-sunk bg-white">
        {helpArticlesIn(locale).map((article) => {
          const { title, summary } = helpArticleText(locale, article);
          return (
            <li key={article.slug}>
              <Link
                href={helpPathIn(locale, article.slug)}
                className="block px-5 py-4 transition hover:bg-surface-raised"
              >
                <p className="font-medium">{title}</p>
                <p className="text-sm text-ink-muted">{summary}</p>
              </Link>
            </li>
          );
        })}
      </ul>

      <HelpContact locale={locale} />
    </>
  );
}

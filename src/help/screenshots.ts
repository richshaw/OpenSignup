import type { CatalogLocale } from '@/i18n/config';

/**
 * Where a help article's screenshot `name` is served: `/help/<slug>/` for
 * English, and `/help/<code>/<slug>/` for each other language, each taken by
 * the article's walkthrough in that language (`pnpm help:screenshots`). The
 * files are under `public/`. No other imports: the Playwright runner loads
 * this file too.
 */
export function helpImagePath(
  locale: CatalogLocale,
  slug: string,
  name: string,
): `/help/${string}.png` {
  return locale === 'en' ? `/help/${slug}/${name}.png` : `/help/${locale}/${slug}/${name}.png`;
}

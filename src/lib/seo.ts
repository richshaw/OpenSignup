/**
 * Pure SEO helpers, kept out of the route files so the logic is unit-testable
 * (the `app/robots.ts` / `app/sitemap.ts` route files are thin wrappers that
 * pass `APP_ORIGIN` in). No `process.env` reads here — origin is a parameter.
 */
import type { Metadata, MetadataRoute } from 'next';
import { articleReadsIn, findHelpArticle, HELP_ARTICLES, type HelpSlug } from '@/help/articles';
import { type CatalogLocale, isShipped, openGraphLocale, SHIPPED } from '@/i18n/config';
import { withSiteName } from '@/lib/tab-title';

/**
 * Public, indexable routes that belong in `sitemap.xml`. `''` is the landing
 * page. Authed (`/app`), API (`/api`) and private participant (`/s/*`) routes
 * are deliberately excluded — `/s/*` carries a `noindex` meta tag instead.
 */
export const INDEXABLE_ROUTES: readonly string[] = [
  '',
  '/privacy',
  '/terms',
  '/cookies',
  '/help',
  ...HELP_ARTICLES.map((a) => `/help/${a.slug}`),
];

// The share image files (`public/opengraph-image.png`, the same picture as
// `twitter-image.png`, made by `scripts/generate-og-image.mjs`). `seo.test.ts`
// checks the size against the files.
export const SHARE_IMAGE = {
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: 'OpenSignup — sign-up sheets, redone. Ad-free, with no accounts for participants.',
} as const;

/** `SHARE_IMAGE` as `openGraph.images` and `twitter.images` take it. */
export const SHARE_IMAGES = {
  openGraph: [{ url: '/opengraph-image.png', ...SHARE_IMAGE }],
  twitter: [{ url: '/twitter-image.png', ...SHARE_IMAGE }],
};

/**
 * Metadata for a public page: its title, description and canonical URL, with
 * `openGraph` and `twitter` objects that say the same. Next merges metadata
 * shallowly, so a page that sets neither inherits the root layout's whole
 * (`rootMetadata` in src/app/root-shell.tsx), and every link preview of it
 * reads as the site's. Setting them replaces the root layout's objects
 * wholesale, so this re-states type, siteName, locale, card and the share
 * image.
 */
export function pageMetadata(page: {
  path: string;
  title: string;
  description: string;
  siteName: string;
  /** Set when `title` has the site's name in it already, so it isn't added again. */
  absoluteTitle?: boolean;
  /** The page's language, for link previews. English unless given. */
  locale?: CatalogLocale;
  /** The same page in each language it has, as `hreflang` alternates (`homeAlternates`). */
  languages?: Record<string, string> | undefined;
}): Metadata {
  const fullTitle = page.absoluteTitle ? page.title : withSiteName(page.title, page.siteName);
  return {
    // A plain title is finished by the layout's template, which adds the site's name.
    title: page.absoluteTitle ? { absolute: page.title } : page.title,
    description: page.description,
    alternates: {
      canonical: page.path,
      ...(page.languages ? { languages: page.languages } : {}),
    },
    openGraph: {
      type: 'website',
      siteName: page.siteName,
      locale: openGraphLocale(page.locale ?? 'en'),
      url: page.path,
      title: fullTitle,
      description: page.description,
      images: SHARE_IMAGES.openGraph,
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: page.description,
      images: SHARE_IMAGES.twitter,
    },
  };
}

/**
 * The home page's address in `locale`: English's is `/`, and every other
 * language's is its code (`/sv`), so no link already shared changes.
 */
export function homePathIn(locale: CatalogLocale): string {
  return locale === 'en' ? '/' : `/${locale}`;
}

/**
 * The home page in each of `locales`, as `hreflang` alternates
 * (`alternates.languages`), with `/` as the page for any other language
 * (`x-default`). Undefined for one language, which has no other to name.
 */
export function homeAlternates(
  locales: readonly CatalogLocale[],
): Record<string, string> | undefined {
  return alternatesFor(locales, homePathIn);
}

/**
 * A help page's address in `locale`: `/help`, or `/help/<slug>` for an
 * article, in English, and the same under the language's code in every other
 * (`/sv/help/<slug>`). Slugs and the word `help` stay English in every
 * language, so one slug names an article everywhere.
 */
export function helpPathIn(locale: CatalogLocale, slug?: string): string {
  const index = locale === 'en' ? '/help' : `/${locale}/help`;
  return slug ? `${index}/${slug}` : index;
}

/**
 * Where a Help link goes for someone reading in `locale`: help in that
 * language once it has shipped to `site`, else English help, at `/help`.
 * The organizer app's header passes the organizer's language, and the site
 * footer its page's.
 */
export function helpLinkFor(locale: CatalogLocale): string {
  return helpPathIn(isShipped('site', locale) ? locale : 'en');
}

/**
 * Where a link to the help article at `slug` goes for someone reading in
 * `locale`: the article in that language once the language has shipped to
 * `site` and the article is translated, else the English article. The
 * organizer app passes the organizer's language.
 */
export function helpArticleLinkFor(locale: CatalogLocale, slug: HelpSlug): string {
  const article = findHelpArticle(slug);
  const readsIn =
    isShipped('site', locale) && article !== undefined && articleReadsIn(article, locale);
  return helpPathIn(readsIn ? locale : 'en', slug);
}

/**
 * A help page (the index, or the article at `slug`) in each of `locales`, as
 * `hreflang` alternates, with English's as the page for any other language.
 * Undefined for one language.
 */
export function helpAlternates(
  locales: readonly CatalogLocale[],
  slug?: string,
): Record<string, string> | undefined {
  return alternatesFor(locales, (locale) => helpPathIn(locale, slug));
}

function alternatesFor(
  locales: readonly CatalogLocale[],
  pathIn: (locale: CatalogLocale) => string,
): Record<string, string> | undefined {
  if (locales.length < 2) return undefined;
  return {
    ...Object.fromEntries(locales.map((locale) => [locale, pathIn(locale)])),
    'x-default': pathIn('en'),
  };
}

/**
 * `sitemap.xml`'s entries: every page in `INDEXABLE_ROUTES`, each followed
 * by its address in every other language shipped to `site` (`siteLocales`)
 * where it has one: the home page, the help index, and each help article
 * whose text is in the catalog (`translated`).
 */
export function buildSitemap(
  origin: string,
  siteLocales: readonly CatalogLocale[] = SHIPPED.site,
): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const others = siteLocales.filter((locale) => locale !== 'en');
  const homes = others.map((locale) => homePathIn(locale));
  const paths = INDEXABLE_ROUTES.flatMap((path) => [path, ...translationsOf(path, others)]);
  return paths.map((path) => ({
    url: `${origin}${path || '/'}`,
    lastModified,
    changeFrequency: 'monthly',
    priority: path === '' || homes.includes(path) ? 1 : 0.5,
  }));
}

/** The addresses of the page at `path` in each of `locales`, where it has one. */
function translationsOf(path: string, locales: readonly CatalogLocale[]): string[] {
  if (path === '') return locales.map((locale) => homePathIn(locale));
  if (path === helpPathIn('en')) return locales.map((locale) => helpPathIn(locale));
  const article = HELP_ARTICLES.find((a) => path === helpPathIn('en', a.slug));
  if (!article) return [];
  return locales
    .filter((locale) => articleReadsIn(article, locale))
    .map((locale) => helpPathIn(locale, article.slug));
}

export function buildRobots(origin: string): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // `/apple-icon.png` is listed explicitly so it isn't swept up by the
      // `/app` prefix below. Longest-match wins for every major crawler that
      // implements `Allow` (Google, Bing, etc.) — and unlike `$`, this is in
      // the original RFC 9309 robots spec, so strict implementations honor it
      // too. `/` is kept for clarity (it's also the default).
      allow: ['/', '/apple-icon.png'],
      // Plain `/app` prefix covers both the exact authed landing (`/app`) and
      // the authed subtree (`/app/...`) for *every* crawler, including those
      // that don't understand the `$` end-of-URL extension. `/api/` covers
      // JSON endpoints. Private participant pages (`/s/*`) are intentionally
      // NOT disallowed: they rely on a `noindex` meta tag, which a crawler
      // can only honor if it's allowed to fetch the page.
      disallow: ['/app', '/api/'],
    },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}

type JsonLd = Record<string, unknown>;

/**
 * Structured data for the landing page: a `WebSite` node plus the `Organization`
 * that publishes it, combined in an `@graph`.
 *
 * Deliberately NOT a `SoftwareApplication`. Google's software-app rich result
 * requires `aggregateRating` or `review` in addition to `name` and `offers`, and
 * emitting the type without one is a hard validation error in the Rich Results
 * Test (Ahrefs reports it as "structured data has Google rich results
 * validation error"). We have no review data and won't invent any, so we
 * describe the site and its publisher instead — both are rating-free types.
 */
export function buildLandingJsonLd(origin: string, name: string, description: string): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name,
        url: origin,
        description,
        publisher: { '@id': `${origin}/#organization` },
      },
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name,
        url: origin,
        description,
      },
    ],
  };
}

/**
 * Serialize JSON-LD for injection via `dangerouslySetInnerHTML`. Escapes each
 * `<` to its `\u003c` unicode escape so a literal `</script>` in any string
 * field cannot break out of the surrounding `<script>` tag.
 */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

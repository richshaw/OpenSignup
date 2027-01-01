/**
 * The help articles served at `/help/[slug]` (and, in each other language,
 * at `/<code>/help/[slug]`), in the order the index lists them. Slugs and
 * catalog keys only, with no JSX and no words, so the sitemap can read it
 * without pulling in page bodies or catalogs. Each article's title, summary
 * and description are in the catalog under `site.help.articles.<key>`
 * (`helpArticleText`); its body lives in `src/help/articles/` and is wired up
 * in `bodies.tsx`, whose `Record<HelpSlug, …>` type makes a missing body a
 * type error. How to write one: `docs/writing-help.md`.
 */
export interface HelpArticleMeta {
  slug: string;
  /**
   * The article's section of the catalog, `site.help.articles.<key>`, which
   * holds its `title` (the task, in the reader's words, starting with a
   * verb), `summary` (one sentence: what the reader has when they finish)
   * and `description` (the page's meta description, for search results and
   * link previews: between 110 and 160 characters, like the site's own in
   * `src/app/root-shell.tsx`; `summary` stays short for the list on `/help`).
   */
  key: string;
  /**
   * Whether the article's body is in the catalog too, under the same key, so
   * it reads in every language with a catalog (`/<code>/help/<slug>`), its
   * on-screen names and screenshots included. An article that isn't has only
   * its English page, and the help index in another language leaves it out.
   */
  translated: boolean;
}

export const HELP_ARTICLES = [
  { slug: 'create-and-publish-a-signup', key: 'createAndPublishASignup', translated: true },
  { slug: 'group-your-slots', key: 'groupYourSlots', translated: true },
  { slug: 'put-a-signup-on-your-website', key: 'putASignupOnYourWebsite', translated: false },
  { slug: 'download-who-signed-up', key: 'downloadWhoSignedUp', translated: true },
  { slug: 'take-someone-off-a-slot', key: 'takeSomeoneOffASlot', translated: true },
  { slug: 'close-or-reopen-a-signup', key: 'closeOrReopenASignup', translated: true },
  { slug: 'run-a-signup-again', key: 'runASignupAgain', translated: true },
  { slug: 'connect-an-ai-assistant', key: 'connectAnAiAssistant', translated: true },
] as const satisfies readonly HelpArticleMeta[];

export type HelpArticle = (typeof HELP_ARTICLES)[number];
export type HelpSlug = HelpArticle['slug'];

export function findHelpArticle(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((a) => a.slug === slug);
}

/** Whether `article` reads in `locale`: every one does in English, and a translated one in any other. */
export function articleReadsIn(article: HelpArticleMeta, locale: string): boolean {
  return locale === 'en' || article.translated;
}

/** The articles that read in `locale`, in order. */
export function helpArticlesIn(locale: string): HelpArticle[] {
  return HELP_ARTICLES.filter((a) => articleReadsIn(a, locale));
}

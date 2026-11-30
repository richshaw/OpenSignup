/**
 * A page's tab title: its own title, then the site's name. The root layout's
 * title template, the pages that write the site name themselves (they miss
 * that template), and `og:title` all build it here, so they can't disagree.
 * Imports nothing: `seo.ts` stays free of env, so the site name is a parameter.
 */
export const withSiteName = (title: string, siteName: string) => `${title} · ${siteName}`;

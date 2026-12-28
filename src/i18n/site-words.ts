import { SITE_ERRORS, SITE_PUBLISH, type SiteAudience, type SiteWords } from '@/lib/site-refusal';
import type { CatalogLocale } from './config';
import { getServerTranslator } from './server';
import { hasMessagesUnder, type Namespace } from './translator';

/**
 * The site's words for its own refusals, in `locale`, for a page rendered on
 * the server to pass to `siteRefusal`, or undefined when the site has
 * none (OpenSignup has none).
 */
export function siteWords(locale: CatalogLocale, audience: SiteAudience): SiteWords | undefined {
  return wordsUnder(locale, SITE_ERRORS[audience]);
}

/**
 * The site's words for its own refusals of a publish or a reopen, in the
 * organizer's language, to pass to `sitePublishRefusal`, or undefined when the
 * site has none.
 */
export function sitePublishWords(locale: CatalogLocale): SiteWords | undefined {
  return wordsUnder(locale, SITE_PUBLISH);
}

function wordsUnder(locale: CatalogLocale, namespace: string): SiteWords | undefined {
  if (!hasMessagesUnder(namespace)) return undefined;
  // The types know only OpenSignup's catalog, which has no such section.
  return getServerTranslator(locale, namespace as Namespace) as unknown as SiteWords;
}

/**
 * The namespace of the site's words for its own refusals, to add to what a
 * page gives its client forms through `messagesFor`, or none when the site
 * has none, so a page's payload grows only on a site that does.
 */
export function siteErrorNamespaces(audience: SiteAudience): readonly Namespace[] {
  const namespace = SITE_ERRORS[audience];
  return hasMessagesUnder(namespace) ? [namespace as Namespace] : [];
}

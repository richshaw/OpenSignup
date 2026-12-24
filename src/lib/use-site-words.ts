import { useTranslations } from 'next-intl';
import { SITE_ERRORS, type SiteAudience, type SiteWords } from '@/lib/site-refusal';

/**
 * The site's words for its own refusals, for a client component: those its
 * page gave `ClientMessages` (`siteErrorNamespaces`), or, on a site with none,
 * a translator that has none, so `siteRefusal` finds nothing.
 */
export function useSiteWords(audience: SiteAudience): SiteWords {
  // The types know only OpenSignup's catalog, which has no such section.
  return useTranslations(SITE_ERRORS[audience] as never) as unknown as SiteWords;
}

import { createTranslator } from 'use-intl/core';
import type { SiteWords } from '@/lib/site-refusal';

/**
 * A site's words for its own refusals, as a site with
 * `<audience>.extensions.errors` in its catalog has them: `members_only`,
 * which prints `club`, and `kept_by_club`, which prints nothing.
 */
export function standInSiteWords(): SiteWords {
  return createTranslator({
    locale: 'en',
    messages: {
      members_only: 'Only {club} members can sign up here.',
      kept_by_club: 'The club keeps this signup.',
    },
    onError: (error) => {
      throw error;
    },
  }) as unknown as SiteWords;
}

/** The refusal a site's rule sends, as the API sends it. */
export const SITE_REFUSAL = {
  code: 'conflict',
  message: 'only members can sign up',
  details: { reason: 'site.members_only', values: { club: 'Chess club' } },
} as const;

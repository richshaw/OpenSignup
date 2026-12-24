import { createTranslator } from 'use-intl/core';
import type { SiteWords } from '@/lib/site-refusal';

/**
 * A site's words for its own refusals, as a site with
 * `<audience>.extensions.errors` in its catalog has them: `members_only`,
 * which prints `club`, and `kept_by_club`, which prints nothing.
 */
export function standInSiteWords(): SiteWords {
  return wordsFrom({
    members_only: 'Only {club} members can sign up here.',
    kept_by_club: 'The club keeps this signup.',
  });
}

/**
 * A site's words for its own refusals of a publish or a reopen, as a site with
 * `organizer.extensions.publish` in its catalog has them: `no_payments` with
 * all four, `not_today` with only the two it needs, and `half_worded`, which
 * misses one of those.
 */
export function standInPublishWords(): SiteWords {
  return wordsFrom({
    no_payments: {
      title: 'Set up payments first',
      body: '{count, plural, one {# slot has} other {# slots have}} a price.',
      action: 'Set up payments',
      dismiss: 'Later',
    },
    not_today: { title: 'Not today', body: 'Come back tomorrow.' },
    half_worded: { title: 'No body' },
  });
}

function wordsFrom(messages: Record<string, string | Record<string, string>>): SiteWords {
  return createTranslator({
    locale: 'en',
    messages,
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

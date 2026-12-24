import type { Translator } from '@/i18n/translator';
import type { ServiceError } from '@/lib/errors';
import { refusalText } from '@/lib/organizer-errors';
import type { SiteWords } from '@/lib/site-refusal';

/**
 * What an organizer reads when Remove is refused, by the error's code, in
 * place of the service's message, which is written for developers ("commitment
 * not found"), and in the organizer's language: the Responses tab's own
 * lines, through `refusalText`. `not_found` means the sign-up is gone: its
 * slot or the signup was deleted since the page loaded. A sign-up already
 * cancelled is not refused, since removing it changes nothing. A refusal by a
 * site's own rule (`src/site/sign-up-changes.ts`) reads as the site's words
 * for it, from `site`, or as the general line when it has none.
 */
export function removeRefusal(
  error: Pick<ServiceError, 'code' | 'details'>,
  t: { responses: Translator<'organizer.responses'>; errors: Translator<'organizer.errors'> },
  site?: SiteWords,
): string {
  return refusalText(
    t.errors,
    error,
    {
      not_found: t.responses('remove.refusal.notFound'),
      other: t.responses('remove.refusal.failed'),
    },
    site,
  );
}

import type { Translator } from '@/i18n/translator';
import { siteRefusal, type SiteWords } from '@/lib/site-refusal';
import { capacityMessage } from './capacity-message';
import { closedMessage } from './closed-message';
import { conflictMessage } from './conflict-message';
import { goneMessage } from './gone-message';
import { inputMessage } from './input-message';
import { limitMessage } from './limit-message';
import { rateLimitMessage } from './rate-limit-message';

export interface ParticipantErrorCopy {
  message: string;
  suggestion?: string;
}

/**
 * What the participant was doing: signing up in the sign-up dialog, or saving
 * or cancelling on the edit page.
 */
export type ErrorContext = 'join' | 'save' | 'cancel';

/**
 * Which page asks for the copy: `'join'` is the sign-up dialog, `'change'` the
 * edit page (saving or cancelling there). Some errors read differently on the
 * two; `capacity_full`'s and the per-person limit's `remaining` even mean
 * different things (see `capacityMessage`).
 */
export type ErrorPage = 'join' | 'change';

/**
 * An error as the API sends it, less its `message` and `suggestion`: those are
 * English, for API callers, and nothing here shows them.
 */
export interface ApiErrorLike {
  code?: string;
  details?: {
    reason?: unknown;
    limit?: unknown;
    remaining?: unknown;
    requested?: unknown;
    capacity?: unknown;
    alternatives?: unknown;
    retryAfterSeconds?: unknown;
    status?: unknown;
    commitmentId?: unknown;
    values?: unknown;
  };
}

/**
 * Participant-facing copy for an error from signing up or from saving or
 * cancelling a sign-up, picked by its `code` and, for `invalid_input`, its
 * `details.reason`, and never taken from the server's text. A capacity error
 * is built from its numbers; a slot or signup closed or removed meanwhile, a
 * refused input, the rate limit, a person's limit on spots, a second sign-up
 * by the same email and a sign-up the edit page can no longer change each get
 * their own copy.
 * Anything else says the sign-up, save or cancel didn't happen, to try again:
 * true of an error the API sends, which comes after it has undone anything it
 * began. An answer that isn't one (no `code`: an error page from a proxy,
 * say) may come after the server did it, so each form words that itself.
 *
 * The copy comes from `participant.errors` through `t`: the sign-up dialog and
 * the edit page get it from `useTranslations`, in the signup's language. A
 * refusal by a site's own rule (`details.reason` `site.<name>`) reads as the
 * site's words for it, from `site` (`useSiteWords('participant')`), and as
 * the general line, less its "try again", when the site has none: the rule
 * would refuse it again, and the `conflict` copy is about another case.
 */
export function participantErrorCopy(
  error: ApiErrorLike,
  context: ErrorContext,
  t: Translator<'participant.errors'>,
  site?: SiteWords,
): ParticipantErrorCopy {
  const page: ErrorPage = context === 'join' ? 'join' : 'change';
  const bySite = siteRefusal(site, error.details);
  if (bySite) return { message: bySite.line ?? t(`failed.${context}`) };
  return (
    capacityMessage(error, page, t) ??
    closedMessage(error, page, t) ??
    goneMessage(error, t) ??
    inputMessage(error, t) ??
    rateLimitMessage(error, t) ??
    limitMessage(error, page, t) ??
    conflictMessage(error, page, t) ?? {
      message: t(`failed.${context}`),
      suggestion: t('failed.tryAgain'),
    }
  );
}

/** The copy as one line of text, for a form that shows a single message. */
export function errorCopyText(copy: ParticipantErrorCopy): string {
  return [copy.message, copy.suggestion].filter(Boolean).join(' ');
}

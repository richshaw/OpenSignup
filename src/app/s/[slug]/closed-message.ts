import type { Translator } from '@/i18n/translator';
import type { ApiErrorLike, ErrorPage, ParticipantErrorCopy } from './participant-error';

/**
 * Participant-facing copy for a `closed` error. The server's messages ("signup
 * is not accepting commitments", "signup has closed", "that slot is closed")
 * are written for API callers, not participants.
 *
 * `'join'` is the sign-up dialog, where it refuses a first place: the
 * organizer closed or archived the signup or closed the slot, or its closing
 * time or the lockout before the slot came, after the page loaded. The page
 * shows what is still open once it reloads.
 *
 * `'change'` is the edit page. There it only ever answers a request for more
 * spots (see `updateOwnCommitment`). Keeping or lowering the number, changing
 * the name or notes, and cancelling all still work, so the copy says what to
 * keep rather than suggesting the page is shut.
 *
 * Null for any other error.
 */
export function closedMessage(
  error: ApiErrorLike | null | undefined,
  context: ErrorPage,
  t: Translator<'participant.errors'>,
): ParticipantErrorCopy | null {
  if (error?.code !== 'closed') return null;
  return context === 'join'
    ? { message: t('closed.join'), suggestion: t('closed.reload') }
    : { message: t('closed.change'), suggestion: t('keepNumber') };
}

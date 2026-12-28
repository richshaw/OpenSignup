import type { Translator } from '@/i18n/translator';
import type { ApiErrorLike, ErrorPage, ParticipantErrorCopy } from './participant-error';

/**
 * Participant-facing copy for a `capacity_full` error.
 *
 * The service's own message and suggestion ("only 1 left ...", "lower the
 * quantity to 1 or fewer") are terse developer strings that the REST API
 * returns to any caller, so they stay as they are and the participant pages
 * rephrase them here from the numbers in `details`.
 *
 * The copy never names the input it refers to, so it survives the field's
 * label changing. It comes from `participant.errors` through `t`, which the
 * sign-up dialog and the edit page get from `useTranslations`.
 */

/**
 * Whether to send someone whose sign-up was refused to the signup's other
 * slots: this one has no spots left, and the server found some that do. Both
 * the "Pick another slot." below and the sign-up dialog's "See alternatives"
 * link ask here, so one never shows without the other.
 */
export function offersAlternatives(error: ApiErrorLike | null | undefined): boolean {
  if (error?.code !== 'capacity_full') return false;
  const { remaining, alternatives } = error.details ?? {};
  if (typeof remaining !== 'number' || !(remaining <= 0)) return false;
  return Array.isArray(alternatives) && alternatives.length > 0;
}

/**
 * Returns null for any other error, or a `capacity_full` without the numbers,
 * so callers fall back on their general copy rather than guess. The suggestion
 * is left out when there is nothing useful to suggest.
 *
 * `remaining` means different things on the two pages: on `'join'` it is the
 * spots still free, on `'change'` it is the most this commitment can hold
 * (capacity minus everyone else's spots), which already counts the ones the
 * participant has. Reading it as "left" on the edit page told someone holding
 * a slot's only spot that just 1 was left, when that 1 was theirs.
 */
export function capacityMessage(
  error: ApiErrorLike | null | undefined,
  context: ErrorPage,
  t: Translator<'participant.errors'>,
): ParticipantErrorCopy | null {
  if (error?.code !== 'capacity_full') return null;
  const remaining = error.details?.remaining;
  const requested = error.details?.requested;
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;
  if (typeof requested !== 'number' || !Number.isFinite(requested)) return null;

  if (context === 'join') {
    if (remaining <= 0) {
      // Only point at other slots when the server found some; with none open,
      // "Pick another slot." would send the participant looking for nothing.
      return {
        message: t('capacity.filledUp'),
        ...(offersAlternatives(error) ? { suggestion: t('capacity.pickAnother') } : {}),
      };
    }
    return {
      message: t('capacity.onlyLeft', { remaining, requested }),
      suggestion:
        remaining === 1 ? t('capacity.askForOne') : t('capacity.askForOrFewer', { remaining }),
    };
  }

  // Defensive only: the server clamps `remaining` at 0, and since capacity
  // can't drop below what is taken, it always covers the participant's own
  // spots, so it should never get this low.
  if (remaining <= 0) {
    return { message: t('capacity.full'), suggestion: t('keepNumber') };
  }
  return {
    message: t('capacity.atMost', { remaining, requested }),
    // At 1 the participant already holds that one spot, so there is nothing
    // to ask for instead.
    suggestion:
      remaining === 1 ? t('capacity.keepYourOne') : t('capacity.askForOrFewer', { remaining }),
  };
}

import type { Translator } from '@/i18n/translator';

/**
 * Participant-facing copy for a `conflict` whose `details.reason` is
 * `spots_per_participant`: the signup limits how many spots one person (one
 * email address) may hold, and this sign-up or change would take them past
 * it. Built from `details.limit` and `details.remaining`, never from the
 * server's English.
 *
 * `remaining` means different things on the two pages, as `capacity_full`'s
 * does (see `CapacityContext`): on the sign-up sheet (`'join'`) it is how many
 * more spots the person can take, on the edit page (`'change'`) the most this
 * sign-up may hold, which already counts the spots it has.
 *
 * Like `conflictMessage`, it never links to the person's other sign-ups:
 * anyone who knows an email address could then take them over. The
 * confirmation email is the way back to them.
 *
 * Null for any other error, or one without the numbers, so the caller falls
 * back on its other copy.
 */
export function limitMessage(
  error:
    | { code?: string; details?: { reason?: unknown; limit?: unknown; remaining?: unknown } }
    | null
    | undefined,
  context: 'join' | 'change',
  t: Translator<'participant.errors'>,
): { message: string; suggestion: string } | null {
  if (error?.code !== 'conflict' || error.details?.reason !== 'spots_per_participant') return null;
  const { limit, remaining } = error.details;
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return null;
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;

  if (context === 'join') {
    if (remaining <= 0) {
      return { message: t('limit.reached', { limit }), suggestion: t('limit.giveBack') };
    }
    return {
      message: t('limit.more', { limit, remaining }),
      suggestion:
        remaining === 1 ? t('capacity.askForOne') : t('capacity.askForOrFewer', { remaining }),
    };
  }

  // At 1 or less there is nothing to raise the number to: the one spot this
  // sign-up could hold is the one it has, so the person is at the limit.
  if (remaining <= 1) {
    return { message: t('limit.reached', { limit }), suggestion: t('keepNumber') };
  }
  return {
    message: t('limit.atMost', { limit, remaining }),
    suggestion: t('capacity.askForOrFewer', { remaining }),
  };
}

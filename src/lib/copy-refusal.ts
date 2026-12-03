import type { Translator } from '@/i18n/translator';
import { isErrorCode, type ServiceError } from '@/lib/errors';
import { waitMinutes } from '@/lib/format-duration';
import { refusalText } from '@/lib/organizer-errors';

/**
 * Where a refused copy sends the organizer: back to `back`, the page whose
 * form they pressed, its own query and `#` part kept, with the refusal added
 * to the query, so the page can word it: its code (`copyError`), the reason
 * its title was refused (`copyReason`), and for the create quota the minutes
 * to wait (`copyWait`), never the service's English message. An earlier
 * refusal's are replaced. The Settings tab's Make a copy comes back to its
 * "Use it again" card (`#use-again`), and New signup's Make my copy, for a
 * site's example, to the example's card, the first thing on that page. The
 * `#use-again` reaches the browser only on a full page load (before any
 * script has loaded, or with none); after the redirect in the browser Next
 * drops it, and the card's refusal line brings the card into view itself
 * (`RefusalInView`).
 */
export function copyRefusalPath(back: string, error: ServiceError): string {
  const url = new URL(back, 'https://refusal.invalid');
  const query = url.searchParams;
  for (const key of REFUSAL_KEYS) query.delete(key);
  query.set('copyError', error.code);
  if (error.details?.reason === 'title_too_short') query.set('copyReason', error.details.reason);
  const seconds = error.details?.retryAfterSeconds;
  if (error.code === 'rate_limited' && typeof seconds === 'number') {
    query.set('copyWait', String(waitMinutes(seconds)));
  }
  return `${url.pathname}?${query.toString()}${url.hash}`;
}

/** The query `copyRefusalPath` writes, as the page reads it. */
export interface CopyRefusalQuery {
  copyError?: string;
  copyReason?: string;
  copyWait?: string;
}

const REFUSAL_KEYS: readonly (keyof CopyRefusalQuery)[] = ['copyError', 'copyReason', 'copyWait'];

/** The create quota's window, in minutes: no wait it reports is longer. */
const MAX_WAIT_MINUTES = 60;

/**
 * What the Settings tab's "Use it again" card, or New signup's card for a
 * site's example, says for a refused copy, in the translator's language, or
 * null when the query holds none. Worded like every organizer
 * refusal (`refusalText`): a title that's too short as the New signup form
 * and the Build tab say it, and the create quota as the New signup form says
 * it, with the minutes to wait. Anything that isn't a code, or a wait that
 * isn't a whole number of minutes the quota could report, is ignored, so a
 * link can't put words of its own on the page.
 */
export function copyRefusal(
  t: Translator<'organizer.errors'>,
  { copyError, copyReason, copyWait }: CopyRefusalQuery,
): string | null {
  if (!isErrorCode(copyError)) return null;
  const minutes = Number(copyWait);
  if (
    copyError === 'rate_limited' &&
    Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= MAX_WAIT_MINUTES
  ) {
    return t('tooManySignups', { minutes });
  }
  return refusalText(
    t,
    copyReason === 'title_too_short'
      ? { code: copyError, details: { reason: copyReason } }
      : { code: copyError },
  );
}

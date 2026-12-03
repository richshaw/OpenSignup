import type { Translator } from '@/i18n/translator';
import { isErrorCode, type ServiceError } from '@/lib/errors';
import { waitMinutes } from '@/lib/format-duration';
import { refusalText } from '@/lib/organizer-errors';
import type { RunAgainEntryPoint } from '@/lib/run-again';

/**
 * Where a refused Make a copy sends the organizer: back to the Settings tab,
 * at the "Use it again" card (`#use-again`), with the refusal in the query, so
 * the card can word it. Its code (`copyError`), the reason its title was
 * refused (`copyReason`), and for the create quota the minutes to wait
 * (`copyWait`), never the service's English message. Where they chose Run it
 * again, if they came that way (`via`), goes back too, so the card sends it
 * with the next try. The `#use-again` reaches the browser only on a full page
 * load (before any script has loaded, or with none); after the redirect in
 * the browser Next drops it, and the refusal line brings the card into view
 * itself (`RefusalInView`).
 */
export function copyRefusalPath(
  settingsPath: string,
  error: ServiceError,
  via?: RunAgainEntryPoint,
): string {
  const query = new URLSearchParams({ copyError: error.code });
  if (error.details?.reason === 'title_too_short') query.set('copyReason', error.details.reason);
  const seconds = error.details?.retryAfterSeconds;
  if (error.code === 'rate_limited' && typeof seconds === 'number') {
    query.set('copyWait', String(waitMinutes(seconds)));
  }
  if (via) query.set('via', via);
  return `${settingsPath}?${query.toString()}#use-again`;
}

/** The query `copyRefusalPath` writes, as the page reads it. */
export interface CopyRefusalQuery {
  copyError?: string;
  copyReason?: string;
  copyWait?: string;
}

/** The create quota's window, in minutes: no wait it reports is longer. */
const MAX_WAIT_MINUTES = 60;

/**
 * What the "Use it again" card says for a refused copy, in the translator's
 * language, or null when the query holds none. Worded like every organizer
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

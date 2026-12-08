import type { Translator } from '@/i18n/translator';
import { isErrorCode, type ServiceError } from '@/lib/errors';
import { waitMinutes } from '@/lib/format-duration';
import { refusalText } from '@/lib/organizer-errors';
import { RateLimits } from '@/lib/rate-limit';
import { isCalendarDate } from '@/lib/reminder-fields';
import type { RunAgainEntryPoint } from '@/lib/run-again';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/signup-limits';

/** What the organizer typed into the card's boxes, as the form sent it. */
export interface CopyTyped {
  title?: string;
  description?: string;
  firstDate?: string;
}

/**
 * The refusals the card words in a way of its own, whose reason goes back
 * with the code: a title that's too short, and a first date that has passed.
 */
const WORDED_REASONS: ReadonlySet<unknown> = new Set(['title_too_short', 'first_date_passed']);

/**
 * The longest query, as `URLSearchParams` writes it, that a refusal sends
 * back. Node refuses a request whose first line and headers come to more than
 * 16 KiB, and the card's next try sends this query twice: in the address the
 * form posts to, and in the `Referer` header, which the site's
 * `Referrer-Policy` sends whole to its own pages. Twice 6,000 leaves room for
 * the cookies, the router's state and the other headers. Only a description
 * can take a query past it: one the box takes (2,000 characters) comes to
 * about that many in a language written in Latin letters, but up to 18,000 in
 * one written in Chinese, say. One that would stays behind, and the box shows
 * the original's again, as the copy took before the card had the box.
 */
const MAX_QUERY = 6000;

/**
 * Where a refused copy sends the organizer: back to `back`, the page whose
 * form they pressed, its own query and `#` part kept, with the refusal added
 * to the query, so the page can word it: its code (`copyError`), the reason
 * for a refusal the card words its own way (`copyReason`, `WORDED_REASONS`),
 * and for the create quota the minutes to wait (`copyWait`), never the
 * service's English message. What was typed in the boxes comes back too
 * (`copyTitle`, `copyDescription`, `copyFirstDate`), so the card shows it
 * again rather than the original's title and description and no date, which
 * a quick retry would copy; a description that would make the query too long
 * to send back (`MAX_QUERY`) stays behind. An earlier refusal's are replaced. Where
 * they chose Run it again, if they came that way (`via`), goes back too, so
 * the card sends it with the next try. The Settings tab's Make a copy comes
 * back to its Run it again card (`#use-again`), and New signup's Make my
 * copy, for a site's example, to the example's card, the first thing on that
 * page. The `#use-again` reaches the browser only on a full page load (before
 * any script has loaded, or with none); after the redirect in the browser
 * Next drops it, and the card's refusal line brings the card into view itself
 * (`RefusalInView`).
 */
export function copyRefusalPath(
  back: string,
  error: ServiceError,
  typed: CopyTyped = {},
  via?: RunAgainEntryPoint,
): string {
  const url = new URL(back, 'https://refusal.invalid');
  const query = url.searchParams;
  for (const key of REFUSAL_KEYS) query.delete(key);
  query.set('copyError', error.code);
  const reason = error.details?.reason;
  if (reason !== undefined && WORDED_REASONS.has(reason)) query.set('copyReason', reason);
  const seconds = error.details?.retryAfterSeconds;
  if (error.code === 'rate_limited' && typeof seconds === 'number') {
    query.set('copyWait', String(waitMinutes(seconds)));
  }
  if (typed.title !== undefined) query.set('copyTitle', typed.title);
  if (typed.description !== undefined) query.set('copyDescription', typed.description);
  if (typed.firstDate !== undefined) query.set('copyFirstDate', typed.firstDate);
  if (via) query.set('via', via);
  if (query.toString().length > MAX_QUERY) query.delete('copyDescription');
  return `${url.pathname}?${query.toString()}${url.hash}`;
}

/** The query `copyRefusalPath` writes, as the page reads it. */
export interface CopyRefusalQuery {
  copyError?: string;
  copyReason?: string;
  copyWait?: string;
  copyTitle?: string;
  copyDescription?: string;
  copyFirstDate?: string;
}

const REFUSAL_KEYS: readonly (keyof CopyRefusalQuery)[] = [
  'copyError',
  'copyReason',
  'copyWait',
  'copyTitle',
  'copyDescription',
  'copyFirstDate',
];

/**
 * What to put back in the card's boxes after a refused copy: the title,
 * description and first date the organizer sent, from the query
 * `copyRefusalPath` wrote. Only alongside a refusal, and only what the boxes
 * could hold (a title or description no longer than its box takes, a
 * YYYY-MM-DD date), so a link can't fill them with anything else.
 */
export function copyTyped({
  copyError,
  copyTitle,
  copyDescription,
  copyFirstDate,
}: CopyRefusalQuery): CopyTyped {
  if (!isErrorCode(copyError)) return {};
  return {
    ...(typeof copyTitle === 'string' && copyTitle.length <= TITLE_MAX_LENGTH
      ? { title: copyTitle }
      : {}),
    ...(typeof copyDescription === 'string' && copyDescription.length <= DESCRIPTION_MAX_LENGTH
      ? { description: copyDescription }
      : {}),
    ...(typeof copyFirstDate === 'string' && isCalendarDate(copyFirstDate)
      ? { firstDate: copyFirstDate }
      : {}),
  };
}

/** The create quota's window, in minutes: no wait it reports is longer. */
const MAX_WAIT_MINUTES = RateLimits.signupCreatePerOrganizer.windowSeconds / 60;

/** What a card says for a refused copy, and where. */
export interface CopyRefusal {
  /** The refusal, worded. */
  text: string;
  /**
   * The box it's about, for a card to say it beside that box: New first
   * date, for a day that has passed. Otherwise it's about the whole copy.
   */
  box?: 'firstDate';
}

/**
 * What the Settings tab's Run it again card, or New signup's card for a
 * site's example, says for a refused copy, in the translator's language, or
 * null when the query holds none. Worded like every organizer
 * refusal (`refusalText`): a title that's too short as the New signup form
 * and the Build tab say it, the create quota as the New signup form says
 * it, with the minutes to wait, and a first date that has passed in words of
 * the card's own, beside its box. Anything that isn't a code, a reason the
 * card doesn't word, or a wait that isn't a whole number of minutes the
 * quota could report, is ignored, so a link can't put words of its own on
 * the page.
 */
export function copyRefusal(
  t: Translator<'organizer.errors'>,
  { copyError, copyReason, copyWait }: CopyRefusalQuery,
): CopyRefusal | null {
  if (!isErrorCode(copyError)) return null;
  const minutes = Number(copyWait);
  if (
    copyError === 'rate_limited' &&
    Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= MAX_WAIT_MINUTES
  ) {
    return { text: t('tooManySignups', { minutes }) };
  }
  if (copyError === 'invalid_input' && copyReason === 'first_date_passed') {
    return { text: t('firstDatePassed'), box: 'firstDate' };
  }
  return {
    text: refusalText(
      t,
      copyReason === 'title_too_short'
        ? { code: copyError, details: { reason: copyReason } }
        : { code: copyError },
    ),
  };
}

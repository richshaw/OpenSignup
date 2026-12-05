import { formatDuration } from '@/lib/format-duration';
import { SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';
import { DAYS_AFTER_SLOT, MAX_DAYS, MIN_DAYS } from '@/lib/returning-participant';
import { OVER_HOURS_AFTER_LAST_SLOT } from '@/lib/run-again';
import { UNSEEN_EMAIL_DELAY_HOURS } from '@/lib/unseen-email';
import { OAUTH_TTL } from '@/oauth/config';

/**
 * The durations the legal pages, the help articles and the connected-apps page
 * state, in words, built from the constants that decide them so no page can go
 * on saying an old number. Everything imported here is safe at build time: the
 * legal and help pages are static.
 */

const fromSeconds = (seconds: number, locale = 'en') =>
  formatDuration(Math.floor(seconds / 60), locale);
const days = (n: number) => formatDuration(n * 24 * 60);

/** The `os_commit` cookie's floor, its slot allowance and the browser's ceiling. */
export const COMMIT_COOKIE_MIN = days(MIN_DAYS);
export const COMMIT_COOKIE_AFTER_SLOT = DAYS_AFTER_SLOT === 7 ? 'a week' : days(DAYS_AFTER_SLOT);
export const COMMIT_COOKIE_MAX = days(MAX_DAYS);

/** How long after the organizer's last move a moved-slot email goes out. */
export const SLOT_CHANGE_DELAY = formatDuration(SLOT_CHANGE_SETTLE_MINUTES);

/** How long after its last slot an open signup is offered Run it again. */
export const RUN_AGAIN_AFTER_LAST_SLOT =
  OVER_HOURS_AFTER_LAST_SLOT === 24 ? 'a day' : formatDuration(OVER_HOURS_AFTER_LAST_SLOT * 60);

/**
 * How long after a signup is published the one email about it comes, when
 * nobody has signed up (src/jobs/unseen-emails.ts).
 */
export const UNSEEN_EMAIL_AFTER = formatDuration(UNSEEN_EMAIL_DELAY_HOURS * 60);

/**
 * How long an access token outlives a disconnect (it can't be cut short; it
 * runs out on its own), and the longest an approval lasts, counted from the
 * first Allow: approving again keeps the connection's original end date.
 */
export const ACCESS_TOKEN_LIFETIME = accessTokenLifetime('en');
export const GRANT_LIFETIME = fromSeconds(OAUTH_TTL.GRANT_MAX);

/**
 * `ACCESS_TOKEN_LIFETIME` in `locale`, for the connected-apps page, which is
 * in the organizer's language: "15 minutes", "15 minuter".
 */
export function accessTokenLifetime(locale: string): string {
  return fromSeconds(OAUTH_TTL.ACCESS_TOKEN, locale);
}

/** A connection nobody uses for this long has to be approved again. */
export const CONNECTION_IDLE_LIMIT = fromSeconds(OAUTH_TTL.REFRESH_TOKEN);

/**
 * The longest a cookie set while connecting an app lasts (`os_oauth_session`;
 * the others last minutes), in hours as the page has always said ("24 hours",
 * not "1 day").
 */
const sessionHours = OAUTH_TTL.SESSION / 3600;
export const OAUTH_SESSION_LIFETIME =
  Number.isInteger(sessionHours) && sessionHours > 1
    ? `${sessionHours} hours`
    : fromSeconds(OAUTH_TTL.SESSION);

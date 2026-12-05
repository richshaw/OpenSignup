// No imports, on purpose, as in ./draft-nudge.ts: the worker's scan, its
// tests and a dev script read this, and none should pull in more for it.

/**
 * Signups whose last slot was longer ago than this get no email about being
 * over. The email is due once the signup is over (`OVER_HOURS_AFTER_LAST_SLOT`
 * in ./run-again.ts) and the hourly scan finds it; this bounds the scan, so
 * the first deploy, or a worker started after days stopped, doesn't email
 * about every signup that ever ended. A few days on, the event has faded, and
 * a late email about it would read as a surprise.
 */
export const ENDED_EMAIL_MAX_AGE_HOURS: number = 72;

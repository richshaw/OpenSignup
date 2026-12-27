// How long the six-digit code in the sign-in email works. Keep the database and
// the environment out of this file's imports: it is for the email's text too.

/**
 * The longest a code works, however long the link in the same email does.
 *
 * Guesses are limited to 5 per email address in each 15-minute window
 * (`RateLimits.loginCodePerEmail`, which takes its window from this). Each new
 * window allows 5 more, so the longer a code worked, the more guesses there
 * would be at it. 15 minutes still leaves time for a slow email to arrive, and
 * after that the link goes on working.
 */
export const LOGIN_CODE_MAX_AGE_MS = 15 * 60 * 1000;

/**
 * When a code made at `now` stops working: after `LOGIN_CODE_MAX_AGE_MS`, or
 * together with the link if that ends sooner.
 */
export function loginCodeExpiry(linkExpiresAt: Date, now: Date = new Date()): Date {
  return new Date(Math.min(linkExpiresAt.getTime(), now.getTime() + LOGIN_CODE_MAX_AGE_MS));
}

/**
 * Whole minutes from `now` until `at`, rounded to the nearest and never below
 * one: what the sign-in email says of both its link and its code, so two
 * lifetimes that end together read the same.
 */
export function minutesUntil(at: Date, now = Date.now()): number {
  return Math.max(1, Math.round((at.getTime() - now) / 60_000));
}

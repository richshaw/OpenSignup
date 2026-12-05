// No imports, on purpose, as in ./draft-nudge.ts: the worker's scan, its
// tests, a dev script, the opt-out page and the help pages (through
// ./lifetimes.ts, at build time) read this, and none should pull in more.

/**
 * Hours after a signup first opens (`opens_at`) that the one email about it
 * becomes due, when nobody has signed up and no visit has been counted: long
 * enough for a link sent to a group to be opened, short enough to leave time
 * to send it before the slots. Two whole days on, it lands near the hour the
 * organizer published, an hour they were at it, with no time zone to guess.
 * A whole number of days: the email and the pages that describe it say it in
 * days. Typed `number`, not the literal, so the places that word it compile
 * either way.
 */
export const UNSEEN_EMAIL_DELAY_HOURS: number = 48;

/**
 * Signups that first opened longer ago than this get no such email at all. It
 * bounds the scan, so the first deploy, or a worker started after days
 * stopped, doesn't email about every old signup nobody signed up for.
 */
export const UNSEEN_EMAIL_MAX_AGE_HOURS: number = 72;

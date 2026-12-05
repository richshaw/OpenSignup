// No imports, on purpose: the help pages, the opt-out page, the worker's scan
// and `pnpm drafts:due` all read these, and none should pull in more for it.

/**
 * Hours after a draft is created that the one email about it becomes due:
 * long enough that an organizer still at it isn't interrupted, soon enough
 * that the draft is still on their mind. Typed `number`, not the literal, so
 * the places that word it ("an hour" or "N hours") compile either way.
 */
export const DRAFT_NUDGE_DELAY_HOURS: number = 3;

/**
 * Drafts created longer ago than this get no email at all. It bounds the
 * scan, so the first deploy, or a worker started after days stopped, doesn't
 * email every old draft in the table at once: a draft the worker missed for
 * two days has been forgotten, and a late email about it would read as a
 * surprise.
 */
export const DRAFT_NUDGE_MAX_AGE_HOURS: number = 48;

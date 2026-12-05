// Run it again: the links on a finished signup that go to the Run it again
// card on its Settings tab, where Make a copy is. There is one copy form; these
// only lead to it, from where an organizer is once their event is over.
import { signupTabPath } from './organizer-paths';
import { shownSignupStatus } from './signup-closing';

/**
 * Where an organizer chose Run it again: the signup's header on a computer
 * (`header`), its ⋯ sheet on a phone (`menu`), its row on Your signups
 * (`list`), or the button in the email the day after its last slot
 * (`email`, src/jobs/ended-emails.ts). The link carries it to the Settings
 * tab as `?via=`, the card's form sends it on, and `signup.created` records it
 * as `via`. A closed list, so the activity log never holds a value someone
 * typed into a link.
 */
export const RUN_AGAIN_ENTRY_POINTS = ['header', 'menu', 'list', 'email'] as const;
export type RunAgainEntryPoint = (typeof RUN_AGAIN_ENTRY_POINTS)[number];

/** `value` if it's one of `RUN_AGAIN_ENTRY_POINTS`, else undefined: anything else is dropped. */
export function runAgainEntryPoint(value: unknown): RunAgainEntryPoint | undefined {
  return RUN_AGAIN_ENTRY_POINTS.find((entry) => entry === value);
}

/**
 * The Settings tab at its Run it again card, saying where the organizer
 * came from. The card's New title box takes the focus when `via` is there.
 */
export function runAgainPath(signupId: string, via: RunAgainEntryPoint): string {
  return `${signupTabPath(signupId, 'settings')}?via=${via}#use-again`;
}

/**
 * The latest of the slots' times (`slots.slot_at`), or null when any slot has
 * none, or there are no slots: a slot with no date could be any time, so the
 * signup can't be told over. The Your signups query reads the same in SQL
 * (`listSignupSummaryPageForWorkspace`).
 */
export function lastSlotAt(slots: readonly { slotAt: Date | null }[]): Date | null {
  let last: Date | null = null;
  for (const { slotAt } of slots) {
    if (!slotAt) return null;
    if (!last || slotAt > last) last = slotAt;
  }
  return last;
}

/**
 * How many hours after its last slot's time a signup counts as over. A slot's
 * time is its wall-clock time stored as if it were UTC, and a slot with only a
 * date is stored at noon, so a day later that day has ended in every time zone
 * from UTC-12 to UTC+14. "Run a signup again" says it in words
 * (`RUN_AGAIN_AFTER_LAST_SLOT`).
 */
export const OVER_HOURS_AFTER_LAST_SLOT = 24;

/** What `signupFinished` reads: a signup as its header and Your signups have it. */
export interface FinishingSignup {
  /** One of `SIGNUP_STATUSES`; the column is plain text. */
  status: string;
  closesAt: Date | null;
  /** From `lastSlotAt`. */
  lastSlotAt: Date | null;
}

/**
 * Whether a signup has run its course, so Run it again is offered beside it:
 * closed or archived, or open but closed to people because its closing time
 * has passed (`shownSignupStatus`, as its page reads), or open with every slot
 * at least a day in the past. Many signups are never closed, so the last is
 * how most of them end. A draft never ran, whatever its dates say.
 */
export function signupFinished(signup: FinishingSignup, now: number = Date.now()): boolean {
  const shown = shownSignupStatus(signup, now);
  if (shown === 'closed' || shown === 'archived') return true;
  if (shown !== 'open' || signup.lastSlotAt === null) return false;
  return signup.lastSlotAt.getTime() + OVER_HOURS_AFTER_LAST_SLOT * 60 * 60 * 1000 < now;
}

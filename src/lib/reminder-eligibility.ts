import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import type { SignupStatus } from '@/schemas/signups';

/**
 * The one rule deciding whether a commitment will get a reminder, shared by the
 * dispatcher that sends them and the confirmation email that promises them.
 *
 * These two had drifted: the confirmation promised a reminder whenever the
 * signup had reminders on and the slot had a date, while the dispatcher also
 * requires the slot to still be ahead and the commitment to be old enough.
 * Sign up at 09:00 for a 09:40 slot and the receipt promised a reminder that
 * could never arrive. Keeping the threshold and the predicate here means a
 * change to one is a change to both.
 */

/**
 * How long a sign-up must have been final before its reminder could go out: no
 * reminder lands within an hour of its own confirmation.
 */
const REMINDER_SETTLE_HOURS = 1;

/**
 * How far ahead of its slot a sign-up must become final to get a reminder: the
 * lead time plus the settle hour, so everyone who gets one gets it the day
 * before, at least an hour after their confirmation. A sign-up is final when
 * it's made, or, if a site held it, when the site confirmed it
 * (src/services/held-commitments.ts), which can be days later.
 *
 * Someone who signs up closer to their slot gets none. Their confirmation
 * already has the slot's details and the link to change or cancel, and a
 * reminder an hour later would only repeat it, reading like a second sign-up
 * or a change. This used to go the other way, when the lead could be as long
 * as 72 hours: cutting off at the reminder point would then have left people
 * who signed up two days ahead with nothing. With the lead fixed at a day
 * (`REMINDER_LEAD_HOURS`), a late sign-up is one made less than
 * `REMINDER_CUTOFF_HOURS` before the slot, too late for a reminder the day before.
 *
 * The dispatcher applies this as `final_at < slot_at - interval`
 * (`commitmentFinalAt` in src/jobs/notify-rules.ts), against the slot's
 * current time, so a late sign-up whose slot the organizer moves
 * later gets the reminder for the new time.
 */
export const REMINDER_CUTOFF_HOURS = REMINDER_LEAD_HOURS + REMINDER_SETTLE_HOURS;

/**
 * How long a slot must sit still after its last move before the people holding
 * it are emailed about it, by a slot-change email or a reminder (`slotSettled`
 * in src/jobs/notify-rules.ts). Builder edits save field by field, and typing
 * in a date input can save the days in between, so one move by the organizer
 * is often several. Waiting for the slot to settle turns them into one email,
 * for where it ended up.
 */
export const SLOT_CHANGE_SETTLE_MINUTES = 10;

const MS_PER_HOUR = 3_600_000;

/**
 * The signup statuses whose sign-ups get reminders: the dispatcher's
 * `signup not open or closed` rule (`notifiableRules` in
 * src/jobs/notify-rules.ts). Change one and change the other.
 */
const REMINDING_STATUSES: readonly SignupStatus[] = ['open', 'closed'];

/**
 * Whether someone whose sign-up has just become final will get a reminder, so
 * their confirmation can promise one.
 *
 * The signup's status counts as it is now. Most sign-ups become final while
 * their signup is open, but a held one is final when its site confirms it
 * (src/services/held-commitments.ts), which can be after the organizer
 * archived the signup, and an archived signup's sign-ups get no reminder.
 *
 * The reminder job checks more than this: that the slot is near enough yet,
 * and that the signup's status still sends reminders when it is. Those can
 * only change after the confirmation, which has no way to know.
 */
export function willSendReminder({
  signupStatus,
  sendReminders,
  slotAt,
  finalAt = new Date(),
  remindersOptedOutAt,
}: {
  /** The signup's status now. */
  signupStatus: SignupStatus;
  /** The signup's own setting. */
  sendReminders: boolean;
  slotAt: Date | null | undefined;
  /** When the sign-up became final (`commitmentFinalAt`). Now, when left out. */
  finalAt?: Date;
  /** When the person turned reminders off, if they did. */
  remindersOptedOutAt?: Date | null;
}): boolean {
  if (!REMINDING_STATUSES.includes(signupStatus)) return false;
  if (!sendReminders || remindersOptedOutAt || !slotAt) return false;
  const hoursAhead = (slotAt.getTime() - finalAt.getTime()) / MS_PER_HOUR;
  // An invalid date makes this NaN, which is never greater than anything.
  return hoursAhead > REMINDER_CUTOFF_HOURS;
}

import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';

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
 * Whether a reminder will actually be sent for a sign-up that is final now.
 *
 * Deliberately not the dispatcher's full predicate: signup status and
 * `slot_at <= now() + lead` are either true at commit time or can only
 * change later, and a receipt cannot see the future. This covers what is
 * knowable and wrong to promise — reminders switched off, the participant
 * opted out, a slot with no date, and a slot too close to the sign-up to get
 * one (`REMINDER_CUTOFF_HOURS`).
 */
export function willSendReminder(input: {
  sendReminders: boolean;
  slotAt: Date | null | undefined;
  /** When the sign-up became final (`commitmentFinalAt`); defaults to now. */
  finalAt?: Date;
  /** Participant-level opt-out; a set timestamp means no reminder. */
  remindersOptedOutAt?: Date | null;
}): boolean {
  if (!input.sendReminders) return false;
  if (input.remindersOptedOutAt) return false;
  const { slotAt } = input;
  if (!slotAt || Number.isNaN(slotAt.getTime())) return false;
  const finalAt = input.finalAt ?? new Date();
  return slotAt.getTime() > finalAt.getTime() + REMINDER_CUTOFF_HOURS * MS_PER_HOUR;
}

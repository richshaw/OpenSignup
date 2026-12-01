/**
 * The one rule deciding whether a commitment will get a reminder, shared by the
 * dispatcher that sends them and the confirmation email that promises them.
 *
 * These two had drifted: the confirmation promised a reminder whenever the
 * signup had reminders on and the slot had a date, while the dispatcher also
 * requires the slot to still be ahead and the commitment to have settled for an
 * hour. Sign up at 09:00 for a 09:40 slot and the receipt promised a reminder
 * that could never arrive. Keeping the threshold and the predicate here means a
 * change to one is a change to both.
 */

import { REMINDER_LEAD_HOURS } from './reminder-lead';

/**
 * How long a commitment must exist before its reminder is eligible.
 *
 * Someone who signed up minutes ago does not need a "coming up soon" email on
 * the heels of their confirmation. The dispatcher applies this as
 * `created_at < now() - interval`, so a slot inside this window of the signup
 * never has a scan that can select it.
 */
export const REMINDER_SETTLE_HOURS = 1;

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
 * Whether a reminder will actually be sent for a commitment created now.
 *
 * Deliberately not the dispatcher's full predicate: signup status and
 * `slot_at <= now() + lead` are either true at commit time or can only
 * change later, and a receipt cannot see the future. This covers what is
 * knowable and wrong to promise — reminders switched off, the participant
 * opted out, a slot with no date, and a slot too close to the sign-up for
 * any scan to reach it.
 */
export function willSendReminder(input: {
  sendReminders: boolean;
  slotAt: Date | null | undefined;
  /** Commitment creation time; defaults to now. */
  createdAt?: Date;
  /** Participant-level opt-out; a set timestamp means no reminder. */
  remindersOptedOutAt?: Date | null;
}): boolean {
  if (!input.sendReminders) return false;
  if (input.remindersOptedOutAt) return false;
  const { slotAt } = input;
  if (!slotAt || Number.isNaN(slotAt.getTime())) return false;
  const createdAt = input.createdAt ?? new Date();
  return slotAt.getTime() > createdAt.getTime() + REMINDER_SETTLE_HOURS * MS_PER_HOUR;
}

/**
 * When the reminder for a commitment created now goes out, as the confirmation
 * words it, or null when none will (`willSendReminder`).
 *
 * The dispatcher sends it at the first scan where the slot is within
 * `REMINDER_LEAD_HOURS` and the commitment is `REMINDER_SETTLE_HOURS` old,
 * whichever comes later. For a slot further out than both together that is
 * the lead before the slot (`'lead'`, "the day before"); for anything closer
 * it is about the settle window after signing up (`'soon'`), often on the
 * slot's own day.
 */
export function reminderTiming(
  input: Parameters<typeof willSendReminder>[0],
): 'lead' | 'soon' | null {
  const { slotAt } = input;
  if (!slotAt || !willSendReminder(input)) return null;
  const createdAt = input.createdAt ?? new Date();
  const hoursAhead = (slotAt.getTime() - createdAt.getTime()) / MS_PER_HOUR;
  return hoursAhead > REMINDER_LEAD_HOURS + REMINDER_SETTLE_HOURS ? 'lead' : 'soon';
}

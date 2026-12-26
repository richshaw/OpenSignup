import { describe, expect, it } from 'vitest';
import { REMINDER_CUTOFF_HOURS, willSendReminder } from './reminder-eligibility';

const finalAt = new Date('2026-09-05T09:00:00.000Z');
const hoursOut = (h: number) => new Date(finalAt.getTime() + h * 3_600_000);

describe('willSendReminder', () => {
  it('is true for a dated slot comfortably ahead', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(72), finalAt })).toBe(true);
  });

  it('is false when the signup has reminders switched off', () => {
    expect(willSendReminder({ sendReminders: false, slotAt: hoursOut(72), finalAt })).toBe(false);
  });

  it('is false when the participant opted out of reminders', () => {
    // Same email re-signs after "Stop reminders": the participant row keeps
    // remindersOptedOutAt, so the receipt must not promise one (#423).
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: hoursOut(72),
        finalAt,
        remindersOptedOutAt: new Date('2026-09-04T10:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('is true when the participant never opted out', () => {
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: hoursOut(72),
        finalAt,
        remindersOptedOutAt: null,
      }),
    ).toBe(true);
  });

  it('is false for a slot with no date to count back from', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: null, finalAt })).toBe(false);
    expect(willSendReminder({ sendReminders: true, slotAt: undefined, finalAt })).toBe(false);
  });

  it('is false for a slot sooner than the settle window', () => {
    // Sign up at 09:00 for a 09:40 slot: the dispatcher's created_at guard means
    // no scan can ever select this, so the receipt must not promise a reminder.
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(0.66), finalAt })).toBe(false);
  });

  it('is false for a sign-up less than a day before the slot, which the confirmation covers', () => {
    // A reminder an hour after signing up would only repeat the confirmation.
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(6), finalAt })).toBe(false);
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(20), finalAt })).toBe(false);
  });

  it('is true for a sign-up a little more than a day before the slot', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(26), finalAt })).toBe(true);
  });

  it('is false for a slot in the past', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(-2), finalAt })).toBe(false);
  });

  it('turns over exactly at the cutoff, 25 hours before the slot, as the dispatcher does', () => {
    expect(REMINDER_CUTOFF_HOURS).toBe(25);
    expect(
      willSendReminder({ sendReminders: true, slotAt: hoursOut(REMINDER_CUTOFF_HOURS), finalAt }),
    ).toBe(false);
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: new Date(hoursOut(REMINDER_CUTOFF_HOURS).getTime() + 1),
        finalAt,
      }),
    ).toBe(true);
  });

  it('defaults finalAt to now', () => {
    expect(
      willSendReminder({ sendReminders: true, slotAt: new Date(Date.now() + 72 * 3_600_000) }),
    ).toBe(true);
    expect(
      willSendReminder({ sendReminders: true, slotAt: new Date(Date.now() + 20 * 3_600_000) }),
    ).toBe(false);
  });
});

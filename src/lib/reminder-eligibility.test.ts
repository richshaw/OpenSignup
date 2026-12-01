import { describe, expect, it } from 'vitest';
import { REMINDER_LEAD_HOURS } from './reminder-lead';
import { REMINDER_SETTLE_HOURS, reminderTiming, willSendReminder } from './reminder-eligibility';

const createdAt = new Date('2026-09-05T09:00:00.000Z');
const hoursOut = (h: number) => new Date(createdAt.getTime() + h * 3_600_000);

describe('willSendReminder', () => {
  it('is true for a dated slot comfortably ahead', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(20), createdAt })).toBe(true);
  });

  it('is false when the signup has reminders switched off', () => {
    expect(willSendReminder({ sendReminders: false, slotAt: hoursOut(20), createdAt })).toBe(false);
  });

  it('is false when the participant opted out of reminders', () => {
    // Same email re-signs after "Stop reminders": the participant row keeps
    // remindersOptedOutAt, so the receipt must not promise one (#423).
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: hoursOut(20),
        createdAt,
        remindersOptedOutAt: new Date('2026-09-04T10:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('is true when the participant never opted out', () => {
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: hoursOut(20),
        createdAt,
        remindersOptedOutAt: null,
      }),
    ).toBe(true);
  });

  it('is false for a slot with no date to count back from', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: null, createdAt })).toBe(false);
    expect(willSendReminder({ sendReminders: true, slotAt: undefined, createdAt })).toBe(false);
  });

  it('is false for a slot sooner than the settle window', () => {
    // Sign up at 09:00 for a 09:40 slot: the dispatcher's created_at guard means
    // no scan can ever select this, so the receipt must not promise a reminder.
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(0.66), createdAt })).toBe(
      false,
    );
  });

  it('is false for a slot in the past', () => {
    expect(willSendReminder({ sendReminders: true, slotAt: hoursOut(-2), createdAt })).toBe(false);
  });

  it('turns over exactly at the settle window', () => {
    expect(
      willSendReminder({ sendReminders: true, slotAt: hoursOut(REMINDER_SETTLE_HOURS), createdAt }),
    ).toBe(false);
    expect(
      willSendReminder({
        sendReminders: true,
        slotAt: new Date(hoursOut(REMINDER_SETTLE_HOURS).getTime() + 1),
        createdAt,
      }),
    ).toBe(true);
  });

  it('defaults createdAt to now', () => {
    expect(
      willSendReminder({ sendReminders: true, slotAt: new Date(Date.now() + 20 * 3_600_000) }),
    ).toBe(true);
    expect(willSendReminder({ sendReminders: true, slotAt: new Date(Date.now() + 60_000) })).toBe(
      false,
    );
  });
});

describe('reminderTiming', () => {
  it('is the lead for a slot far enough out to be reminded the usual lead before', () => {
    expect(reminderTiming({ sendReminders: true, slotAt: hoursOut(72), createdAt })).toBe('lead');
  });

  it('is soon for a slot closer than the lead, whose reminder follows the settle window', () => {
    // Sign up at 09:00 for a 15:00 slot: the scan reaches it at 10:00, the
    // same day, not the day before.
    expect(reminderTiming({ sendReminders: true, slotAt: hoursOut(6), createdAt })).toBe('soon');
  });

  it('turns over where the lead starts after the settle window ends', () => {
    const turn = REMINDER_LEAD_HOURS + REMINDER_SETTLE_HOURS;
    expect(reminderTiming({ sendReminders: true, slotAt: hoursOut(turn), createdAt })).toBe('soon');
    expect(
      reminderTiming({
        sendReminders: true,
        slotAt: new Date(hoursOut(turn).getTime() + 1),
        createdAt,
      }),
    ).toBe('lead');
  });

  it('is null whenever no reminder will be sent', () => {
    expect(reminderTiming({ sendReminders: false, slotAt: hoursOut(72), createdAt })).toBeNull();
    expect(reminderTiming({ sendReminders: true, slotAt: hoursOut(0.5), createdAt })).toBeNull();
    expect(reminderTiming({ sendReminders: true, slotAt: null, createdAt })).toBeNull();
  });
});

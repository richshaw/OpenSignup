import { describe, expect, it } from 'vitest';
import { UNSEEN_EMAIL_DELAY_HOURS, UNSEEN_EMAIL_MAX_AGE_HOURS } from './unseen-email';

describe('when the email about a signup nobody has signed up for is due', () => {
  it('is due two days after the signup first opens', () => {
    expect(UNSEEN_EMAIL_DELAY_HOURS).toBe(48);
  });

  it('is never due once the signup first opened more than three days ago', () => {
    expect(UNSEEN_EMAIL_MAX_AGE_HOURS).toBe(72);
  });

  // The email, its opt-out page and the help page say the wait in whole days.
  it('waits a whole number of days', () => {
    expect(Number.isInteger(UNSEEN_EMAIL_DELAY_HOURS / 24)).toBe(true);
  });

  // The scan runs hourly: a worker stopped for most of a day still finds it.
  it('leaves at least a day for a worker that was stopped', () => {
    expect(UNSEEN_EMAIL_MAX_AGE_HOURS - UNSEEN_EMAIL_DELAY_HOURS).toBeGreaterThanOrEqual(24);
  });
});

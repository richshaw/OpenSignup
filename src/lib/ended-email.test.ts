import { describe, expect, it } from 'vitest';
import { ENDED_EMAIL_MAX_AGE_HOURS } from './ended-email';
import { OVER_HOURS_AFTER_LAST_SLOT } from './run-again';

describe('when the email after a signup is over is due', () => {
  it('is never due once its last slot was more than 72 hours ago', () => {
    expect(ENDED_EMAIL_MAX_AGE_HOURS).toBe(72);
  });

  // It's due from when the signup counts as over (OVER_HOURS_AFTER_LAST_SLOT),
  // and the scan runs hourly: a worker stopped for a day still finds it.
  it('leaves at least a day after the signup is over, for a worker that was stopped', () => {
    expect(ENDED_EMAIL_MAX_AGE_HOURS - OVER_HOURS_AFTER_LAST_SLOT).toBeGreaterThanOrEqual(24);
  });
});

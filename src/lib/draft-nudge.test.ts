import { describe, expect, it } from 'vitest';
import { DRAFT_NUDGE_DELAY_HOURS, DRAFT_NUDGE_MAX_AGE_HOURS } from './draft-nudge';

describe('when the email about an unpublished draft is due', () => {
  it('goes out 3 hours after the draft was created', () => {
    expect(DRAFT_NUDGE_DELAY_HOURS).toBe(3);
  });

  it('is never due for a draft created more than 48 hours ago', () => {
    expect(DRAFT_NUDGE_MAX_AGE_HOURS).toBe(48);
  });

  it('leaves a window of whole days between the two, for a worker that was stopped', () => {
    expect(DRAFT_NUDGE_MAX_AGE_HOURS - DRAFT_NUDGE_DELAY_HOURS).toBeGreaterThanOrEqual(24);
  });
});

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { DRAFT_NUDGE_DELAY_HOURS, DRAFT_NUDGE_MAX_AGE_HOURS } from '@/lib/draft-nudge';
import { draftNudgeDueRules } from './draft-nudges';

const dialect = new PgDialect();

describe('draftNudgeDueRules', () => {
  // The names are what a skipped send logs, so each says why the email can't go out.
  it('holds every rule the email waits on, by name', () => {
    expect(Object.keys(draftNudgeDueRules)).toEqual([
      'not a draft',
      'signup deleted',
      'created too recently',
      'created too long ago',
      'no slot filled in',
      'made by an AI assistant',
      'made as a copy',
      'organizer can no longer edit it',
      'organizer opted out',
      'already sent',
    ]);
  });

  it('times the email from the shared constants', () => {
    const recent = dialect.sqlToQuery(draftNudgeDueRules['created too recently']);
    const old = dialect.sqlToQuery(draftNudgeDueRules['created too long ago']);
    expect(recent.params).toEqual([DRAFT_NUDGE_DELAY_HOURS]);
    expect(old.params).toEqual([DRAFT_NUDGE_MAX_AGE_HOURS]);
  });

  it('counts a refused email as sent, so it is not tried again', () => {
    expect(dialect.sqlToQuery(draftNudgeDueRules['already sent']).sql).toContain(
      "IN ('draft.nudge_sent', 'draft.nudge_refused')",
    );
  });
});

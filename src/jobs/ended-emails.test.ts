import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ENDED_EMAIL_MAX_AGE_HOURS } from '@/lib/ended-email';
import { OVER_HOURS_AFTER_LAST_SLOT } from '@/lib/run-again';
import { endedEmailDueRules } from './ended-emails';

const dialect = new PgDialect();

describe('endedEmailDueRules', () => {
  // The names are what a skipped send logs, so each says why the email can't go out.
  it('holds every rule the email waits on, by name', () => {
    expect(Object.keys(endedEmailDueRules)).toEqual([
      'signup not open or closed',
      'signup deleted',
      'a slot has no date',
      'not over yet',
      'over too long ago',
      'no spots taken',
      'copied already',
      'organizer can no longer edit it',
      'organizer opted out',
      'already sent',
    ]);
  });

  // When a signup is over is Run it again's rule, so the email follows it.
  it('times the email from the shared constants', () => {
    expect(dialect.sqlToQuery(endedEmailDueRules['not over yet']).params).toEqual([
      OVER_HOURS_AFTER_LAST_SLOT,
    ]);
    expect(dialect.sqlToQuery(endedEmailDueRules['over too long ago']).params).toEqual([
      ENDED_EMAIL_MAX_AGE_HOURS,
    ]);
  });

  it('counts a refused email as sent, so it is not tried again', () => {
    expect(dialect.sqlToQuery(endedEmailDueRules['already sent']).sql).toContain(
      "IN ('signup.ended_email_sent', 'signup.ended_email_refused')",
    );
  });
});

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { UNSEEN_EMAIL_DELAY_HOURS, UNSEEN_EMAIL_MAX_AGE_HOURS } from '@/lib/unseen-email';
import { unseenEmailDueRules } from './unseen-emails';

const dialect = new PgDialect();

describe('unseenEmailDueRules', () => {
  // The names are what a skipped send logs, so each says why the email can't go out.
  it('holds every rule the email waits on, by name', () => {
    expect(Object.keys(unseenEmailDueRules)).toEqual([
      'signup not open',
      'signup deleted',
      'past its closing time',
      'published too recently',
      'reopened too recently',
      'published too long ago',
      'someone signed up',
      'someone visited',
      'no slot left to take',
      'organizer can no longer edit it',
      'organizer opted out',
      'already sent',
    ]);
  });

  it('times the email from the shared constants', () => {
    expect(dialect.sqlToQuery(unseenEmailDueRules['published too recently']).params).toEqual([
      UNSEEN_EMAIL_DELAY_HOURS,
    ]);
    expect(dialect.sqlToQuery(unseenEmailDueRules['reopened too recently']).params).toEqual([
      UNSEEN_EMAIL_DELAY_HOURS,
    ]);
    expect(dialect.sqlToQuery(unseenEmailDueRules['published too long ago']).params).toEqual([
      UNSEEN_EMAIL_MAX_AGE_HOURS,
    ]);
  });

  it('counts a refused email as sent, so it is not tried again', () => {
    expect(dialect.sqlToQuery(unseenEmailDueRules['already sent']).sql).toContain(
      "IN ('signup.unseen_email_sent', 'signup.unseen_email_refused')",
    );
  });
});

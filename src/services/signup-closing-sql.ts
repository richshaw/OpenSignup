/**
 * The SQL side of the rules in src/lib/signup-closing.ts, for a query that
 * must decide them over many rows at once, as the scan for the email about a
 * signup nobody has signed up for does (src/jobs/unseen-emails.ts). Each says
 * what its TypeScript twin says, row for row, at the statement's `now()`:
 * ./signup-closing-sql.db.test.ts checks the two against each other on the
 * same rows.
 */
import { sql, type Column, type SQL } from 'drizzle-orm';
import { signups } from '@/db/schema/signups';

/**
 * `signupShutReason` for the signup in scope: `'status'` when its status is
 * anything but `open`, `'closes_at'` when its closing time has passed, and
 * NULL while it takes sign-ups.
 */
export const signupShutReasonSql: SQL<'status' | 'closes_at' | null> = sql<
  'status' | 'closes_at' | null
>`(CASE
  WHEN ${signups.status} <> 'open' THEN 'status'
  WHEN ${signups.closesAt} < now() THEN 'closes_at'
END)`;

/**
 * `slotInLockout(settings, slotAt)`: the slot starts within the signup's
 * `lockoutHoursBeforeSlot`, so it takes no more sign-ups. False for a slot
 * with no time, and for a signup with no lockout (none set, or not above 0).
 */
export function slotInLockoutSql(settings: Column | SQL, slotAt: Column | SQL): SQL<boolean> {
  const hours = sql`coalesce((${settings}->>'lockoutHoursBeforeSlot')::float8, 0)`;
  return sql<boolean>`(
    ${hours} > 0
    AND ${slotAt} IS NOT NULL
    AND ${slotAt} < now() + make_interval(secs => ${hours} * 3600)
  )`;
}

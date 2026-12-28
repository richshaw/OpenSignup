/**
 * Indexes created outside the migration transaction, with `CONCURRENTLY`.
 *
 * A plain `CREATE INDEX` takes a SHARE lock for the duration of the build,
 * blocking every INSERT into the table. For `activity` that means participant
 * commits, page views and telemetry all stall while the index builds — on the
 * very table whose row count grows with the lifetime volume of the site. So
 * these cannot be ordinary drizzle migrations: `CREATE INDEX CONCURRENTLY`
 * refuses to run inside a transaction block, and drizzle's migrator wraps
 * migrations in one.
 *
 * `pnpm db:migrate` applies them after the migrations, so the documented setup
 * path still ends with a correct schema. They are pure performance — nothing
 * reads them for correctness — so a deployment that has not run them yet is
 * slow, never wrong.
 */
import type { Sql } from 'postgres';

export interface ConcurrentIndex {
  name: string;
  /** Must be `CREATE INDEX CONCURRENTLY IF NOT EXISTS` so re-running is a no-op. */
  create: string;
}

export const CONCURRENT_INDEXES: ConcurrentIndex[] = [
  {
    name: 'activity_commitment_lookup',
    // Hot paths look up activity rows by the commitmentId inside `payload`: the
    // reminder dispatcher's NOT EXISTS and the send-time guard. Without an
    // expression index Postgres scans every row of the matching event_type to
    // prove a miss. The dispatcher scans the whole reminder lead window rather
    // than a two-hour slice, which makes that scan both wider and unavoidable.
    //
    // Partial, because these are the only event types ever queried this way.
    create: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_commitment_lookup"
      ON "activity" (("payload"->>'commitmentId'))
      WHERE "event_type" IN ('reminder.sent', 'commitment.confirmation_sent')`,
  },
  {
    name: 'activity_told_lookup',
    // `toldDifferentTime` (src/jobs/notify-rules.ts) finds the newest of the
    // three emails that tell a participant their slot's time, for one
    // commitment. The index above leaves out 'slot.change_sent', so the
    // planner can't use it. This one matches that lookup's event list and its
    // ORDER BY. The lookup leaves out the signup on purpose: with a
    // `signup_id` condition beside it, the planner still combined this index
    // with `activity_by_signup_occurred`, walking the signup's whole history,
    // page views included. A new name rather than a widened `activity_commitment_lookup`,
    // because IF NOT EXISTS never changes an index that's already there, and
    // the reminder dispatcher and send-time guard still use that one.
    create: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_told_lookup"
      ON "activity" (("payload"->>'commitmentId'), "occurred_at")
      WHERE "event_type" IN ('commitment.confirmation_sent', 'reminder.sent', 'slot.change_sent')`,
  },
  {
    name: 'activity_move_lookup',
    // A slot's moves, newest or oldest first: `moveOfThisSlot` in
    // src/jobs/notify-rules.ts, which the reminder and slot-change jobs ask
    // of every commitment they check. Without it the planner reaches for the
    // signup's whole history (`activity_by_signup_occurred`), page views
    // included, or every move on the instance (`activity_by_event`).
    create: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_move_lookup"
      ON "activity" (("payload"->>'slotId'), "occurred_at")
      WHERE "event_type" = 'slot.rescheduled'`,
  },
  {
    name: 'activity_confirmed_lookup',
    // When a held sign-up was confirmed: `commitmentFinalAt` in
    // src/jobs/notify-rules.ts, which the reminder scan asks of every sign-up
    // in the lead time. Without it the planner reads every confirming on the
    // instance (`activity_by_event`). Empty on a site that holds no sign-ups.
    create: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_confirmed_lookup"
      ON "activity" (("payload"->>'commitmentId'))
      WHERE "event_type" = 'commitment.confirmed'`,
  },
];

/**
 * Creates any missing concurrent index, and rebuilds any left invalid.
 *
 * A `CREATE INDEX CONCURRENTLY` that fails partway leaves an *invalid* index
 * behind: it still occupies the name, so `IF NOT EXISTS` skips it forever, and
 * the planner never uses it. Dropping it first turns a one-off failure into
 * something the next `pnpm db:migrate` repairs on its own.
 */
export async function applyConcurrentIndexes(
  sql: Sql,
  log: (message: string) => void = () => {},
): Promise<void> {
  for (const index of CONCURRENT_INDEXES) {
    const invalid = await sql`
      SELECT 1 FROM pg_class c
      JOIN pg_index i ON i.indexrelid = c.oid
      WHERE c.relname = ${index.name} AND NOT i.indisvalid
      LIMIT 1
    `;
    if (invalid.length > 0) {
      log(`dropping invalid index ${index.name}`);
      await sql.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`);
    }
    await sql.unsafe(index.create);
  }
}

import { and, eq, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import type { Db, Queryable } from '@/db/client';
import { commitments } from '@/db/schema/commitments';
import { participants } from '@/db/schema/participants';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';

/**
 * Who may be emailed about a commitment at all, as named SQL rules over a
 * query joining commitments, participants, slots and signups: the confirmation
 * email applies these, and the worker's emails apply them as part of
 * `notifiableRules`. Each rule holds when the email may go out, and its name
 * says why it can't when it doesn't.
 */
export const sendableRules = {
  // Not a held one (`tentative`): it may never become final, and its site
  // says what it has to say (src/services/held-commitments.ts). Nor a
  // cancelled one.
  'commitment not confirmed': eq(commitments.status, 'confirmed'),
  'signup deleted': isNull(signups.deletedAt),
  // Participants who gave no email: there is nowhere to send one.
  'participant has no email': isNotNull(participants.email),
} satisfies Record<string, SQL>;

/**
 * Who the worker may email about a slot they hold: `sendableRules` and the
 * rules below. Reminders and slot-change emails both start from these, so the
 * reminders setting and a participant's unsubscribe silence both, and a
 * change to one rule is a change to both. None of the rules below applies to
 * the confirmation, which acknowledges a sign-up just made.
 *
 * The confirmation's promise of a reminder is the TypeScript side of the same
 * switches (`willSendReminder` in src/lib/reminder-eligibility.ts).
 */
export const notifiableRules = {
  ...sendableRules,
  // 'closed' too, not just 'open'. Closing a signup means "no longer
  // collecting responses" — the commitments already made stay valid and
  // their participants still need the reminder. Excluding it silently
  // cancelled reminders whenever an organizer tidied up after sign-ups
  // ended, which the shorter default lead makes far more likely: at 24h,
  // closing the evening before the event now lands inside the window.
  // 'draft' and 'archived' stay excluded — never public, and put away.
  'signup not open or closed': or(eq(signups.status, 'open'), eq(signups.status, 'closed'))!,
  'slot has no date': isNotNull(slots.slotAt),
  'slot passed': sql`${slots.slotAt} > now()`,
  'reminders off': sql`COALESCE((${signups.settings}->>'sendReminders')::boolean, true) = true`,
  // Participants who unsubscribed from this signup's reminders.
  'participant opted out': isNull(participants.remindersOptedOutAt),
} satisfies Record<string, SQL>;

/**
 * Joins a select from commitments to the commitment's slot, signup and
 * participant: the query shape every rule above is written over. The
 * confirmation email, the reminder and slot-change scans, and `skipReasons`
 * all go through it, so the rows a job decides on and the reasons it logs come
 * from the same join. Pass `db.select(…).from(commitments).$dynamic()`.
 */
export function joinCommitmentTables<T extends PgSelect>(query: T) {
  return query
    .innerJoin(slots, eq(slots.id, commitments.slotId))
    .innerJoin(signups, eq(signups.id, commitments.signupId))
    .innerJoin(participants, eq(participants.id, commitments.participantId));
}

/**
 * When the commitment became final: when its site confirmed it, if it was held
 * (its `commitment.confirmed` row, src/services/held-commitments.ts), and when
 * it was made otherwise. Both the confirmation's promise of a reminder and the
 * reminder's own timing count from this, so the two can't disagree.
 *
 * The row is found through `activity_confirmed_lookup`, by the commitment
 * alone, for the reason `moveOfThisSlot` gives.
 */
export const commitmentFinalAt = sql`coalesce(
  (
    SELECT max(f.occurred_at) FROM activity f
    WHERE f.event_type = 'commitment.confirmed'
      AND (f.payload->>'commitmentId') = ${commitments.id}
  ),
  ${commitments.createdAt}
)`.mapWith(commitments.createdAt);

/**
 * A `slot.rescheduled` row, aliased `m`, for the slot in the joined query,
 * found through `activity_move_lookup`.
 *
 * Not scoped to the slot's signup, on purpose: a slot id is unique, and a move
 * is always recorded under its own slot's signup, so the result is the same,
 * but inside a correlated subquery Postgres takes a `signup_id` condition as
 * a reason to walk `activity_by_signup_occurred`, the signup's whole history,
 * page views included, for every commitment it checks.
 */
export const moveOfThisSlot: SQL = sql`m.event_type = 'slot.rescheduled'
  AND (m.payload->>'slotId') = ${slots.id}`;

/**
 * A slot's time cut to milliseconds, ready to compare with a time an activity
 * row logged. Payloads store slot times as `toISOString()` strings, which keep
 * milliseconds, while `slots.slot_at` is a `timestamptz` that can hold
 * microseconds, so a comparison of the two must cut the column first or stop
 * matching. Wraps only the cut, so callers choose `=` or `IS DISTINCT FROM`.
 * It reads the slot in the joined query.
 */
export const slotTimeAsLogged: SQL = sql`date_trunc('milliseconds', ${slots.slotAt})`;

/**
 * The slot's time now is one the organizer moved it to: the newest move's `to`
 * is where the slot is (see `slotTimeAsLogged`). A slot never moved holds too. It fails when a field change re-timed the slot after
 * its last move: retyping a field to Time, deleting a Time field or changing
 * which date reminders follow gives slots a new `slot_at` through
 * `rebuildSlotAt` without moving them, and records no move. The slot's date
 * and time didn't change, so that new instant is news to nobody, and neither
 * a slot-change email nor a reminder may say the slot moved because of it.
 */
export const slotTimeFromMove: SQL = sql`(
  NOT EXISTS (SELECT 1 FROM activity m WHERE ${moveOfThisSlot})
  OR (
    SELECT (m.payload->>'to')::timestamptz FROM activity m
    WHERE ${moveOfThisSlot}
    ORDER BY m.occurred_at DESC
    LIMIT 1
  ) = ${slotTimeAsLogged}
)`;

/**
 * The slot has sat still for `SLOT_CHANGE_SETTLE_MINUTES` since its last move.
 * One move by the organizer is often several saves, so an email about the
 * slot's time waits for it to settle: a slot-change email, and a reminder too,
 * or a reminder sent between two saves names a time that never stuck and a
 * change email for the real one follows.
 */
export const slotSettled: SQL = sql`NOT EXISTS (
  SELECT 1 FROM activity m
  WHERE ${moveOfThisSlot}
    AND m.occurred_at > now() - make_interval(mins => ${SLOT_CHANGE_SETTLE_MINUTES})
)`;

/**
 * The names of the rules in `rules` a commitment fails right now, or null when
 * there is no such commitment. Only for logging a skipped send: it reads the
 * same rules the condition is built from, so the reasons cannot drift from
 * what the scan and the job decide.
 */
export async function skipReasons(
  db: Db,
  commitmentId: string,
  rules: Record<string, SQL>,
): Promise<string[] | null> {
  const failed = Object.entries(rules).map(
    ([reason, rule]) => sql`CASE WHEN coalesce(${rule}, false) THEN NULL ELSE ${reason}::text END`,
  );
  const [row] = await joinCommitmentTables(
    db
      .select({
        reasons: sql<string[]>`array_remove(ARRAY[${sql.join(failed, sql`, `)}], NULL)`,
      })
      .from(commitments)
      .$dynamic(),
  )
    .where(eq(commitments.id, commitmentId))
    .limit(1);
  return row ? row.reasons : null;
}

/** Every rule in `rules`, joined with AND. */
export function allOf(rules: Record<string, SQL>): SQL {
  return and(...Object.values(rules))!;
}

/**
 * The emails that tell a participant their slot's time: the confirmation, a
 * reminder and a slot-change email. The newest of them is what the
 * participant was last told. `activity_told_lookup` in
 * src/db/concurrent-indexes.ts is a partial index over exactly these, so keep
 * the two lists the same.
 */
const TOLD_EVENTS = sql`('commitment.confirmation_sent', 'reminder.sent', 'slot.change_sent')`;

/**
 * Whether the slot time the participant was last told differs from the slot's
 * time now. SQL over the same four-table join as the rules above.
 *
 * The newest told email is found in the activity log. A reminder or change
 * email names its `slotAt`. A confirmation (and a reminder from before
 * reminders named their time) does not, so its time is read off the slot's
 * moves instead: the slot was at the `from` of the first `slot.rescheduled`
 * after that email, or, with no move since, where it is now. No told email at
 * all (the confirmation failed) counts from the commitment's creation, the
 * same way. The slot's side is compared as `slotTimeAsLogged`.
 */
export const toldDifferentTime: SQL = (() => {
  // Not scoped to the signup, for the reason `moveOfThisSlot` gives: the
  // commitment id alone finds its rows, through `activity_told_lookup`.
  const lastTold = (column: SQL) => sql`(
    SELECT ${column} FROM activity t
    WHERE t.event_type IN ${TOLD_EVENTS}
      AND (t.payload->>'commitmentId') = ${commitments.id}
    ORDER BY t.occurred_at DESC
    LIMIT 1
  )`;
  const toldAt = sql`coalesce(${lastTold(sql`t.occurred_at`)}, ${commitments.createdAt})`;
  const toldSlotAt = lastTold(sql`t.payload->'slotAt'`);
  // jsonb, so "no move since" (SQL NULL) and "moved from no time" (JSON null)
  // stay apart.
  const firstMoveFrom = sql`(
    SELECT m.payload->'from' FROM activity m
    WHERE ${moveOfThisSlot}
      AND m.occurred_at > ${toldAt}
    ORDER BY m.occurred_at ASC
    LIMIT 1
  )`;
  const now = slotTimeAsLogged;
  return sql`(CASE
    WHEN ${toldSlotAt} IS NOT NULL
      THEN (${toldSlotAt} #>> '{}')::timestamptz IS DISTINCT FROM ${now}
    ELSE ${firstMoveFrom} IS NOT NULL
      AND (${firstMoveFrom} #>> '{}')::timestamptz IS DISTINCT FROM ${now}
  END)`;
})();

/** The query `slotMovedSinceTold` runs, for one commitment. */
export function slotMovedSinceToldQuery(db: Queryable, commitmentId: string) {
  return db
    .select({ moved: sql<boolean>`(${toldDifferentTime} AND ${slotTimeFromMove})` })
    .from(commitments)
    .innerJoin(slots, eq(slots.id, commitments.slotId))
    .where(eq(commitments.id, commitmentId))
    .limit(1);
}

/**
 * Whether the organizer moved the commitment's slot since the participant was
 * last told its time: `toldDifferentTime`, and the slot's time now is one it
 * was moved to (`slotTimeFromMove`), as the slot-change email asks. False when
 * there is no such commitment.
 */
export async function slotMovedSinceTold(db: Db, commitmentId: string): Promise<boolean> {
  const [row] = await slotMovedSinceToldQuery(db, commitmentId);
  return row?.moved === true;
}

import { sql, type SQL } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { commitments } from '@/db/schema/commitments';
import { slots } from '@/db/schema/slots';
import { log } from '@/lib/log';
import { REMINDER_CUTOFF_HOURS } from '@/lib/reminder-eligibility';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { sendReminder } from '@/email/send';
import {
  allOf,
  commitmentFinalAt,
  joinCommitmentTables,
  moveOfSlot,
  notifiableRules,
  slotMovedSinceTold,
  slotSettled,
  slotTimeAsLogged,
} from './notify-rules';
import { getBoss, type ReminderSendPayload } from './queue';
import { QUEUES } from './queue-names';
import { loadDueRow, sendWorkerEmail, workerEmailParts } from './worker-email';

/** The reminder lead time as a SQL interval. Fixed for every signup. */
const leadInterval = sql`make_interval(hours => ${REMINDER_LEAD_HOURS})`;

/**
 * Whether a reminder.sent row still stands for the slot as it is now, so no
 * other reminder goes out. `reminder` is the row's payload and time, `slot`
 * the slot's id and time.
 *
 * A row stands for the time it reminded about, so a slot the organizer moves
 * after its reminder went out is reminded again for the new time. Rows
 * recorded before reminders named their time have no `slotAt`, and stand for
 * any time, so a deploy sends nothing twice.
 *
 * A row also stands while the slot hasn't moved since it was sent, whatever
 * its time says: a field change can give the slot a new `slot_at` without
 * moving it (see `slotTimeFromMove`), and the participant already has their
 * reminder for that slot.
 */
function reminderStands(
  reminder: { payload: SQL; occurredAt: SQL },
  slot: { slotId: SQL; slotAt: SQL },
): SQL {
  return sql`(
    coalesce((${reminder.payload}->>'slotAt')::timestamptz = ${slotTimeAsLogged(slot.slotAt)}, true)
    OR NOT EXISTS (
      SELECT 1 FROM activity m
      WHERE ${moveOfSlot(slot.slotId)}
        AND m.occurred_at > ${reminder.occurredAt}
    )
  )`;
}

/**
 * No `eventType` row stands for the commitment in the row's join (see
 * reminderStands and `joinCommitmentTables`), whether the scan or the send job
 * asks. The event type is written into the SQL as a literal, not a
 * parameter, so the planner can match `reminder.sent` to the partial index
 * `activity_commitment_lookup`; a refusal is rare, and `activity_by_event`
 * finds it.
 */
function reminderNotRecorded(eventType: 'reminder.sent' | 'reminder.refused'): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM activity a
    WHERE a.event_type = ${sql.raw(`'${eventType}'`)}
      AND (a.payload->>'commitmentId') = ${commitments.id}
      AND ${reminderStands(
        { payload: sql`a.payload`, occurredAt: sql`a.occurred_at` },
        {
          slotId: sql`${slots.id}`,
          slotAt: sql`${slots.slotAt}`,
        },
      )}
  )`;
}

/**
 * When a commitment's reminder is due: the rules for emailing a participant at
 * all (`notifiableRules`), the reminder's own timing, and no reminder already
 * sent or refused for the slot as it is now (see `reminderStands`).
 *
 * The scan queues jobs with them and the send job re-reads its row through
 * them, because the job runs later: seconds normally, hours when the worker is
 * stopped or backed up. In that gap the organizer can archive the signup, turn
 * reminders off or move the slot, the participant can unsubscribe, and the
 * slot can pass. One set of rules means the two cannot disagree on any of it,
 * and the names let the job log which rule a skipped reminder failed, and
 * `pnpm reminders:due` print them (scripts/dev-reminders.ts).
 */
export const reminderDueRules = {
  ...notifiableRules,
  // Inside the reminder lead time.
  'slot beyond the lead time': sql`${slots.slotAt} <= now() + ${leadInterval}`,
  // Final long enough before the slot that the reminder isn't a repeat of the
  // confirmation (see REMINDER_CUTOFF_HOURS). Not in notifiableRules: a late
  // sign-up still hears when the organizer moves their slot.
  'confirmed within a day of the slot': sql`${commitmentFinalAt} < ${slots.slotAt} - make_interval(hours => ${REMINDER_CUTOFF_HOURS})`,
  // Not while the organizer may still be moving the slot, as for slot-change
  // emails: a reminder between two saves would name a time that never stuck.
  'slot still moving': slotSettled,
  // Not reminded already for this slot time: the only thing that stops a
  // second reminder, since the queue dedupes nothing (see dispatchReminders).
  'reminder already sent': reminderNotRecorded('reminder.sent'),
  // Not refused for good at this time: another try would be refused again.
  'address refused for this time': reminderNotRecorded('reminder.refused'),
} satisfies Record<string, SQL>;

/**
 * Every rule in `reminderDueRules`: the reminder is due now. The slot-change
 * email asks it too, and leaves a move to the reminder when it is (see
 * `slotChangeDueRules` in slot-changes.ts).
 */
export const reminderDueCondition = allOf(reminderDueRules);

/**
 * Selects the commitments whose reminder is *due* — slot still in the future,
 * but now within the signup's reminder lead time — and that have no
 * reminder.sent or reminder.refused activity row yet for the slot's current
 * time.
 *
 * This is a "due now" test rather than a window around the lead time. A window
 * silently drops every reminder whose moment passed while the worker was down;
 * a due test re-selects those commitments on the next healthy tick, so an
 * outage delays reminders instead of losing them.
 *
 * The `commitmentFinalAt` guard skips anyone who signed up, or whose held
 * sign-up was confirmed, less than `REMINDER_CUTOFF_HOURS` before the slot's
 * current time: their confirmation already has everything a reminder would
 * say, and a second email an hour later reads like another sign-up or a change. It is relative to the slot,
 * not to now, on purpose. A guard relative to now (`created_at < now() - 1h`)
 * was the rule while the lead could be 72 hours, when cutting off at the
 * reminder point would have left everyone who signed up two days ahead with
 * nothing; with the lead fixed at a day it only sent late sign-ups their
 * confirmation twice. Inside the lead time, this guard implies the hour's
 * settle that one gave.
 */
export async function selectDueReminders(db: Db): Promise<{ commitmentId: string }[]> {
  return joinCommitmentTables(
    db.select({ commitmentId: commitments.id }).from(commitments).$dynamic(),
  ).where(reminderDueCondition);
}

/** Enqueues one reminders.send job per due commitment. */
export async function dispatchReminders(): Promise<{ enqueued: number }> {
  const rows = await selectDueReminders(getDb());

  if (rows.length === 0) return { enqueued: 0 };
  const boss = await getBoss();
  let enqueued = 0;
  for (const r of rows) {
    const payload: ReminderSendPayload = { commitmentId: r.commitmentId };
    // The singletonKey dedupes nothing here. pg-boss enforces it only on
    // short, singleton and stately queues, or with singletonSeconds, and this
    // queue is standard, so a commitment still due at the next scan gets
    // another job even while one is waiting or retrying. What stops a second
    // email is the 'reminder already sent' rule, which sendReminderJob asks
    // again of its row; once a send is recorded, the same rule drops the
    // commitment from later scans.
    const jobId = await boss.send(QUEUES.reminderSend, payload, {
      singletonKey: r.commitmentId,
    });
    if (jobId) enqueued++;
  }
  log.info({ enqueued, scanned: rows.length }, 'reminders enqueued');
  return { enqueued };
}

export async function sendReminderJob(payload: ReminderSendPayload): Promise<void> {
  const db = getDb();
  // The scan's own rules, asked again of the row as it is now (see
  // reminderDueRules): anything that changed while the job waited, from an
  // archived signup to an unsubscribe to a slot moved later, shows up here as
  // no row, logged with the rules it failed.
  //
  // This is also the idempotency guard, and the only one: the queue does not
  // dedupe (see dispatchReminders), so a commitment can have several jobs, and
  // the first to send records reminder.sent for the rest to fail 'reminder
  // already sent' on, standing for the slot as it is now (see reminderStands).
  // A refusal for this time stops it the same way. A check, not a lock: it
  // holds only while a single worker process runs this queue's jobs one at a
  // time. Two worker processes could each take a job for the same commitment,
  // both find no row, and both send, which is why an instance runs exactly one
  // `pnpm worker`. It also cannot catch an email that went out when recording
  // it then failed; that job's retry sends it again.
  //
  // One at a time is per queue: a slot-change send for the same commitment can
  // run alongside this. It sends nothing while this reminder is due, so what
  // stops two emails there is its own rule, not this check.
  const due = await loadDueRow(db, payload.commitmentId, reminderDueRules, {
    notFound: 'commitment not found for reminder',
    notDue: 'reminder no longer due; skipping',
  });
  if (!due) return;
  const { row, to, slotAt } = due;

  // The last email the participant got, a reminder, a change email or the
  // confirmation, was for another slot time, and the organizer moved the slot
  // to this one since: this reminder says so. A move they were already told
  // about by a change email reads as a normal reminder, and so does a new
  // time a field change gave the slot, as for the slot-change email.
  const changed = await slotMovedSinceTold(db, payload.commitmentId);

  const { props, unsubscribePostUrl } = await workerEmailParts(db, row);
  await sendWorkerEmail(
    db,
    row,
    slotAt,
    { sent: 'reminder.sent', refused: 'reminder.refused' },
    () => sendReminder(to, { ...props, changed }, { unsubscribePostUrl }),
  );
}

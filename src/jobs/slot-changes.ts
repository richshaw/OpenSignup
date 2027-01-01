import { and, inArray, sql, type SQL } from 'drizzle-orm';
import { getDb, type Queryable } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { slots } from '@/db/schema/slots';
import { log } from '@/lib/log';
import { sendSlotChanged } from '@/email/send';
import {
  allOf,
  joinCommitmentTables,
  moveOfThisSlot,
  notifiableRules,
  slotSettled,
  slotTimeAsLogged,
  slotTimeFromMove,
  toldDifferentTime,
} from './notify-rules';
import { getBoss, type ReminderSendPayload, type SlotChangeSendPayload } from './queue';
import { QUEUES, REMINDER_DISPATCH_EVERY_MINUTES } from './queue-names';
import { reminderDueCondition } from './reminders';
import { loadDueRow, sendWorkerEmail, workerEmailParts } from './worker-email';

/**
 * Moves older than this are not looked for. An email about a slot that moved
 * more than a week ago, and was never sent because the worker was down all
 * that time, would be news to nobody; the reminder for the new time still
 * says it changed. It also keeps the scan off the whole history of moves.
 */
const LOOKBACK_DAYS = 7;

/**
 * When a participant is due an email telling them their slot moved: they could
 * get a reminder (`notifiableRules`: same switches, so reminders off or an
 * unsubscribe means no word of a move either), the slot has moved and then sat
 * still for `SLOT_CHANGE_SETTLE_MINUTES`, it is still where that move put it,
 * and the time the participant was last told is not where the slot is now. A
 * slot moved and moved back is settled where they were told, and sends nothing.
 *
 * The email is the slot-change one, or their reminder when that is due too
 * (see `slotChangeDueRules`).
 */
const moveUntoldRules = {
  ...notifiableRules,
  'slot not moved': sql`EXISTS (
    SELECT 1 FROM activity m
    WHERE ${moveOfThisSlot}
      AND m.occurred_at > now() - make_interval(days => ${LOOKBACK_DAYS})
  )`,
  'slot still moving': slotSettled,
  // Without this, a slot moved in the last week and then re-timed by a field
  // change would pass the two rules above, and everyone holding it would hear
  // it had moved. Only a time the organizer moved the slot to is news.
  'slot re-timed by a field change': slotTimeFromMove,
  'participant already knows the time': toldDifferentTime,
  // The mail server refused this email for good for the slot's time now, so
  // another try would be refused again. Kept out of toldDifferentTime: the
  // participant never got it, so a reminder still says the time changed.
  // Not scoped to the signup, for the reason `moveOfThisSlot` gives.
  'address refused for this time': sql`NOT EXISTS (
    SELECT 1 FROM activity r
    WHERE r.event_type = 'slot.change_refused'
      AND (r.payload->>'commitmentId') = ${commitments.id}
      AND (r.payload->>'slotAt')::timestamptz = ${slotTimeAsLogged}
  )`,
} satisfies Record<string, SQL>;

/**
 * When the slot-change email is the one to tell them: whenever their reminder
 * isn't due. A slot moved into the reminder lead time makes both due the
 * moment the move settles, and the reminder then says the time changed and
 * gives the new details, so it goes out alone. Someone who signed up too late
 * for a reminder still gets this email.
 *
 * As with reminders, the scan decides by these rules and the send job asks
 * them again of the row as it is then, so an unsubscribe, a reminders switch
 * or another move in between is seen by both the same way.
 */
const slotChangeDueRules = {
  ...moveUntoldRules,
  'reminder due instead': sql`(${reminderDueCondition}) IS NOT TRUE`,
} satisfies Record<string, SQL>;

/**
 * The commitments whose participant is due an email about a move now.
 * `reminderDue` says that email is their reminder, because it is due too.
 *
 * Two steps on purpose. The slots moved in the lookback window come first, in
 * a query of their own through the event index, and when there are none (the
 * usual case) that is the only statement. Written as one query with
 * `slots.id IN (SELECT …)`, Postgres joined every active commitment on the
 * instance to its slot and ran the field-change rule's subquery on each pair
 * before it narrowed to the moved slots: seconds every 2 minutes on a large
 * instance, however few slots had moved. With the ids in hand, it fetches
 * those slots by primary key and runs the rules on their commitments only.
 */
export async function selectDueSlotChanges(
  db: Queryable,
): Promise<{ commitmentId: string; reminderDue: boolean }[]> {
  const moved = await db
    .selectDistinct({ slotId: sql<string>`${activity.payload}->>'slotId'` })
    .from(activity)
    .where(
      and(
        sql`${activity.eventType} = 'slot.rescheduled'`,
        sql`${activity.occurredAt} > now() - make_interval(days => ${LOOKBACK_DAYS})`,
      ),
    );
  const slotIds = moved.flatMap((m) => (m.slotId ? [m.slotId] : []));
  if (slotIds.length === 0) return [];
  return dueOnSlotsQuery(db, slotIds);
}

/** The scan's second step: the due commitments on the slots `slotIds`. */
export function dueOnSlotsQuery(db: Queryable, slotIds: string[]) {
  return joinCommitmentTables(
    db
      .select({
        commitmentId: commitments.id,
        reminderDue: sql<boolean>`coalesce(${reminderDueCondition}, false)`,
      })
      .from(commitments)
      .$dynamic(),
  ).where(and(inArray(slots.id, slotIds), allOf(moveUntoldRules)));
}

/**
 * Enqueues one send job per due commitment: its reminder when that is due, or
 * its slot-change email. The reminder scan would queue the reminder too, but it
 * runs every `REMINDER_DISPATCH_EVERY_MINUTES`, and word of a move should be as
 * prompt whichever email brings it.
 */
export async function dispatchSlotChanges(): Promise<{ enqueued: number }> {
  const rows = await selectDueSlotChanges(getDb());

  if (rows.length === 0) return { enqueued: 0 };
  const boss = await getBoss();
  let enqueued = 0;
  let reminders = 0;
  for (const { commitmentId, reminderDue } of rows) {
    if (reminderDue) {
      const payload: ReminderSendPayload = { commitmentId };
      // Every signup's reminders wait in this queue, which takes a job every 2
      // seconds, and slots with only a date all come due in the same scan. So
      // these go ahead of the reminder scan's jobs, which have priority 0: word
      // of a move is more urgent than a reminder a day before.
      //
      // singletonSeconds makes pg-boss dedupe these, unlike the other sends: one
      // job per commitment in the time between two reminder scans. This scan
      // runs every 2 minutes, so for a slot many people hold, its repeats would
      // hold up everyone else's reminders. News of a later move isn't held back:
      // a move takes that long to settle anyway.
      const jobId = await boss.send(QUEUES.reminderSend, payload, {
        priority: 1,
        singletonKey: commitmentId,
        singletonSeconds: REMINDER_DISPATCH_EVERY_MINUTES * 60,
      });
      if (jobId) reminders++;
      continue;
    }
    const payload: SlotChangeSendPayload = { commitmentId };
    // As with reminders, the queue dedupes nothing: a commitment still due at
    // the next scan gets another job. The slot.change_sent row the first send
    // records makes the participant's last-told time the slot's time, which
    // drops the commitment from later scans and stops a second job here.
    const jobId = await boss.send(QUEUES.slotChangeSend, payload);
    if (jobId) enqueued++;
  }
  log.info({ enqueued, reminders, scanned: rows.length }, 'slot-change emails enqueued');
  return { enqueued: enqueued + reminders };
}

export async function sendSlotChangeJob(payload: SlotChangeSendPayload): Promise<void> {
  const db = getDb();
  // The scan's rules asked again, and the only send guard: a second job for
  // the same commitment finds the slot.change_sent row the first one recorded
  // and its time the slot's own. A check, not a lock, so it holds while the
  // instance's one worker runs this queue's jobs one at a time, as for
  // reminders.
  //
  // A reminder for the same commitment can be sending meanwhile, from its own
  // queue. The rules are read in one statement, so that needs no lock: until
  // the reminder is recorded it is due, and this fails 'reminder due instead';
  // from then on, 'participant already knows the time'.
  const due = await loadDueRow(db, payload.commitmentId, slotChangeDueRules, {
    notFound: 'commitment not found for slot change',
    notDue: 'slot-change email no longer due; skipping',
  });
  if (!due) return;
  const { row, to, slotAt } = due;

  const { props, unsubscribePostUrl } = await workerEmailParts(db, row);
  await sendWorkerEmail(
    db,
    row,
    slotAt,
    { sent: 'slot.change_sent', refused: 'slot.change_refused' },
    () => sendSlotChanged(to, props, { unsubscribePostUrl }),
  );
}

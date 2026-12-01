/**
 * What the worker's emails to a participant about a slot they hold (the
 * reminder and the slot-change email) share: loading the commitment the job
 * names and logging why it was skipped, the links every such email carries,
 * and sending it, with the activity row that records it went out or was
 * refused for good.
 */
import type { SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { recordActivity } from '@/lib/activity';
import { isPermanentSendFailure } from '@/email/send-error';
import { log } from '@/lib/log';
import { reminderUnsubscribePostUrl, reminderUnsubscribeUrl } from '@/lib/links';
import { editTokenFor } from '@/lib/token';
import { reminderOptOutTokenFor } from '@/services/reminder-optout';
import {
  commitmentEmailProps,
  loadCommitmentRow,
  type CommitmentRow,
} from '@/email/commitment-row';
import { skipReasons } from './notify-rules';

/**
 * The commitment as it is now, if it still passes `condition` (every rule in
 * `rules`), with the email and slot time the rules guarantee. Otherwise logs
 * `messages.notFound` when there is no such commitment, or
 * `messages.notDue` with the names of the rules it fails, and returns nothing.
 */
export async function loadDueRow(
  db: Db,
  commitmentId: string,
  rules: Record<string, SQL>,
  condition: SQL,
  messages: { notFound: string; notDue: string },
): Promise<{ row: CommitmentRow; to: string; slotAt: Date } | undefined> {
  const row = await loadCommitmentRow(db, commitmentId, condition);
  if (!row) {
    const reasons = await skipReasons(db, commitmentId, rules);
    if (reasons === null) {
      log.warn({ commitmentId }, messages.notFound);
    } else {
      log.info({ commitmentId, reasons }, messages.notDue);
    }
    return undefined;
  }
  // The rules require an email and a slot time, so this only narrows the types.
  const to = row.participant.email;
  const slotAt = row.slot.slotAt;
  if (to === null || slotAt === null) return undefined;
  return { row, to, slotAt };
}

/**
 * The props every worker email to a participant shares, in its signup's
 * language, and the one-click unsubscribe target for its headers. One opt-out
 * link serves both emails, so one unsubscribe silences both.
 */
export async function workerEmailParts(db: Db, row: CommitmentRow) {
  const optOutToken = reminderOptOutTokenFor(row.participant.id);
  return {
    props: {
      // Edit tokens are HMAC(secret, commitment_id), so the job can re-derive
      // the participant's own link without storing anything recoverable.
      ...(await commitmentEmailProps(db, row, editTokenFor(row.commitment.id))),
      unsubscribeUrl: reminderUnsubscribeUrl(row.signup.slug, row.participant.id, optOutToken),
    },
    unsubscribePostUrl: reminderUnsubscribePostUrl(row.participant.id, optOutToken),
  };
}

type WorkerEmailEvents =
  | { sent: 'reminder.sent'; refused: 'reminder.refused' }
  | { sent: 'slot.change_sent'; refused: 'slot.change_refused' };

/**
 * Sends the email with `send`, then records `events.sent` for the slot time it
 * named: the row the jobs' own checks find before sending again.
 *
 * A send the mail server or Resend refused for good, for this address
 * (`isPermanentSendFailure`), records `events.refused` for that time instead
 * and returns, so the job isn't retried and the scans stop picking the
 * commitment for that time, as they would after a sent email. Sending again
 * would only be refused again, every scan until the slot passed, and that
 * costs the instance its standing with its mail relay. Any other failure
 * rejects as before, and the job retries: an outage delays the email rather
 * than losing it.
 */
export async function sendWorkerEmail(
  db: Db,
  row: CommitmentRow,
  slotAt: Date,
  events: WorkerEmailEvents,
  send: () => Promise<unknown>,
): Promise<void> {
  try {
    await send();
  } catch (err) {
    if (!isPermanentSendFailure(err)) throw err;
    // `err` is send()'s copy, cleaned of the address (see toSendFailure).
    log.warn(
      { commitmentId: row.commitment.id, eventType: events.refused, err },
      'email refused for good; not sending it again for this slot time',
    );
    await recordWorkerEmail(db, row, events.refused, slotAt);
    return;
  }
  await recordWorkerEmail(db, row, events.sent, slotAt);
}

async function recordWorkerEmail(
  db: Db,
  row: CommitmentRow,
  eventType: WorkerEmailEvents['sent'] | WorkerEmailEvents['refused'],
  slotAt: Date,
): Promise<void> {
  await recordActivity(db, {
    signupId: row.signup.id,
    workspaceId: row.signup.workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType,
    payload: {
      commitmentId: row.commitment.id,
      participantId: row.participant.id,
      channel: 'email',
      slotAt: slotAt.toISOString(),
    },
  });
}

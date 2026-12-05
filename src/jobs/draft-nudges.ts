/**
 * The one email an organizer gets about a draft they haven't published, a few
 * hours after creating it. Scheduled the way reminders are (`./reminders.ts`):
 * nothing is queued when the draft is created; a scan every 10 minutes finds
 * the drafts that have come due and queues one send job each, and a
 * `draft.nudge_sent` activity row is what keeps a draft from being picked
 * again.
 *
 * Read without an actor, as the reminder jobs read: the worker acts for no
 * organizer, and the rules below are what decide whom it may email.
 */
import { and, eq, sql, isNull, type SQL } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slotFields } from '@/db/schema/slot-fields';
import { slots } from '@/db/schema/slots';
import { sendDraftNudge } from '@/email/send';
import { isPermanentSendFailure } from '@/email/send-error';
import { localeOfOrganizer } from '@/i18n/locale';
import { recordActivity } from '@/lib/activity';
import { DRAFT_NUDGE_DELAY_HOURS, DRAFT_NUDGE_MAX_AGE_HOURS } from '@/lib/draft-nudge';
import { organizerEmailOn } from '@/lib/env';
import {
  buildPageUrl,
  organizerEmailUnsubscribePostUrl,
  organizerEmailUnsubscribeUrl,
} from '@/lib/links';
import { log } from '@/lib/log';
import { organizerEmailOptOutTokenFor } from '@/services/organizer-email-optout';
import { allOf, failedRuleNames } from './notify-rules';
import { getBoss, type DraftNudgeSendPayload } from './queue';
import { QUEUES } from './queue-names';

/**
 * When a draft's email is due, as named SQL rules over signups joined to
 * their organizer, in the style of `notifiableRules`. Each holds when the
 * email may go out, and its name says why it can't when it doesn't. The scan
 * queues jobs with them, and the send job asks them again of the draft as it
 * is when the job runs, which can be hours later if the worker was stopped:
 * by then the organizer may have published, deleted or emptied it, or turned
 * the email off, or an earlier job may have sent it.
 */
export const draftNudgeDueRules = {
  'not a draft': eq(signups.status, 'draft'),
  'signup deleted': isNull(signups.deletedAt),
  'created too recently': sql`${signups.createdAt} <= now() - make_interval(hours => ${DRAFT_NUDGE_DELAY_HOURS})`,
  // Bounds the scan (see DRAFT_NUDGE_MAX_AGE_HOURS): the first deploy must
  // not email every old draft in the table.
  'created too long ago': sql`${signups.createdAt} > now() - make_interval(hours => ${DRAFT_NUDGE_MAX_AGE_HOURS})`,
  // A slot with something other than whitespace under one of the signup's
  // own fields. `->>` gives NULL for a missing key and for JSON null, which
  // fail the match. Values under a ref no field has don't count, as they
  // don't show anywhere.
  'no slot filled in': sql`EXISTS (
    SELECT 1 FROM ${slots}
    JOIN ${slotFields} ON ${slotFields.signupId} = ${slots.signupId}
    WHERE ${slots.signupId} = ${signups.id}
      AND (${slots.values} ->> ${slotFields.ref}) ~ '\\S'
  )`,
  // A draft a connected AI assistant created: the organizer is probably still
  // talking to it, and it gives them the links. Every change made through a
  // token carries `viaClientId` (`activityActor`).
  'made by an AI assistant': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} = 'signup.created'
      AND ${activity.payload} ? 'viaClientId'
  )`,
  // A copy is made on purpose, often well ahead of its dates (Run it again,
  // the REST API or an assistant's copy), and the organizer chose to leave it
  // a draft: "Run a signup again" tells them nobody gets an email about it.
  // copySignup records the original's id on `signup.created` as `copiedFrom`.
  'made as a copy': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} = 'signup.created'
      AND ${activity.payload} ? 'copiedFrom'
  )`,
  // The email's button opens a page to publish from: someone since made a
  // viewer of the workspace, or taken out of it, can't. Active members only,
  // as the session counts them (src/auth/organizer-session.ts).
  'organizer can no longer edit it': sql`EXISTS (
    SELECT 1 FROM ${workspaceMembers}
    WHERE ${workspaceMembers.workspaceId} = ${signups.workspaceId}
      AND ${workspaceMembers.organizerId} = ${signups.organizerId}
      AND ${workspaceMembers.status} = 'active'
      AND ${workspaceMembers.role} <> 'viewer'
  )`,
  'organizer opted out': isNull(organizers.organizerEmailsOptedOutAt),
  // Sent already, or refused for good by the mail server (see
  // sendDraftNudgeJob): another try would only be refused again.
  'already sent': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} IN ('draft.nudge_sent', 'draft.nudge_refused')
  )`,
} satisfies Record<string, SQL>;

const draftNudgeDueCondition = allOf(draftNudgeDueRules);

/**
 * The names of the rules a draft fails right now, or null when there is no
 * such signup. Only for the log line of a skipped send.
 */
async function draftNudgeSkipReasons(db: Db, signupId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ reasons: failedRuleNames(draftNudgeDueRules) })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(eq(signups.id, signupId))
    .limit(1);
  return row ? row.reasons : null;
}

/** The drafts whose email is due now. */
export async function selectDueDraftNudges(db: Db): Promise<{ signupId: string }[]> {
  return db
    .select({ signupId: signups.id })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(draftNudgeDueCondition);
}

/**
 * Queues one draft-nudges.send job per due draft, unless the instance has
 * turned this email off (`ORGANIZER_EMAILS`), when it scans nothing.
 */
export async function dispatchDraftNudges(): Promise<{ enqueued: number }> {
  if (!organizerEmailOn('draft')) return { enqueued: 0 };
  const rows = await selectDueDraftNudges(getDb());
  if (rows.length === 0) return { enqueued: 0 };
  const boss = await getBoss();
  let enqueued = 0;
  for (const r of rows) {
    const payload: DraftNudgeSendPayload = { signupId: r.signupId };
    // As in dispatchReminders, the singletonKey dedupes nothing on a standard
    // queue: a draft still due at the next scan gets another job, and the
    // 'already sent' rule in the send job is what stops a second email.
    const jobId = await boss.send(QUEUES.draftNudgeSend, payload, { singletonKey: r.signupId });
    if (jobId) enqueued++;
  }
  log.info({ enqueued, scanned: rows.length }, 'draft emails enqueued');
  return { enqueued };
}

export async function sendDraftNudgeJob(payload: DraftNudgeSendPayload): Promise<void> {
  // A job queued before the worker restarted with this email turned off. It
  // records nothing, so the draft is still due if the email is turned on
  // again while the draft is under DRAFT_NUDGE_MAX_AGE_HOURS old.
  if (!organizerEmailOn('draft')) {
    log.info({ signupId: payload.signupId }, 'draft emails are off (ORGANIZER_EMAILS); skipping');
    return;
  }
  const db = getDb();
  const [row] = await db
    .select({
      id: signups.id,
      title: signups.title,
      workspaceId: signups.workspaceId,
      organizerId: signups.organizerId,
      email: organizers.email,
      locale: organizers.locale,
    })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(and(eq(signups.id, payload.signupId), draftNudgeDueCondition))
    .limit(1);

  if (!row) {
    const reasons = await draftNudgeSkipReasons(db, payload.signupId);
    if (reasons === null) {
      log.warn({ signupId: payload.signupId }, 'signup not found for draft email');
    } else {
      log.info({ signupId: payload.signupId, reasons }, 'draft email no longer due; skipping');
    }
    return;
  }

  // The 'already sent' rule above is the only thing stopping a second email,
  // and it is a check, not a lock, as in sendReminderJob: it holds while one
  // worker process runs send jobs one at a time, which is why an instance
  // runs exactly one `pnpm worker`. It can't catch an email that went out
  // when recording it then failed; that job's retry sends it again.
  const token = organizerEmailOptOutTokenFor(row.organizerId);
  const event = await sendOrRefuse(row.id, () =>
    sendDraftNudge(
      row.email,
      {
        // The organizer's own language, as their screens are: the one stored
        // on their account (read in the query above), through the same rule.
        locale: localeOfOrganizer({ locale: row.locale }),
        signupTitle: row.title,
        buildUrl: buildPageUrl(row.id),
        unsubscribeUrl: organizerEmailUnsubscribeUrl(row.organizerId, token),
      },
      { unsubscribePostUrl: organizerEmailUnsubscribePostUrl(row.organizerId, token) },
    ),
  );

  await recordActivity(db, {
    signupId: row.id,
    workspaceId: row.workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType: event,
    payload: { channel: 'email' },
  });
}

/**
 * Sends with `send`, and says which row records it. A send the mail server
 * refused for good, for this address (`isPermanentSendFailure`), is recorded
 * as `draft.nudge_refused` instead of being retried, as `sendWorkerEmail`
 * does for a participant's: without it, the job would fail, and the next scan
 * queue it again, every 10 minutes for two days. Any other failure rejects,
 * and the job retries.
 */
async function sendOrRefuse(
  signupId: string,
  send: () => Promise<unknown>,
): Promise<'draft.nudge_sent' | 'draft.nudge_refused'> {
  try {
    await send();
    return 'draft.nudge_sent';
  } catch (err) {
    if (!isPermanentSendFailure(err)) throw err;
    // `err` is send()'s copy, cleaned of the address (see sendScrubbed).
    log.warn({ signupId, err }, 'draft email refused for good; not sending it again');
    return 'draft.nudge_refused';
  }
}

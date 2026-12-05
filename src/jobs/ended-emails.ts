/**
 * The one email an organizer gets once their signup is over: how many spots
 * were taken, and a button to run it again. Scheduled the way reminders are
 * (`./reminders.ts`): nothing is queued when a slot is dated; an hourly scan
 * finds the signups that have come due and queues one send job each, and a
 * `signup.ended_email_sent` activity row is what keeps a signup from being
 * picked again.
 *
 * Read without an actor, as the reminder jobs read: the worker acts for no
 * organizer, and the rules below are what decide whom it may email.
 */
import { and, eq, gt, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { sendSignupEnded } from '@/email/send';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { recordActivity } from '@/lib/activity';
import { ENDED_EMAIL_MAX_AGE_HOURS } from '@/lib/ended-email';
import { organizerEmailOn } from '@/lib/env';
import { runAgainUrl } from '@/lib/links';
import { log } from '@/lib/log';
import { OVER_HOURS_AFTER_LAST_SLOT } from '@/lib/run-again';
import { spotCounts } from '@/lib/spot-counts';
import { committedBySlot, holdsPlace } from '@/services/commitments';
import { lastSlotAtSql } from '@/services/signups';
import { listSlotsForSignup } from '@/services/slots';
import { allOf, failedRuleNames } from './notify-rules';
import {
  organizerOptOutLinks,
  ownerCanEdit,
  ownerHasEmailsOn,
  sendOrRefuse,
} from './organizer-email';
import { getBoss, type EndedEmailSendPayload } from './queue';
import { QUEUES } from './queue-names';

/** `hours` before now, as SQL. */
const hoursAgo = (hours: number) => sql`now() - make_interval(hours => ${hours})`;

/**
 * When a signup's email is due, as named SQL rules over signups joined to
 * their organizer, in the style of `notifiableRules`. Each holds when the
 * email may go out, and its name says why it can't when it doesn't. The scan
 * queues jobs with them, and the send job asks them again of the signup as it
 * is when the job runs: by then the organizer may have copied, archived or
 * deleted it, or turned the email off, or an earlier job may have sent it.
 */
export const endedEmailDueRules = {
  // Open or closed, as for reminders: a draft never ran, and an archived
  // signup has been put away, which can mean the event was called off.
  'signup not open or closed': or(eq(signups.status, 'open'), eq(signups.status, 'closed'))!,
  'signup deleted': isNull(signups.deletedAt),
  // Null too when there are no slots: an undated slot could be any time, so
  // the signup can't be told over.
  'a slot has no date': sql`${lastSlotAtSql} IS NOT NULL`,
  // Over by Run it again's rule (`signupFinished`): a day after its last slot.
  // Not `signupFinished` as a whole, which counts a signup closed early as
  // finished while its event is still ahead.
  'not over yet': sql`${lastSlotAtSql} < ${hoursAgo(OVER_HOURS_AFTER_LAST_SLOT)}`,
  // Bounds the scan (see ENDED_EMAIL_MAX_AGE_HOURS): the first deploy must
  // not email about every signup that ever ended.
  'over too long ago': sql`${lastSlotAtSql} > ${hoursAgo(ENDED_EMAIL_MAX_AGE_HOURS)}`,
  // A place held on one of its slots, as the header counts them (`holdsPlace`,
  // summed as `committedBySlot` sums them): with nobody signed up there's
  // nothing to report.
  'no spots taken': sql`EXISTS (
    SELECT 1 FROM ${commitments}
    JOIN ${slots} ON ${slots.id} = ${commitments.slotId}
    WHERE ${commitments.signupId} = ${signups.id}
      AND ${holdsPlace}
      AND ${commitments.quantity} > 0
  )`,
  // Run again already, whichever way: Make a copy, the API or an assistant
  // all go through `copySignup`, whose `signup.created` names the original.
  // A copy is made in the original's workspace.
  'copied already': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.workspaceId} = ${signups.workspaceId}
      AND ${activity.eventType} = 'signup.created'
      AND (${activity.payload} ->> 'copiedFrom') = ${signups.id}
  )`,
  // The button opens the Run it again card, which makes a copy (`ownerCanEdit`).
  'organizer can no longer edit it': ownerCanEdit,
  // The one switch the draft email has, which turns this one off too.
  'organizer opted out': ownerHasEmailsOn,
  // Sent already, or refused for good by the mail server (see
  // sendEndedEmailJob): another try would only be refused again. Once per
  // signup, ever: new dates after it went out are already running it again.
  'already sent': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} IN ('signup.ended_email_sent', 'signup.ended_email_refused')
  )`,
} satisfies Record<string, SQL>;

const endedEmailDueCondition = allOf(endedEmailDueRules);

/**
 * The names of the rules a signup fails right now, or null when there is no
 * such signup. Only for the log line of a skipped send.
 */
async function endedEmailSkipReasons(db: Db, signupId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ reasons: failedRuleNames(endedEmailDueRules) })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(eq(signups.id, signupId))
    .limit(1);
  return row ? row.reasons : null;
}

/**
 * The signups whose email is due now. Only those with a slot inside the
 * window are asked the rules, found through `slots_by_slot_at`: a signup
 * whose last slot is in the window has a slot there.
 */
export async function selectDueEndedEmails(db: Db): Promise<{ signupId: string }[]> {
  const inWindow = db
    .selectDistinct({ signupId: slots.signupId })
    .from(slots)
    .where(
      and(
        gt(slots.slotAt, hoursAgo(ENDED_EMAIL_MAX_AGE_HOURS)),
        lt(slots.slotAt, hoursAgo(OVER_HOURS_AFTER_LAST_SLOT)),
      ),
    );
  return db
    .select({ signupId: signups.id })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(and(inArray(signups.id, inWindow), endedEmailDueCondition));
}

/**
 * Queues one ended-emails.send job per due signup, unless the instance has
 * turned this email off (`ORGANIZER_EMAILS`), when it scans nothing.
 */
export async function dispatchEndedEmails(): Promise<{ enqueued: number }> {
  if (!organizerEmailOn('ended')) return { enqueued: 0 };
  const rows = await selectDueEndedEmails(getDb());
  if (rows.length === 0) return { enqueued: 0 };
  const boss = await getBoss();
  let enqueued = 0;
  for (const r of rows) {
    const payload: EndedEmailSendPayload = { signupId: r.signupId };
    // As in dispatchReminders, the singletonKey dedupes nothing on a standard
    // queue: a signup still due at the next scan gets another job, and the
    // 'already sent' rule in the send job is what stops a second email.
    const jobId = await boss.send(QUEUES.endedEmailSend, payload, { singletonKey: r.signupId });
    if (jobId) enqueued++;
  }
  log.info({ enqueued, scanned: rows.length }, 'ended emails enqueued');
  return { enqueued };
}

export async function sendEndedEmailJob(payload: EndedEmailSendPayload): Promise<void> {
  // A job queued before the worker restarted with this email turned off. It
  // records nothing, so the signup is still due if the email is turned on
  // again before its last slot is ENDED_EMAIL_MAX_AGE_HOURS past.
  if (!organizerEmailOn('ended')) {
    log.info({ signupId: payload.signupId }, 'ended emails are off (ORGANIZER_EMAILS); skipping');
    return;
  }
  const db = getDb();
  const [row] = await db
    .select({
      id: signups.id,
      title: signups.title,
      signupLocale: sql<string | null>`${signups.settings}->>'locale'`,
      workspaceId: signups.workspaceId,
      organizerId: signups.organizerId,
      lastSlotAt: lastSlotAtSql,
      email: organizers.email,
      locale: organizers.locale,
    })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(and(eq(signups.id, payload.signupId), endedEmailDueCondition))
    .limit(1);

  if (!row) {
    const reasons = await endedEmailSkipReasons(db, payload.signupId);
    if (reasons === null) {
      log.warn({ signupId: payload.signupId }, 'signup not found for ended email');
    } else {
      log.info({ signupId: payload.signupId, reasons }, 'ended email no longer due; skipping');
    }
    return;
  }

  // Spots taken, all slots together, as the signup's header counts them.
  const [signupSlots, filled] = await Promise.all([
    listSlotsForSignup(db, row.id),
    committedBySlot(db, row.id),
  ]);
  const { taken } = spotCounts(signupSlots, filled);

  // The 'already sent' rule above is the only thing stopping a second email,
  // and it is a check, not a lock, as in sendReminderJob: it holds while one
  // worker process runs send jobs one at a time, which is why an instance
  // runs exactly one `pnpm worker`. It can't catch an email that went out
  // when recording it then failed; that job's retry sends it again.
  const links = organizerOptOutLinks(row.organizerId);
  const event = await sendOrRefuse(
    row.id,
    () =>
      sendSignupEnded(
        row.email,
        {
          // The organizer's own language, as their screens are: the one stored
          // on their account (read in the query above), through the same rule.
          locale: localeOfOrganizer({ locale: row.locale }),
          signupTitle: row.title,
          // The title is the signup's own words, in its own language.
          signupLocale: localeOfSignup(row.signupLocale),
          taken,
          runAgainUrl: runAgainUrl(row.id, 'email'),
          unsubscribeUrl: links.unsubscribeUrl,
        },
        { unsubscribePostUrl: links.unsubscribePostUrl },
      ),
    { sent: 'signup.ended_email_sent', refused: 'signup.ended_email_refused' },
    'ended email',
  );

  await recordActivity(db, {
    signupId: row.id,
    workspaceId: row.workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType: event,
    payload: { organizerId: row.organizerId, lastSlotAt: row.lastSlotAt, taken },
  });
}

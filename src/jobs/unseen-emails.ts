/**
 * The one email an organizer gets when nobody has signed up for their signup
 * two days after it was published, and no visit to its page has been
 * counted: its link, the message the share panel offers to send with it, and
 * its sheet to print. Scheduled the way reminders are (`./reminders.ts`):
 * nothing is queued on publish; an hourly scan finds the signups that have
 * come due and queues one send job each, and a `signup.unseen_email_sent`
 * activity row is what keeps a signup from being picked again.
 *
 * It says nobody has signed up, which is certain, and never that nobody has
 * opened it, which isn't: a visit from a browser that sends Do Not Track or
 * Global Privacy Control isn't counted (src/lib/view-tracker.ts).
 *
 * Read without an actor, as the reminder jobs read: the worker acts for no
 * organizer, and the rules below are what decide whom it may email. What the
 * email carries comes from `getPublicSignup`, which needs no policy guard:
 * anyone with the link may see what it returns.
 */
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { sendSignupUnseen } from '@/email/send';
import { getServerTranslator } from '@/i18n/server';
import { localeOfOrganizer, localeOfSignup } from '@/i18n/locale';
import { recordActivity } from '@/lib/activity';
import { organizerEmailOn } from '@/lib/env';
import { buildPageUrl, printSheetUrl, publicSignupUrl } from '@/lib/links';
import { log } from '@/lib/log';
import { shareMessage } from '@/lib/share-message';
import { UNSEEN_EMAIL_DELAY_HOURS, UNSEEN_EMAIL_MAX_AGE_HOURS } from '@/lib/unseen-email';
import { signupShutReasonSql, slotInLockoutSql } from '@/services/signup-closing-sql';
import { getPublicSignup } from '@/services/signups';
import { allOf } from './notify-rules';
import {
  hoursAgo,
  joinOwner,
  organizerEmailSkipReasons,
  organizerOptOutLinks,
  ownerCanEdit,
  ownerColumns,
  ownerHasEmailsOn,
  sendOrRefuse,
} from './organizer-email';
import { getBoss, type UnseenEmailSendPayload } from './queue';
import { QUEUES } from './queue-names';

/**
 * When a signup's email is due, as named SQL rules over signups joined to
 * their organizer (`joinOwner`), in the style of `notifiableRules`. Each holds
 * when the email may go out, and its name says why it can't when it doesn't.
 * The scan queues jobs with them, and the send job asks them again of the
 * signup as it is when the job runs: by then someone may have visited or
 * signed up, the organizer may have closed it or turned the email off, or an
 * earlier job may have sent it.
 */
export const unseenEmailDueRules = {
  // Taking sign-ups, as signing up decides it (`signupShutReason`, in SQL):
  // open, and not past its closing time. Not closed: the organizer chose to
  // stop.
  'signup not open': sql`${signupShutReasonSql} IS DISTINCT FROM 'status'`,
  'signup deleted': isNull(signups.deletedAt),
  'past its closing time': sql`${signupShutReasonSql} IS DISTINCT FROM 'closes_at'`,
  // Timed from when it first opened (`opens_at`, set once by
  // `transitionStatus`), so a close and reopen doesn't restart it.
  'published too recently': sql`${signups.opensAt} <= ${hoursAgo(UNSEEN_EMAIL_DELAY_HOURS)}`,
  // But a signup that was closed for most of those two days hasn't had them
  // to be seen in: after a reopen, wait as long again before saying nobody
  // has signed up. Within the 72-hour bound below, a late reopen means no
  // email at all.
  'reopened too recently': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} = 'signup.reopened'
      AND ${activity.occurredAt} > ${hoursAgo(UNSEEN_EMAIL_DELAY_HOURS)}
  )`,
  // Bounds the scan (see UNSEEN_EMAIL_MAX_AGE_HOURS): the first deploy must
  // not email about every old signup nobody signed up for. NULL (never
  // opened) fails both.
  'published too long ago': sql`${signups.opensAt} > ${hoursAgo(UNSEEN_EMAIL_MAX_AGE_HOURS)}`,
  // Ever: a sign-up since cancelled or removed counts, and so does one whose
  // slot was deleted since, which takes its commitments but not their rows.
  'someone signed up': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} = 'commitment.created'
  )`,
  // A counted visit to its public page by anyone not signed in as one of its
  // organizers. A row from before visits said so has no `isOrganizer`, and
  // counts as a visit. Link copies and shares don't count: they show the
  // organizer has the link, not that anyone opened it.
  'someone visited': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} = 'signup.viewed'
      AND ${activity.actorType} = 'system'
      AND (${activity.payload} -> 'isOrganizer') IS DISTINCT FROM 'true'::jsonb
  )`,
  // A slot people can still take: open, and either undated or still ahead
  // and outside the signup's lockout (`slotInLockout`, in SQL). The link is
  // no use once every slot is closed, past or locked out.
  'no slot left to take': sql`EXISTS (
    SELECT 1 FROM ${slots}
    WHERE ${slots.signupId} = ${signups.id}
      AND ${slots.status} = 'open'
      AND (
        ${slots.slotAt} IS NULL
        OR (${slots.slotAt} > now() AND NOT ${slotInLockoutSql(signups.settings, slots.slotAt)})
      )
  )`,
  // The button opens the signup's Build tab, whose header has Share.
  'organizer can no longer edit it': ownerCanEdit,
  // The one switch on the organizer's account, shared with the draft email
  // and the email after a signup is over.
  'organizer opted out': ownerHasEmailsOn,
  // Sent already, or refused for good by the mail server (see
  // sendUnseenEmailJob): another try would only be refused again. Once per
  // signup, ever, so not again after a close and reopen.
  'already sent': sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} IN ('signup.unseen_email_sent', 'signup.unseen_email_refused')
  )`,
} satisfies Record<string, SQL>;

const unseenEmailDueCondition = allOf(unseenEmailDueRules);

/**
 * The signups whose email is due now. Open signups only, found through
 * `signups_by_status`; the rules then bound them by when they first opened.
 */
export async function selectDueUnseenEmails(db: Db): Promise<{ signupId: string }[]> {
  return joinOwner(db.select({ signupId: signups.id }).from(signups).$dynamic()).where(
    and(eq(signups.status, 'open'), unseenEmailDueCondition),
  );
}

/**
 * Queues one unseen-emails.send job per due signup, unless the instance has
 * turned this email off (`ORGANIZER_EMAILS`), when it scans nothing.
 */
export async function dispatchUnseenEmails(): Promise<{ enqueued: number }> {
  if (!organizerEmailOn('unseen')) return { enqueued: 0 };
  const rows = await selectDueUnseenEmails(getDb());
  if (rows.length === 0) return { enqueued: 0 };
  const boss = await getBoss();
  let enqueued = 0;
  for (const r of rows) {
    const payload: UnseenEmailSendPayload = { signupId: r.signupId };
    // As in dispatchReminders, the singletonKey dedupes nothing on a standard
    // queue: a signup still due at the next scan gets another job, and the
    // 'already sent' rule in the send job is what stops a second email.
    const jobId = await boss.send(QUEUES.unseenEmailSend, payload, { singletonKey: r.signupId });
    if (jobId) enqueued++;
  }
  log.info({ enqueued, scanned: rows.length }, 'unseen emails enqueued');
  return { enqueued };
}

export async function sendUnseenEmailJob(payload: UnseenEmailSendPayload): Promise<void> {
  // A job queued before the worker restarted with this email turned off. It
  // records nothing, so the signup is still due if the email is turned on
  // again before it first opened UNSEEN_EMAIL_MAX_AGE_HOURS ago.
  if (!organizerEmailOn('unseen')) {
    log.info({ signupId: payload.signupId }, 'unseen emails are off (ORGANIZER_EMAILS); skipping');
    return;
  }
  const db = getDb();
  const [row] = await joinOwner(
    db
      .select({ signup: signups, ...ownerColumns })
      .from(signups)
      .$dynamic(),
  )
    .where(and(eq(signups.id, payload.signupId), unseenEmailDueCondition))
    .limit(1);

  if (!row) {
    const reasons = await organizerEmailSkipReasons(db, payload.signupId, unseenEmailDueRules);
    if (reasons === null) {
      log.warn({ signupId: payload.signupId }, 'signup not found for unseen email');
    } else {
      log.info({ signupId: payload.signupId, reasons }, 'unseen email no longer due; skipping');
    }
    return;
  }

  // What the public page reads, from the row just read: its slots, fields
  // and spots taken, so the message is the one the share panel offers.
  const read = await getPublicSignup(db, row.signup);
  if (!read.ok) {
    // The rules above let only an open, live signup through.
    log.warn({ signupId: row.signup.id }, 'unseen email: signup not readable; skipping');
    return;
  }
  const signup = read.value;
  const publicUrl = publicSignupUrl(signup.slug);
  // The message is the signup's own words, for the people it's sent to, in
  // the signup's language, as the share panel builds it (the signup layout).
  const signupLocale = localeOfSignup(signup.settings.locale);
  const message = shareMessage(
    signup,
    publicUrl,
    { locale: signupLocale, t: getServerTranslator(signupLocale, 'participant.share') },
    signup.committedBySlot,
  );

  // The 'already sent' rule above is the only thing stopping a second email,
  // and it is a check, not a lock, as in sendReminderJob: it holds while one
  // worker process runs send jobs one at a time, which is why an instance
  // runs exactly one `pnpm worker`. It can't catch an email that went out
  // when recording it then failed; that job's retry sends it again.
  const links = organizerOptOutLinks(row.organizerId);
  const event = await sendOrRefuse(
    signup.id,
    () =>
      sendSignupUnseen(
        row.email,
        {
          // The organizer's own language, as their screens are: the one stored
          // on their account (read in the query above), through the same rule.
          locale: localeOfOrganizer({ locale: row.locale }),
          signupTitle: signup.title,
          signupLocale,
          publicUrl,
          message,
          printUrl: printSheetUrl(signup.slug),
          buildUrl: buildPageUrl(signup.id),
          unsubscribeUrl: links.unsubscribeUrl,
        },
        { unsubscribePostUrl: links.unsubscribePostUrl },
      ),
    { sent: 'signup.unseen_email_sent', refused: 'signup.unseen_email_refused' },
    'unseen email',
  );

  await recordActivity(db, {
    signupId: signup.id,
    workspaceId: signup.workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType: event,
    payload: { organizerId: row.organizerId, publishedAt: signup.opensAt },
  });
}

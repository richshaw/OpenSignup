/**
 * What the worker's emails to an organizer about one of their signups share:
 * the email about a draft they haven't published (./draft-nudges.ts), the
 * one about a signup nobody has signed up for (./unseen-emails.ts) and the
 * one after a signup is over (./ended-emails.ts). Each goes to the signup's
 * creator, in the language stored on their account (read with
 * `ownerColumns`, over `joinOwner`), each is turned off by the one switch on
 * their account (`organizers.organizer_emails_opted_out_at`,
 * src/services/organizer-email-optout.ts), and each records a sent or refused
 * row that stops a second email.
 */
import { eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import type { Db } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { isPermanentSendFailure } from '@/email/send-error';
import { organizerEmailUnsubscribePostUrl, organizerEmailUnsubscribeUrl } from '@/lib/links';
import { log } from '@/lib/log';
import { organizerEmailOptOutTokenFor } from '@/services/organizer-email-optout';
import { failedRuleNames } from './notify-rules';

/** `hours` before now, as SQL: the edges of each organizer email's window. */
export const hoursAgo = (hours: number): SQL => sql`now() - make_interval(hours => ${hours})`;

/**
 * Joins a select from signups to the signup's creator: the query shape every
 * rule below, and each email's own rules, are written over. Each email's
 * scan, its send job and the reasons a skipped send logs all go through it.
 * Pass `db.select(…).from(signups).$dynamic()`.
 */
export function joinOwner<T extends PgSelect>(query: T) {
  return query.innerJoin(organizers, eq(organizers.id, signups.organizerId));
}

/**
 * Whom a send job emails, read in the same statement as the signup and its
 * rules, over `joinOwner`: the signup's creator, their address, and the
 * language stored on their account, for `localeOfOrganizer`, as their
 * screens and the sign-in email (`signInEmailLocale`) take it.
 */
export const ownerColumns = {
  organizerId: signups.organizerId,
  email: organizers.email,
  locale: organizers.locale,
};

/**
 * The names of the rules in `rules` the signup fails right now, or null when
 * there is no such signup (see `failedRuleNames`). Only for the log line of a
 * skipped send.
 */
export async function organizerEmailSkipReasons(
  db: Db,
  signupId: string,
  rules: Record<string, SQL>,
): Promise<string[] | null> {
  const [row] = await joinOwner(
    db
      .select({ reasons: failedRuleNames(rules) })
      .from(signups)
      .$dynamic(),
  )
    .where(eq(signups.id, signupId))
    .limit(1);
  return row ? row.reasons : null;
}

/**
 * The signup's creator can still change it: an active member of its
 * workspace, and not a viewer. Each email's button opens a page to act from
 * (publish, share, make a copy), which someone since made a viewer of the
 * workspace, or taken out of it, can't. Active members only, as the session
 * counts them (src/auth/organizer-session.ts). SQL over a query on signups.
 */
export const ownerCanEdit: SQL = sql`EXISTS (
  SELECT 1 FROM ${workspaceMembers}
  WHERE ${workspaceMembers.workspaceId} = ${signups.workspaceId}
    AND ${workspaceMembers.organizerId} = ${signups.organizerId}
    AND ${workspaceMembers.status} = 'active'
    AND ${workspaceMembers.role} <> 'viewer'
)`;

/**
 * The organizer hasn't turned these emails off. SQL over a query joining
 * signups to their organizer.
 */
export const ownerHasEmailsOn: SQL = isNull(organizers.organizerEmailsOptedOutAt);

/**
 * The link at the foot of an organizer email, to the page that turns these
 * emails off, and the one-click unsubscribe target for its headers: the API
 * route, never the page (see `sendDraftNudge`).
 */
export function organizerOptOutLinks(organizerId: string) {
  const token = organizerEmailOptOutTokenFor(organizerId);
  return {
    unsubscribeUrl: organizerEmailUnsubscribeUrl(organizerId, token),
    unsubscribePostUrl: organizerEmailUnsubscribePostUrl(organizerId, token),
  };
}

/**
 * Sends with `send`, and says which row records it: `events.sent`, or, for a
 * send the mail server refused for good, for this address
 * (`isPermanentSendFailure`), `events.refused`, so the job isn't retried, as
 * `sendWorkerEmail` does for a participant's: without it, the job would fail,
 * and each later scan queue it again while the signup stays due. Any other
 * failure rejects, and the job retries. `what` names the email in the log.
 */
export async function sendOrRefuse<Sent extends string, Refused extends string>(
  signupId: string,
  send: () => Promise<unknown>,
  events: { sent: Sent; refused: Refused },
  what: string,
): Promise<Sent | Refused> {
  try {
    await send();
    return events.sent;
  } catch (err) {
    if (!isPermanentSendFailure(err)) throw err;
    // `err` is send()'s copy, cleaned of the address (see sendScrubbed).
    log.warn({ signupId, err }, `${what} refused for good; not sending it again`);
    return events.refused;
  }
}

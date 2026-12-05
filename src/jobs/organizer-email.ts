/**
 * What the worker's emails to an organizer about one of their signups share:
 * the email about a draft they haven't published (./draft-nudges.ts) and the
 * one after a signup is over (./ended-emails.ts). Both go to the signup's
 * creator, in the language stored on their account, both are turned off by
 * the one switch on their account (`organizers.organizer_emails_opted_out_at`,
 * src/services/organizer-email-optout.ts), and both record a sent or refused
 * row that stops a second email.
 */
import { isNull, sql, type SQL } from 'drizzle-orm';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { isPermanentSendFailure } from '@/email/send-error';
import { organizerEmailUnsubscribePostUrl, organizerEmailUnsubscribeUrl } from '@/lib/links';
import { log } from '@/lib/log';
import { organizerEmailOptOutTokenFor } from '@/services/organizer-email-optout';

/**
 * The signup's creator can still change it: an active member of its
 * workspace, and not a viewer. Both emails' buttons open a page to act from
 * (publish, make a copy), which someone since made a viewer of the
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

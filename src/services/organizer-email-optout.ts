/**
 * The organizer's switch for the emails the worker sends them about their own
 * signups (`ORGANIZER_EMAIL_KINDS` in src/lib/organizer-emails.ts): the email
 * about a draft they haven't published (src/jobs/draft-nudges.ts), the one
 * when nobody has signed up for one they published
 * (src/jobs/unseen-emails.ts), and the one after a signup of theirs is over
 * (src/jobs/ended-emails.ts). It is set from the link in those emails.
 *
 * Shaped like the participant's reminder opt-out (`./reminder-optout.ts`): the
 * link carries `HMAC(AUTH_SECRET, organizerId + 'organizer-email-optout')`, so
 * nothing extra is stored and the token can't be replayed as any other kind.
 * No sign-in: the link has to work on a phone that has never signed in, and
 * for a mail provider's unattended one-click POST, and the token is what
 * proves the request came from that organizer's inbox. So, as there, no
 * policy guard: the token stands in for one, and is checked before any read.
 *
 * One switch per organizer, on `organizers.organizer_emails_opted_out_at`, for
 * every one of those emails, about any signup in any workspace.
 */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { organizers } from '@/db/schema/organizers';
import { recordActivity } from '@/lib/activity';
import { serviceError, type ServiceError } from '@/lib/errors';
import { err, ok, type Result } from '@/lib/result';
import { editTokenFor, hashToken, verifyHash } from '@/lib/token';

const OPTOUT_SCOPE = 'organizer-email-optout';

export function organizerEmailOptOutTokenFor(organizerId: string): string {
  return editTokenFor(organizerId, OPTOUT_SCOPE);
}

export interface OrganizerEmailOptOutTarget {
  organizerId: string;
  email: string;
  /**
   * The language stored on the account, or null when it has none: read it
   * with `localeOfOrganizer` from `@/i18n/locale` for the language the page
   * is in, as the email was.
   */
  locale: string | null;
  optedOut: boolean;
}

async function loadVerified(
  db: Db,
  organizerId: string,
  token: string,
): Promise<Result<OrganizerEmailOptOutTarget, ServiceError>> {
  // Constant-time, and before any read, so a wrong token costs no lookup and
  // says nothing about whether the organizer exists. (The route has charged a
  // rate limit before calling in, which is one write.)
  if (!verifyHash(token, hashToken(organizerEmailOptOutTokenFor(organizerId)))) {
    return err(serviceError('forbidden', 'that unsubscribe link is not valid'));
  }
  const [row] = await db
    .select({
      id: organizers.id,
      email: organizers.email,
      locale: organizers.locale,
      optedOutAt: organizers.organizerEmailsOptedOutAt,
    })
    .from(organizers)
    .where(eq(organizers.id, organizerId))
    .limit(1);
  if (!row) return err(serviceError('not_found', 'that account could not be found'));
  return ok({
    organizerId: row.id,
    email: row.email,
    locale: row.locale,
    optedOut: row.optedOutAt !== null,
  });
}

/** Reads the target of an unsubscribe link, for the confirm page. */
export async function previewOrganizerEmailOptOut(
  db: Db,
  organizerId: string,
  token: string,
): Promise<Result<OrganizerEmailOptOutTarget, ServiceError>> {
  return loadVerified(db, organizerId, token);
}

/**
 * Sets the switch and logs it, or does nothing when it is already that way.
 * The state check is in the UPDATE's own predicate, as in `reminder-optout.ts`,
 * so a double submit, or a provider's one-click racing the person's click,
 * writes one activity row, not two.
 */
async function setOptOut(
  db: Db,
  target: OrganizerEmailOptOutTarget,
  optedOut: boolean,
): Promise<Result<OrganizerEmailOptOutTarget, ServiceError>> {
  await db.transaction(async (tx) => {
    const changed = await tx
      .update(organizers)
      .set({ organizerEmailsOptedOutAt: optedOut ? new Date() : null })
      .where(
        and(
          eq(organizers.id, target.organizerId),
          optedOut
            ? isNull(organizers.organizerEmailsOptedOutAt)
            : isNotNull(organizers.organizerEmailsOptedOutAt),
        ),
      )
      .returning({ id: organizers.id });
    if (changed.length === 0) return;

    // No signup and no workspace: the switch is the organizer's own and spans
    // every workspace they belong to.
    await recordActivity(tx, {
      actor: { actorId: target.organizerId, actorType: 'organizer' },
      eventType: optedOut ? 'organizer_email.opted_out' : 'organizer_email.opted_in',
      payload: {},
    });
  });
  return ok({ ...target, optedOut });
}

/** Turns these emails off. Idempotent: a second opt-out is a no-op success. */
export async function optOutOfOrganizerEmails(
  db: Db,
  organizerId: string,
  token: string,
): Promise<Result<OrganizerEmailOptOutTarget, ServiceError>> {
  const found = await loadVerified(db, organizerId, token);
  if (!found.ok) return found;
  return setOptOut(db, found.value, true);
}

/**
 * Turns it back on, from the confirm page, so a mistaken click isn't
 * permanent: there is no setting for it anywhere else.
 */
export async function optInToOrganizerEmails(
  db: Db,
  organizerId: string,
  token: string,
): Promise<Result<OrganizerEmailOptOutTarget, ServiceError>> {
  const found = await loadVerified(db, organizerId, token);
  if (!found.ok) return found;
  return setOptOut(db, found.value, false);
}

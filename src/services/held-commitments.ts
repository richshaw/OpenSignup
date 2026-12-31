import { and, eq } from 'drizzle-orm';
import type { Queryable } from '@/db/client';
import { commitments } from '@/db/schema/commitments';
import { recordActivity } from '@/lib/activity';
import { serviceError, type ServiceError } from '@/lib/errors';
import { err, ok, type Result } from '@/lib/result';
import { cancelIfActive } from './commitments';
import { inWorkspace, lockCommitment, lockLiveCommitment } from './locks';

/**
 * How a held sign-up ends. A sign-up is held when a site's own rule answered
 * `hold` (`src/site/new-sign-up.ts`): its commitment is `tentative`, so its
 * spots are taken, but it isn't final and nobody has been emailed about it.
 * OpenSignup never ends a hold by itself, so a site that holds sign-ups calls
 * one of these for each, from its own server code: a job, or a route that
 * hears back from another service.
 *
 * No permission check, unlike every other service that writes: these act for
 * the site, not for a person, so there is no actor to judge. The caller has
 * decided that the sign-up may end this way before it calls. Never call one
 * with an id straight from a request, and nothing in OpenSignup itself (a
 * route, a server action, an MCP tool) calls either.
 *
 * Both take a database handle or an open transaction, so a site's own rows
 * can be written in the same transaction as the end of the hold. Both lock
 * the commitment's row and nothing else, so of two that run at once, one ends
 * the hold and the other says how it ended. They need no slot lock:
 * confirming doesn't change how many spots are taken, and releasing only
 * gives them back. In a transaction of the site's own, take no signup or slot
 * lock after calling one (src/services/locks.ts).
 */
export interface HoldEnded {
  /** True when the hold had already ended this way, so nothing was written. */
  repeated: boolean;
}

/**
 * Makes a held sign-up final. Neither capacity nor whether the signup has
 * closed since is checked: its spots have been counted as taken all along. A
 * cancelled sign-up (by the person, an organizer or a release) is a `conflict`
 * with its `details.status`, and one whose signup was deleted is not found.
 *
 * Sends no email. When it answers `ok`, and once its transaction is over, call
 * `notifyCommitmentCreated` (src/email/notify.ts) with the commitment's id and
 * `editTokenFor(commitmentId)` for OpenSignup's own confirmation, or send one
 * of the site's own. Reminders and time-changed emails follow by themselves,
 * but one confirmed less than `REMINDER_CUTOFF_HOURS` before its slot gets no
 * reminder (src/lib/reminder-eligibility.ts), and neither does one whose
 * signup is archived, so its confirmation promises none.
 */
export async function confirmHeldCommitment(
  db: Queryable,
  commitmentId: string,
): Promise<Result<HoldEnded, ServiceError>> {
  return endHold(db, commitmentId, 'confirmed');
}

/**
 * Lets a held sign-up go: it becomes cancelled and its spots open again. A
 * confirmed sign-up is never released, and is a `conflict` with its
 * `details.status`. One whose signup was deleted is still released, so a site
 * clearing its holds isn't stopped by it. Sends no email.
 */
export async function releaseHeldCommitment(
  db: Queryable,
  commitmentId: string,
): Promise<Result<HoldEnded, ServiceError>> {
  return endHold(db, commitmentId, 'cancelled');
}

async function endHold(
  db: Queryable,
  commitmentId: string,
  end: 'confirmed' | 'cancelled',
): Promise<Result<HoldEnded, ServiceError>> {
  return db.transaction(async (tx) => {
    // Which workspace to scope to. Read by id alone, as `removeCommitment`
    // reads its commitment; it never changes.
    const [found] = await tx
      .select({ workspaceId: commitments.workspaceId })
      .from(commitments)
      .where(eq(commitments.id, commitmentId))
      .limit(1);
    // Undefined too when the slot was deleted while this waited, taking the
    // commitment with it. A confirm also needs the signup still live; a
    // release doesn't, so one whose signup was deleted is still released.
    const locked =
      found &&
      (end === 'confirmed'
        ? (await lockLiveCommitment(tx, commitmentId, found.workspaceId))?.commitment
        : await lockCommitment(tx, commitmentId, found.workspaceId));
    if (!locked) return err(serviceError('not_found', 'commitment not found'));

    if (locked.status === end) return ok({ repeated: true });
    if (locked.status !== 'tentative') {
      return err(
        serviceError('conflict', `commitment is ${locked.status}, not held`, {
          details: { status: locked.status },
        }),
      );
    }

    if (end === 'cancelled') {
      // The row is locked and tentative, so still active: this always matches.
      await cancelIfActive(tx, commitmentId, locked.workspaceId);
    } else {
      await tx
        .update(commitments)
        .set({ status: 'confirmed', updatedAt: new Date() })
        .where(
          and(
            eq(commitments.id, commitmentId),
            inWorkspace(commitments.workspaceId, locked.workspaceId),
          ),
        );
    }
    await recordActivity(tx, {
      signupId: locked.signupId,
      workspaceId: locked.workspaceId,
      actor: { actorId: null, actorType: 'system' },
      eventType: end === 'confirmed' ? 'commitment.confirmed' : 'commitment.released',
      payload: { commitmentId, participantId: locked.participantId, slotId: locked.slotId },
    });
    return ok({ repeated: false });
  });
}

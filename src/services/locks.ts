import { and, asc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db, Queryable, Tx } from '@/db/client';
import type { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import type { participants } from '@/db/schema/participants';
import { signups, type Signup as SignupRow } from '@/db/schema/signups';
import type { slotFields } from '@/db/schema/slot-fields';
import { slots } from '@/db/schema/slots';
import { serviceError, type ServiceError } from '@/lib/errors';
import { requireWorkspaceAccess, requireWorkspaceWrite, type Actor } from '@/lib/policy';
import { err, ok, type Result } from '@/lib/result';
import type { SignupStatus } from '@/schemas/signups';

/**
 * `workspace_id = ?`, where null matches only rows with no workspace, such as
 * page-view activity rows. It never widens a query, and the policy guards
 * refuse a null workspace outright, so it grants nothing either.
 */
export function inWorkspace(
  column:
    | typeof signups.workspaceId
    | typeof slots.workspaceId
    | typeof slotFields.workspaceId
    | typeof participants.workspaceId
    | typeof commitments.workspaceId
    | typeof activity.workspaceId,
  workspaceId: string | null,
) {
  return workspaceId === null ? isNull(column) : eq(column, workspaceId);
}

/**
 * One signup that has not been deleted (undefined when there is no such
 * signup, or it is soft-deleted), read without a lock. A deleted signup is
 * gone: reading it is not found, and so is writing to it, whether an
 * organizer's change, someone signing up, or a participant's edit or cancel.
 * The services load a signup by id through this, or through
 * `lockSignupForWrite` below, which applies the same rule, rather than each
 * checking `deleted_at` by hand: that is how the fields route, the slot and
 * field writes and signing up all came to miss it. Code that reaches a signup
 * another way, by slug or through a join, checks `deleted_at` itself: the
 * public page (`getSignupRowBySlug`), a participant's own commitment
 * (`getOwnCommitment`), the reminder jobs, the confirmation email and the
 * opt-out page. Two reads use a deleted row on purpose: `deleteSignup`, which
 * is idempotent, and the slug check in `pickAvailableSlug`, since the unique
 * index on slug covers deleted rows too.
 *
 * Unscoped by workspace, unlike the locks: callers use it to find which
 * workspace to judge the actor against, and pass the policy guard next.
 */
export async function readLiveSignup(db: Queryable, signupId: string) {
  const [row] = await db
    .select()
    .from(signups)
    .where(and(eq(signups.id, signupId), isNull(signups.deletedAt)))
    .limit(1);
  return row;
}

/**
 * One signup, once the actor is known to be allowed to see it. For services
 * that need only read access: listing its slots, its fields or its activity,
 * the CSV of its responses, and noting that its link was copied or shared. A
 * deleted signup is not found, as it is in the organizer's list and on the
 * public page, so the details people gave when they signed up can't be read
 * out of a signup that is gone.
 */
export async function getSignupRowForOrganizer(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  const row = await readLiveSignup(db, signupId);
  if (!row) return err(serviceError('not_found', 'signup not found'));
  requireWorkspaceAccess(actor, row.workspaceId);
  return ok(row);
}

/**
 * Runs `work` as a write to one signup, opened the way every such write
 * opens: find the live signup (not found when there is none, or it is
 * deleted), then `withLockedSignup` below. `work` gets the transaction and the
 * row as read under the lock, so a write cannot forget the check after the
 * lock, which is the one that kept going missing.
 */
export async function withSignupWriteLock<T>(
  db: Db,
  actor: Actor,
  signupId: string,
  work: (tx: Tx, signup: SignupRow) => Promise<Result<T, ServiceError>>,
): Promise<Result<T, ServiceError>> {
  const found = await readLiveSignup(db, signupId);
  if (!found) return err(serviceError('not_found', 'signup not found'));
  return withLockedSignup(db, actor, { signupId, workspaceId: found.workspaceId }, work);
}

/**
 * The second half of `withSignupWriteLock`, for a write that starts from a
 * slot or field id and so already knows the signup and its workspace from
 * that row: judge the actor against the workspace, start a transaction, lock
 * the signup row (`lockSignupForWrite`) and read it under the lock, which is
 * not found when there is no such signup, it is deleted, or a delete
 * committed while this waited. A write that reads its own row before the lock
 * (the slot or field) reads it again in `work`, since it can have changed or
 * gone while this waited.
 *
 * `target.checkFirst` runs after the guard and before the transaction, for
 * input checks that need the row read before the lock: after the guard, so an
 * actor with no access is told `forbidden` rather than learning anything from
 * an `invalid_input`, and before the transaction, so a bad request never
 * waits for the lock. An error it returns is the result.
 */
export async function withLockedSignup<T>(
  db: Db,
  actor: Actor,
  target: {
    signupId: string;
    workspaceId: string | null;
    checkFirst?: () => ServiceError | null;
  },
  work: (tx: Tx, signup: SignupRow) => Promise<Result<T, ServiceError>>,
): Promise<Result<T, ServiceError>> {
  requireWorkspaceWrite(actor, target.workspaceId);
  const refused = target.checkFirst?.();
  if (refused) return err(refused);

  return db.transaction(async (tx) => {
    const locked = await lockSignupForWrite(tx, target.signupId, target.workspaceId);
    if (!locked) return err(serviceError('not_found', 'signup not found'));
    return work(tx, locked);
  });
}

/**
 * Locks the signup row until the transaction ends and returns it, read under
 * the lock (undefined when there is no such signup, or it is soft-deleted,
 * including by a delete that committed while this waited: Postgres checks the
 * row again once the delete's lock is released). Every service that
 * rewrites a signup's settings or status, changes its fields, or adds, edits
 * or reorders its slots takes this first, so they run one at a time per signup.
 * A publish then locks the signup's slots too (`lockSlotsForSignup`), so it
 * counts them after any `deleteSlot` already holding one has finished.
 *
 * `for no key update`, not `for update`: someone signing up (`commitToSlot`)
 * holds their slot row and then inserts a commitment whose signup_id foreign
 * key key-shares this row. `for update` blocks that key-share while the holder
 * waits for the slot, and Postgres fails one of the two (40P01). None of the
 * callers changes the signup's key, so the weaker lock is enough: it still
 * conflicts with itself and lets the key-share through.
 *
 * `deleteSignup` takes it, and the slots' locks after it, only on a site with
 * a say in what happens to sign-ups (`src/site/sign-up-changes.ts`), so nobody
 * signs up between the site's answer and the delete.
 *
 * Lock order: signup row first, then slot rows (`lockSlotsForSignup` and
 * `lockSlot` below). A single-slot edit (`updateSlot`) takes this lock before
 * its slot, so it validates, and works out slot_at, from the fields and the
 * anchor as they stand. The services that hold one slot row without it
 * (`commitToSlot`, a participant's quantity change in
 * `updateOwnCommitment`, and `deleteSlot`) never take it afterwards.
 * Commitment rows (`lockCommitment` below) come after the slot's (see
 * `updateOwnCommitment`); a service that locks only a commitment
 * (`cancelOwnCommitment`, `removeCommitment`, `confirmHeldCommitment`,
 * `releaseHeldCommitment`) takes neither lock after it.
 * A participant row, locked when the signup limits one person's spots, comes
 * last of all: slot then participant when signing up; slot, commitment,
 * participant when raising a quantity; old commitment, new slot, participant
 * when moving (`commitParticipantToSlot` in src/services/commitments.ts).
 *
 * `tx` is a transaction, not `Queryable`: on the pool handle the lock would be
 * gone as soon as the select's own autocommit ended. `workspaceId` is the one
 * the caller passed to `requireWorkspaceWrite`, so the row is scoped to the
 * workspace the actor was cleared for, like every other tenant-table query.
 */
export async function lockSignupForWrite(tx: Tx, signupId: string, workspaceId: string | null) {
  const [row] = await tx
    .select()
    .from(signups)
    .where(
      and(
        eq(signups.id, signupId),
        inWorkspace(signups.workspaceId, workspaceId),
        isNull(signups.deletedAt),
      ),
    )
    .for('no key update')
    .limit(1);
  return row;
}

/**
 * Some of one organizer's signups, for a change made to all of them at once:
 * the live ones (a deleted one is gone, as above) that `organizerId` made,
 * with status `status`, in `workspaceIds`. For `open`, that's the status every
 * screen shows (`shownSignupStatus` in src/lib/signup-closing.ts): a signup
 * whose `closes_at` has passed still stores `open` but shows as closed, so it
 * isn't one. Another member's signups in a shared workspace aren't among them.
 * The caller passes only workspaces it has judged the actor against
 * (`requireWorkspaceWrite` for a write), so every row is scoped to a workspace
 * the actor was cleared for, like every other tenant-table query.
 */
interface OrganizersSignups {
  organizerId: string;
  workspaceIds: readonly string[];
  status: SignupStatus;
}

function organizersSignupsWhere({ organizerId, workspaceIds, status }: OrganizersSignups) {
  return and(
    eq(signups.organizerId, organizerId),
    inArray(signups.workspaceId, [...workspaceIds]),
    eq(signups.status, status),
    status === 'open' ? or(isNull(signups.closesAt), gte(signups.closesAt, sql`now()`)) : undefined,
    isNull(signups.deletedAt),
  );
}

const organizersSignupColumns = {
  id: signups.id,
  workspaceId: signups.workspaceId,
  settings: signups.settings,
};

/** `OrganizersSignups`, read without a lock, in id order. */
export async function readOrganizersSignups(db: Queryable, which: OrganizersSignups) {
  return db
    .select(organizersSignupColumns)
    .from(signups)
    .where(organizersSignupsWhere(which))
    .orderBy(asc(signups.id));
}

/**
 * `OrganizersSignups`, each row locked as `lockSignupForWrite` locks one, and
 * read under the lock: a signup deleted, moved off `status`, or (for `open`)
 * past its closing time while this waited is left out, since Postgres checks
 * a waiting row against the whole condition again once it's free. In id order, so two of these for the same
 * organizer lock in the same order and can't deadlock; a single-signup write
 * locks one signup row and then only slots, which this takes none of.
 */
export async function lockOrganizersSignupsForWrite(tx: Tx, which: OrganizersSignups) {
  return tx
    .select(organizersSignupColumns)
    .from(signups)
    .where(organizersSignupsWhere(which))
    .orderBy(asc(signups.id))
    .for('no key update');
}

/**
 * The order a signup's slots are shown in, everywhere: the organizer view, the
 * public page and the MCP tools. `lockSlotsForSignup` locks in this order too,
 * so an insert before a given slot finds the same neighbours people see.
 */
export const SLOT_DISPLAY_ORDER = [asc(slots.sortOrder), asc(slots.slotAt), asc(slots.createdAt)];

/**
 * A signup's slots in the order they are shown, with every row locked until
 * the transaction ends. Take the signup row lock first (`lockSignupForWrite`):
 * `commitToSlot` and `deleteSlot` hold one slot row and then key-share the
 * signup, so signup before slots is the only order that cannot deadlock with
 * them. A single-slot change in flight finishes first, and the rows come back
 * as it left them. `tx` has to be a transaction, and `workspaceId` scopes the
 * rows, both as above.
 */
export async function lockSlotsForSignup(tx: Tx, signupId: string, workspaceId: string | null) {
  return tx
    .select()
    .from(slots)
    .where(and(eq(slots.signupId, signupId), inWorkspace(slots.workspaceId, workspaceId)))
    .orderBy(...SLOT_DISPLAY_ORDER)
    .for('update');
}

/**
 * One slot row, locked until the transaction ends and read under the lock
 * (undefined when there is no such slot, or it was deleted while this waited).
 * The row `commitToSlot` locks, so counting its commitments after this sees
 * every sign-up that got in first and none can start until the transaction
 * ends. A caller that takes the signup lock takes it first, as above. `tx` and
 * `workspaceId` as above.
 */
export async function lockSlot(tx: Tx, slotId: string, workspaceId: string | null) {
  const [row] = await tx
    .select()
    .from(slots)
    .where(and(eq(slots.id, slotId), inWorkspace(slots.workspaceId, workspaceId)))
    .for('update')
    .limit(1);
  return row;
}

/**
 * One commitment row, locked until the transaction ends and read under the
 * lock (undefined when there is no such commitment, or its slot was deleted
 * while this waited, taking it along). Last in the lock order: a caller that
 * also holds the commitment's slot (`lockSlot`) takes the slot first, and none
 * takes a signup or slot lock after this. `tx` and `workspaceId` as above.
 */
export async function lockCommitment(tx: Tx, commitmentId: string, workspaceId: string | null) {
  const [row] = await tx
    .select()
    .from(commitments)
    .where(and(eq(commitments.id, commitmentId), inWorkspace(commitments.workspaceId, workspaceId)))
    .for('update')
    .limit(1);
  return row;
}

/**
 * `lockCommitment`, then the commitment's signup read under that lock
 * (`readLiveSignup`): undefined when either is gone. A signup deleted while
 * this waited for the lock reads as the commitment not found, so a write that
 * starts from a commitment checks this after the lock and before anything is
 * written. Two statements, the lock then the read.
 */
export async function lockLiveCommitment(tx: Tx, commitmentId: string, workspaceId: string | null) {
  const commitment = await lockCommitment(tx, commitmentId, workspaceId);
  const signup = commitment && (await readLiveSignup(tx, commitment.signupId));
  return signup && { commitment, signup };
}

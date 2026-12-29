import { and, asc, eq, gte, inArray, isNull, ne, notExists, or, sql, type SQL } from 'drizzle-orm';
import type { Db, Queryable, Tx } from '@/db/client';
import { activity } from '@/db/schema/activity';
import {
  commitments,
  type Commitment as CommitmentRow,
  type CommitmentStatus,
} from '@/db/schema/commitments';
import {
  participantEmailColumns,
  participantEmailKey,
  participants,
} from '@/db/schema/participants';
import { signups, type Signup } from '@/db/schema/signups';
import { slots, type Slot } from '@/db/schema/slots';
import type { CatalogLocale } from '@/i18n/config';
import { activityActor, recordActivity } from '@/lib/activity';
import { commitmentName } from '@/lib/commitment-name';
import { serviceError, ServiceException, type ServiceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import { log } from '@/lib/log';
import { summarizeSlotValues } from '@/lib/slot-summary';
import { spotsLeft } from '@/lib/spot-counts';
import { lockoutCutoff, signupShutReason, slotInLockout } from '@/lib/signup-closing';
import { storedSignupLocale } from '@/lib/signup-locale-setting';
import { parseInputSafe } from '@/lib/parse';
import { requireOrganizer, requireWorkspaceWrite, type Actor } from '@/lib/policy';
import { toPublicCommitment, type PublicCommitment } from '@/lib/public-commitment';
import { err, ok, type Result } from '@/lib/result';
import { editTokenFor, hashToken, idempotencyKeyHash, verifyHash } from '@/lib/token';
import {
  type CommitmentCreateInput,
  type CommitmentUpdateInput,
  COMMITMENT_INPUT_REASONS,
  CommitmentCreateInputSchema,
  CommitmentUpdateInputSchema,
} from '@/schemas/commitments';
import { requiresEmail, spotsPerParticipantLimit } from '@/schemas/signups';
import { anotherSignUp } from '@/site/another-sign-up';
import { newSignUp } from '@/site/new-sign-up';
import { withChangeRule } from './change-rule';
import { inWorkspace, lockCommitment, lockSlot, readLiveSignup } from './locks';
import { siteRefusalError, type NewSignUp, type SignUpChange } from './site-rules';
import { listFieldsForSignup } from './slot-fields';

/** A commitment with who made it. `participantEmail` is null when they gave none. */
export type OwnCommitment = PublicCommitment & {
  participantName: string;
  participantEmail: string | null;
};

/**
 * A commitment the participant can still act on. `cancelled` and `no_show`
 * are terminal end states that no participant action reopens. The
 * participant's own cancel or move writes `cancelled`, and so does an
 * organizer removing them (`removeCommitment`); nothing writes `no_show` yet.
 * The edit page says a `cancelled` one was cancelled, moved or removed, and
 * gives `no_show` its not-found page.
 */
export const ACTIVE_COMMITMENT_STATUSES: readonly CommitmentStatus[] = [
  'confirmed',
  'tentative',
  'waitlist',
];
export const isActiveCommitment = inArray(commitments.status, [...ACTIVE_COMMITMENT_STATUSES]);

/**
 * An active commitment that is also final: every active status but
 * `tentative`, which a site's rule holds until the site confirms or releases
 * it. The Responses tab's badge (`countFinalCommitmentsForSignup`) and the
 * summary line under it (`summarizeResponses`) both count these, so the two
 * numbers on one screen agree.
 */
export const FINAL_COMMITMENT_STATUSES: readonly CommitmentStatus[] =
  ACTIVE_COMMITMENT_STATUSES.filter((status) => status !== 'tentative');

/**
 * A commitment whose places count against its slot's capacity: confirmed or
 * tentative (held by a site's rule until the site confirms or releases it,
 * src/services/held-commitments.ts). A waitlisted one is still active (above)
 * but holds no place, and a cancelled one holds nothing. Every capacity check,
 * and every count of places taken that a page shows, goes by this.
 */
export const PLACE_HOLDING_STATUSES: readonly CommitmentStatus[] = ['confirmed', 'tentative'];
const holdsPlace = inArray(commitments.status, [...PLACE_HOLDING_STATUSES]);

/**
 * The sum of `quantity` over the commitments that hold a place (`holdsPlace`)
 * and match `scope`, leaving out `exceptCommitmentId` when given. The one query
 * behind `placesTaken` (a slot) and `spotsHeldBy` (a person on a signup).
 */
async function sumHeldQuantity(
  q: Queryable,
  scope: SQL[],
  exceptCommitmentId: string | undefined,
): Promise<number> {
  const [row] = await q
    .select({ sum: sql<number>`coalesce(sum(${commitments.quantity}), 0)::int` })
    .from(commitments)
    .where(
      and(
        ...scope,
        ...(exceptCommitmentId === undefined ? [] : [ne(commitments.id, exceptCommitmentId)]),
        holdsPlace,
      ),
    );
  return row?.sum ?? 0;
}

/**
 * How many places a slot has taken (the sum of `quantity` over commitments
 * that hold one), leaving out `exceptCommitmentId` when given: an edit checks
 * a new quantity against everyone else's. Guard-free: the caller has checked
 * the slot, and a capacity check holds the slot row lock (`lockSlot`) so the
 * count cannot go up before it writes.
 */
export async function placesTaken(
  q: Queryable,
  slotId: string,
  exceptCommitmentId?: string,
): Promise<number> {
  return sumHeldQuantity(q, [eq(commitments.slotId, slotId)], exceptCommitmentId);
}

/**
 * The `conflict` for an edit or cancel of a commitment that is no longer
 * active. `details.status` is its status now, so a caller can tell a
 * cancelled sign-up from another end state without reading the message.
 */
function notActive(status: CommitmentRow['status']): ServiceError {
  return serviceError('conflict', 'commitment is not active', { details: { status } });
}

/**
 * The `conflict` for a change nobody can make to a sign-up while it is held
 * (`details.reason` `held`): a new quantity, or a move to another slot. The
 * site is deciding about the spots asked for, on that slot.
 */
function onlyHeld(refused: string): ServiceError {
  return serviceError('conflict', `this sign-up is only held, so ${refused}`, {
    details: { reason: 'held' },
    suggestion: 'wait until it is confirmed, or cancel it',
  });
}

type SlotAlternative = { id: string; ref: string; slotAt: string | null };

/**
 * The `capacity_full` refusal for asking `requested` places when `remaining`
 * are left. Signing up and raising a quantity share the over-limit wording;
 * the none-left wording differs on purpose (signing up can offer other slots,
 * changing a quantity can't), so each caller passes its own. `alternatives`
 * goes last in `details`, and only when given, so every response stays
 * byte-identical to what both callers built by hand.
 */
function capacityFull(
  remaining: number,
  requested: number,
  capacity: number,
  whenNone: { message: string; suggestion: string },
  alternatives?: SlotAlternative[],
): ServiceError {
  return serviceError(
    'capacity_full',
    remaining === 0 ? whenNone.message : `only ${remaining} left — you asked for ${requested}`,
    {
      details: {
        remaining,
        requested,
        capacity,
        ...(alternatives !== undefined ? { alternatives } : {}),
      },
      suggestion:
        remaining === 0 ? whenNone.suggestion : `lower the quantity to ${remaining} or fewer`,
    },
  );
}

/**
 * How many spots a participant holds on a signup: the sum of `quantity` over
 * their sign-ups there that hold a place, leaving out `exceptCommitmentId`
 * when given, as `placesTaken` does for a slot. A cancelled, moved or removed
 * sign-up holds none. Guard-free: the caller holds the participant's row lock
 * (`lockParticipant`), so the count cannot go up before it writes.
 */
async function spotsHeldBy(
  q: Queryable,
  participantId: string,
  signupId: string,
  exceptCommitmentId?: string,
): Promise<number> {
  return sumHeldQuantity(
    q,
    [eq(commitments.participantId, participantId), eq(commitments.signupId, signupId)],
    exceptCommitmentId,
  );
}

/**
 * One participant row, locked until the transaction ends (undefined when there
 * is none), so two sign-ups by one person on different slots, each holding only
 * its own slot's lock, count that person's spots one at a time. Last in the
 * lock order (src/services/locks.ts). `for no key update`, as
 * `lockSignupForWrite` explains: a commitment insert key-shares this row.
 */
async function lockParticipant(q: Queryable, participantId: string, signupId: string) {
  const [row] = await q
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.signupId, signupId)))
    .for('no key update')
    .limit(1);
  return row;
}

/**
 * The `conflict` for taking a person past their signup's
 * `maxSpotsPerParticipant` (`details.reason` `spots_per_participant`).
 * `remaining` is what they could have: more spots when signing up or moving,
 * and the most this sign-up may hold when raising its quantity.
 */
function overSpotLimit(limit: number, remaining: number): ServiceError {
  return serviceError(
    'conflict',
    `one person can take up to ${limit} ${limit === 1 ? 'spot' : 'spots'} on this signup`,
    {
      details: { reason: 'spots_per_participant', limit, remaining },
      suggestion:
        remaining === 0
          ? 'cancel or lower one of your other sign-ups first'
          : `lower the quantity to ${remaining} or fewer`,
    },
  );
}

// Telemetry write inside an outer tx where a raw INSERT would otherwise abort
// the surrounding transaction on failure. Uses a SAVEPOINT (Drizzle's nested
// `tx.transaction`) so a failed activity insert rolls back only the savepoint,
// leaving the outer tx free to return its intended ServiceError. Given a `Db`
// instead, after a transaction rolled back, it writes in a transaction of its
// own. Errors are logged and swallowed — telemetry must never turn a
// `closed`/`capacity_full` rejection into a 500.
async function safeRecordAttemptFailed(
  tx: Queryable,
  args: {
    signupId: string | null;
    workspaceId: string | null;
    actorId: string | null;
    actorType: 'system' | 'participant';
    payload: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await tx.transaction(async (sp) => {
      await recordActivity(sp, {
        signupId: args.signupId,
        workspaceId: args.workspaceId,
        actor: { actorId: args.actorId, actorType: args.actorType },
        eventType: 'commitment.attempt_failed',
        payload: args.payload,
      });
    });
  } catch (err) {
    log.warn({ err, payload: args.payload }, 'recordActivity attempt_failed failed');
  }
}

/**
 * Why a slot takes no more places, or null while it still does. The rules, in
 * the order signing up has always checked them: the slot is closed; the
 * signup's status is anything but `open` (a draft, closed or archived signup);
 * its `closesAt` has passed; or the slot starts within the signup's
 * `lockoutHoursBeforeSlot`. The two signup rules are `signupShutReason` and the
 * lockout is `slotInLockout`, which the public page reads too. Taking a place
 * (`commitParticipantToSlot`, for someone signing up and for a move to another
 * slot), raising a quantity
 * (`updateOwnCommitment`) and the edit page's limit (`editLimitsForCommitment`)
 * all ask this, so a place refused one way cannot be had another; so does the
 * edit page of a cancelled sign-up (`cancelledCommitmentState`), before it
 * suggests signing up again. `reason`
 * and `detail` are for the attempt_failed row.
 */
function whyNotTakingPlaces(
  signup: Pick<Signup, 'status' | 'closesAt' | 'settings'>,
  slot: Pick<Slot, 'status' | 'slotAt'>,
): { reason: 'closed' | 'over_window'; detail: string; error: ServiceError } | null {
  if (slot.status !== 'open') {
    return {
      reason: 'closed',
      detail: 'slot_closed',
      error: serviceError('closed', 'that slot is closed'),
    };
  }
  const signupShut = signupShutReason(signup);
  if (signupShut === 'status') {
    return {
      reason: 'closed',
      detail: `signup_${signup.status}`,
      error: serviceError('closed', 'signup is not accepting commitments', {
        field: 'status',
        received: signup.status,
        expected: 'open',
      }),
    };
  }
  if (signupShut === 'closes_at') {
    return {
      reason: 'over_window',
      detail: 'closes_at_elapsed',
      error: serviceError('closed', 'signup has closed'),
    };
  }
  if (slotInLockout(signup.settings, slot.slotAt)) {
    return {
      reason: 'over_window',
      detail: 'slot_lockout',
      error: serviceError('closed', 'too close to the slot time to sign up'),
    };
  }
  return null;
}

/**
 * What the site's rule for new sign-ups (`src/site/new-sign-up.ts`) says:
 * whether the sign-up it lets through starts `held`, or its refusal. A site
 * with no rule lets every one through as final, and sends no statement here.
 *
 * A move that would start held is refused (`details.reason` `would_be_held`):
 * it gives up the old spot at once, and the new one might never become final.
 */
async function askSiteRule(
  tx: Queryable,
  signUp: NewSignUp,
): Promise<Result<{ held: boolean }, ServiceError>> {
  if (newSignUp === null) return ok({ held: false });
  const answer = await newSignUp(tx, signUp);
  if (answer.kind === 'refuse') return err(siteRefusalError(answer));
  const held = answer.kind === 'hold';
  if (held && signUp.from !== null) {
    return err(
      serviceError('conflict', 'a sign-up on that slot would only be held, so nothing was moved', {
        details: { reason: 'would_be_held' },
        suggestion: 'sign up for that slot on its own, then cancel this sign-up',
      }),
    );
  }
  return ok({ held });
}

export interface CommitResult {
  commitment: PublicCommitment;
  editToken: string;
  signupSlug: string;
  /** The slot's instant, read under its lock, so the route can keep the
   *  returning-participant cookie until after it without another query. */
  slotAt: Date | null;
  /**
   * True when this was a sign-up sent again with the same idempotency key, so
   * `commitment` is the one the first made and nothing was written. Its
   * confirmation email, if it has one, went after the first.
   */
  repeated: boolean;
  /**
   * True when the site's rule holds this sign-up: `commitment` is `tentative`,
   * its spots are taken, and it isn't final until the site confirms it
   * (src/services/held-commitments.ts). For one sent again, whether it is
   * still held now.
   */
  held: boolean;
}

export async function commitToSlot(
  db: Queryable,
  slotId: string,
  rawInput: unknown,
): Promise<Result<CommitResult, ServiceError>> {
  const input = parseInputSafe(CommitmentCreateInputSchema, rawInput, COMMITMENT_INPUT_REASONS);
  if (!input.ok) return input;
  const { email, idempotencyKey, ...data } = input.value;
  // The key together with the request as parsed, so it finds an earlier
  // sign-up only when sent again with the same details.
  const keyHash =
    idempotencyKey === undefined
      ? undefined
      : idempotencyKeyHash(idempotencyKey, { ...data, email: email ?? null });
  return commitParticipantToSlot(
    db,
    slotId,
    { email: email ?? null },
    { ...data, idempotencyKeyHash: keyHash },
  );
}

/**
 * Takes a place on the slot. Someone signing up (`commitToSlot`) is found or
 * added by `email`, and their participant takes the `name` they typed, as does
 * the commitment, which keeps it when a later sign-up with the same email
 * brings another (one email can sign up several people). One who
 * gave no email (`email: null`), which only a signup with `requireEmail` off
 * accepts, is always added. Someone moving from another slot
 * (`updateOwnCommitment`) passes their `participantId`, so the move keeps the
 * participant it had and never depends on the email or on `requireEmail`;
 * their name changes only when the move sends one, and the new commitment
 * otherwise keeps the old one's (`keptName`). Every other check is the
 * same for both.
 *
 * A sign-up sent with an `idempotencyKey` and details that an earlier one on
 * this slot was sent with (`idempotencyKeyHash`) gets that earlier commitment
 * back, while it is still active, and nothing is written. That is a retry whose first try got through but
 * whose response never arrived, such as a phone losing its connection. With
 * an email the participant would be found again and refused as a duplicate,
 * which loses their link; without one they would get a second place.
 *
 * When the signup limits the spots one person may hold
 * (`spotsPerParticipantLimit`), the participant's row is locked as it is
 * found, after the slot's, and their spots are counted after the capacity
 * check, so two sign-ups by one person on different slots are checked one at a
 * time. A move's old sign-up is already cancelled, so it doesn't count.
 *
 * Nothing is written for a sign-up that is refused: the participant is found
 * by reading, and renamed or added only once every check has passed, just
 * before the commitment goes in. A new participant is inserted with `on
 * conflict do nothing`: when another sign-up by the same new email, on
 * another slot, made the row meanwhile, it is found and checked as an existing
 * one. A refusal as closed, full or over the limit writes an attempt_failed
 * row, by no one in particular, in a savepoint. A move passes
 * `move.onRefused` instead, and gets the row's payload to write itself,
 * because a refused move throws and rolls back the savepoint with everything
 * else.
 *
 * Someone who already has a sign-up on the slot is refused, unless they ask
 * for `another` and the site's rule for that (`src/site/another-sign-up.ts`)
 * says yes. Then every check below still applies, counting both. A move never
 * asks for another.
 *
 * Once every check of ours has passed, the site's own rule is asked
 * (`src/site/new-sign-up.ts`), before anything is written; a move tells it
 * the commitment it moves (`from`). It is asked again, as our own limit is
 * checked again, when a new participant turns out to have a row by then. A
 * retry found by its idempotency key isn't asked about, since that sign-up is
 * already made. Its refusal is a `conflict` with the site's `details.reason`,
 * recorded as ours are. When it holds the sign-up instead, the commitment goes
 * in as `tentative`: its place is taken, but it isn't final until the site
 * says so (src/services/held-commitments.ts).
 *
 * A move then runs `move.beforeWriting`, once nothing is left that could
 * refuse it, for the site's say about the sign-up being moved
 * (`withChangeRule`).
 */
async function commitParticipantToSlot(
  db: Queryable,
  slotId: string,
  who:
    | { email: string | null; participantId?: never; leavingSlotId?: never }
    | {
        participantId: string;
        /** The slot the move leaves, whose commitment is already cancelled. */
        leavingSlotId: string;
        email?: never;
      },
  data: Pick<CommitmentCreateInput, 'notes' | 'quantity' | 'another'> & {
    name?: string;
    /** The name a move keeps when it sends none: the one its old commitment had. */
    keptName?: string | null;
    idempotencyKeyHash?: string;
    /**
     * A move: the commitment it moves, and the name and email it is under, for
     * the site's rule. `name` falls back to the participant's (`commitmentName`)
     * where `keptName` is null.
     */
    from?: { commitmentId: string; name: string; email: string | null };
  },
  move?: {
    onRefused: (payload: Record<string, unknown>) => void;
    beforeWriting: (tx: Tx) => Promise<void>;
  },
): Promise<Result<CommitResult, ServiceError>> {
  const keyHash = data.idempotencyKeyHash ?? null;
  return db.transaction(async (tx) => {
    // Locked by hand rather than with `lockSlot`: an anonymous participant
    // brings only the slot id, so this row is where the workspace is first
    // learned, and `lockSlot` would need one more read on the sign-up request,
    // whose statement count budgets.json caps.
    const slotRows = await tx
      .select()
      .from(slots)
      .where(eq(slots.id, slotId))
      .for('update')
      .limit(1);
    const slot = slotRows[0];
    if (!slot) return err(serviceError('not_found', 'slot not found'));
    const refused = async (payload: Record<string, unknown>) => {
      if (move) return move.onRefused(payload);
      await safeRecordAttemptFailed(tx, {
        signupId: slot.signupId,
        workspaceId: slot.workspaceId,
        actorId: null,
        actorType: 'system',
        payload,
      });
    };

    // A deleted signup takes no one, though its status can still read open:
    // its page is gone, and a slot id or a page left open must not get round
    // that. Checked before anything else, so a deleted signup's activity log
    // gets no attempt_failed rows either. Read, not locked, like the status
    // below (src/services/locks.ts).
    const signupRow = await readLiveSignup(tx, slot.signupId);
    if (!signupRow) return err(serviceError('not_found', 'signup not found'));

    // The active commitment an earlier sign-up with the same key made here.
    // Its own statement, after the lock: a statement sees only what had
    // committed when it started, so one that waited for the lock, such as
    // the lock's own, would miss a first try that held the lock meanwhile.
    // Before the checks below, since the place was taken when the first try
    // got through: a signup or slot that has closed or filled since, or an
    // email made required since, does not undo it.
    if (keyHash !== null) {
      const [earlier] = await tx
        .select()
        .from(commitments)
        .where(
          and(
            eq(commitments.slotId, slotId),
            inWorkspace(commitments.workspaceId, slot.workspaceId),
            eq(commitments.idempotencyKeyHash, keyHash),
            isActiveCommitment,
          ),
        )
        .limit(1);
      if (earlier) {
        return ok({
          commitment: toPublicCommitment(earlier),
          editToken: editTokenFor(earlier.id),
          signupSlug: signupRow.slug,
          slotAt: slot.slotAt,
          repeated: true,
          held: earlier.status === 'tentative',
        });
      }
    }

    const shut = whyNotTakingPlaces(signupRow, slot);
    if (shut) {
      await refused({ slotId, reason: shut.reason, detail: shut.detail });
      return err(shut.error);
    }

    // Asked of new sign-ups only, never of a move: someone who signed up
    // without an email while it was optional keeps their place, and can still
    // move it, after the organizer makes it required again.
    if (who.email === null && requiresEmail(signupRow.settings)) {
      return err(
        serviceError('invalid_input', 'Email is required for this signup.', {
          field: 'email',
          suggestion: 'Add your email and try again.',
          details: { reason: 'email_required' },
        }),
      );
    }

    const limit = spotsPerParticipantLimit(signupRow.settings);

    // The participant a move brings, or the one this signup already has under
    // the email someone signs up with. Preserve user-entered casing in
    // participants.email; dedup on emailLower. Someone who gave no email has
    // nothing to be found by, so is always a new participant. Nothing about
    // them is written until every check below has passed. With a limit set,
    // the row is locked as it is found, in the same statement, so their spots
    // can't change before they are counted below.
    const findByEmail = async (email: string) => {
      const query = tx
        .select({ id: participants.id })
        .from(participants)
        .where(
          and(
            eq(participants.signupId, slot.signupId),
            eq(participants.emailLower, participantEmailKey(email)),
          ),
        )
        .limit(1);
      const [found] = await (limit === null ? query : query.for('no key update'));
      return found?.id;
    };
    let participantId = who.participantId;
    if (typeof who.email === 'string') {
      participantId = await findByEmail(who.email);
    } else if (participantId !== undefined && limit !== null) {
      await lockParticipant(tx, participantId, slot.signupId);
    }

    // Conflict: same participant already holds an active commitment on this
    // slot, and another isn't both asked for and allowed by the site's rule. A
    // participant not found yet holds none. While one is held, no other is
    // allowed, whatever the rule would say: the site is still deciding.
    if (participantId !== undefined) {
      const existing = await tx
        .select()
        .from(commitments)
        .where(
          and(
            eq(commitments.slotId, slotId),
            eq(commitments.participantId, participantId),
            isActiveCommitment,
          ),
        )
        .orderBy(asc(commitments.position));
      const held = existing.find((c) => c.status === 'tentative');
      const newest = existing.at(-1);
      const allowed =
        data.another === true &&
        anotherSignUp !== null &&
        held === undefined &&
        newest !== undefined &&
        (await anotherSignUp(tx, { signup: signupRow, slot, existing }));
      if (newest && !allowed) {
        return err(
          serviceError('conflict', 'you already committed to this slot', {
            // `held` when that one isn't final yet, so a page can say why.
            details: {
              commitmentId: (held ?? newest).id,
              ...(held ? { reason: 'held' } : {}),
            },
            suggestion: 'edit or cancel your existing commitment',
          }),
        );
      }
    }

    // Capacity is the cap on sum(quantity), not row count: a Qty=5 commit on a
    // cap=4 slot is over capacity even with zero existing rows.
    const usedQty = await placesTaken(tx, slotId);

    if (slot.capacity !== null && usedQty + data.quantity > slot.capacity) {
      const remaining = spotsLeft(slot.capacity, usedQty);
      // Only slots that could take this sign-up, by the rules
      // `whyNotTakingPlaces` refuses one by: open, outside the lockout, and
      // with room for every place asked for. The signup is open, or we would
      // not be here. Nor a slot this person already holds, which would be
      // refused as a conflict, or the one a move is leaving: its commitment
      // is cancelled in this transaction, so its place reads as free.
      // Conditions in the one query, so the sign-up request sends no more
      // statements.
      const cutoff = lockoutCutoff(signupRow.settings);
      const heldBy = participantId;
      const notHeld =
        heldBy === undefined
          ? []
          : [
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(commitments)
                  .where(
                    and(
                      eq(commitments.slotId, slots.id),
                      eq(commitments.participantId, heldBy),
                      isActiveCommitment,
                    ),
                  ),
              ),
            ];
      const othersTaken = tx
        .select({ sum: sql`coalesce(sum(${commitments.quantity}), 0)` })
        .from(commitments)
        .where(and(eq(commitments.slotId, slots.id), holdsPlace));
      const alts = await tx
        .select({ id: slots.id, ref: slots.ref, slotAt: slots.slotAt })
        .from(slots)
        .where(
          and(
            eq(slots.signupId, slot.signupId),
            inWorkspace(slots.workspaceId, slot.workspaceId),
            eq(slots.status, 'open'),
            ne(slots.id, slotId),
            ...(who.leavingSlotId === undefined ? [] : [ne(slots.id, who.leavingSlotId)]),
            ...notHeld,
            ...(cutoff ? [or(isNull(slots.slotAt), gte(slots.slotAt, cutoff))] : []),
            // Has room for this many: `spotsLeft` is at least the quantity,
            // written in SQL.
            or(
              isNull(slots.capacity),
              sql`${slots.capacity} - (${othersTaken}) >= ${data.quantity}`,
            ),
          ),
        )
        .orderBy(asc(slots.slotAt), asc(slots.sortOrder))
        .limit(3);
      await refused({ slotId, reason: 'capacity_full', requested: data.quantity, remaining });
      return err(
        capacityFull(
          remaining,
          data.quantity,
          slot.capacity,
          {
            message: 'that slot just filled',
            suggestion: 'pick one of the suggested open slots',
          },
          alts.map((a) => ({ id: a.id, ref: a.ref, slotAt: a.slotAt?.toISOString() ?? null })),
        ),
      );
    }

    // The person's spots, against the signup's limit. A new participant holds
    // none, so needs no count; one another request inserted meanwhile is
    // counted below, once found.
    const overLimit = async (heldBy: string | undefined) => {
      if (limit === null) return null;
      const held = heldBy === undefined ? 0 : await spotsHeldBy(tx, heldBy, slot.signupId);
      const remaining = spotsLeft(limit, held);
      if (data.quantity <= remaining) return null;
      await refused({
        slotId,
        reason: 'spots_per_participant',
        requested: data.quantity,
        remaining,
      });
      return err(overSpotLimit(limit, remaining));
    };
    const refusedForLimit = await overLimit(participantId);
    if (refusedForLimit) return refusedForLimit;

    // The site's own rule, last, once ours have all passed.
    const askSite = async (askedAbout: string | undefined) => {
      const answer = await askSiteRule(tx, {
        signup: signupRow,
        slot,
        quantity: data.quantity,
        participant: {
          id: askedAbout ?? null,
          name: data.name ?? data.keptName ?? data.from?.name ?? null,
          email: who.email ?? data.from?.email ?? null,
        },
        from: data.from?.commitmentId ?? null,
      });
      if (!answer.ok) {
        const reason = answer.error.details?.reason;
        await refused({ slotId, reason, requested: data.quantity });
      }
      return answer;
    };
    let siteAnswer = await askSite(participantId);
    if (!siteAnswer.ok) return siteAnswer;
    await move?.beforeWriting(tx);

    let participantFound = participantId !== undefined;
    if (!participantFound && who.email !== undefined && data.name !== undefined) {
      // `on conflict do nothing` on (signup_id, email_lower): another sign-up
      // by this new email, on another slot, can have made the row since it was
      // looked for. Then no row comes back, and it carries on as found.
      const newId = makeId('par');
      const [inserted] = await tx
        .insert(participants)
        .values({
          id: newId,
          signupId: slot.signupId,
          workspaceId: slot.workspaceId,
          ...participantEmailColumns(who.email),
          name: data.name,
        })
        .onConflictDoNothing({ target: [participants.signupId, participants.emailLower] })
        .returning({ id: participants.id });
      if (inserted) {
        participantId = inserted.id;
        await recordActivity(tx, {
          signupId: slot.signupId,
          workspaceId: slot.workspaceId,
          actor: { actorId: participantId, actorType: 'participant' },
          eventType: 'participant.created',
          payload: { participantId },
        });
      } else if (typeof who.email === 'string') {
        participantId = await findByEmail(who.email);
        if (participantId === undefined) {
          return err(serviceError('internal', 'participant insert conflicted but none found'));
        }
        participantFound = true;
        // Both were asked about someone new. Nothing is written yet: the
        // insert above did nothing.
        const refusedNow = await overLimit(participantId);
        if (refusedNow) return refusedNow;
        siteAnswer = await askSite(participantId);
        if (!siteAnswer.ok) return siteAnswer;
      }
    }

    if (participantFound && participantId !== undefined) {
      // Scoped to the slot's signup and workspace, so a participant from
      // anywhere else is neither written to nor given the place. A move's
      // participant comes from its own commitment, in the same signup as the
      // target slot, so this refuses only rows that should never exist.
      const seen = await tx
        .update(participants)
        .set({ ...(data.name !== undefined ? { name: data.name } : {}), lastSeenAt: new Date() })
        .where(
          and(
            eq(participants.id, participantId),
            eq(participants.signupId, slot.signupId),
            inWorkspace(participants.workspaceId, slot.workspaceId),
          ),
        )
        .returning({ id: participants.id });
      if (seen.length === 0) {
        return err(serviceError('forbidden', 'participant belongs to a different signup'));
      }
    } else if (participantId === undefined) {
      // Unreachable: a move brings its participant, and signing up always
      // brings an email (null when none was given) and a name.
      return err(serviceError('internal', 'no participant to commit'));
    }

    // Position = max(position) + 1 (never reused; cancelled rows keep their position).
    const nextRows = await tx
      .select({ next: sql<number>`coalesce(max(${commitments.position}), 0) + 1` })
      .from(commitments)
      .where(eq(commitments.slotId, slotId));
    const next = nextRows[0]?.next ?? 1;

    const { held } = siteAnswer.value;
    const commitmentId = makeId('com');
    const editToken = editTokenFor(commitmentId);
    const [row] = await tx
      .insert(commitments)
      .values({
        id: commitmentId,
        slotId,
        signupId: slot.signupId,
        workspaceId: slot.workspaceId,
        participantId,
        position: next,
        status: held ? 'tentative' : 'confirmed',
        quantity: data.quantity,
        notes: data.notes ?? '',
        name: data.name ?? data.keptName ?? null,
        editTokenHash: hashToken(editToken),
        idempotencyKeyHash: keyHash,
      })
      .returning();
    if (!row) return err(serviceError('internal', 'commit insert failed'));

    await recordActivity(tx, {
      signupId: slot.signupId,
      workspaceId: slot.workspaceId,
      actor: { actorId: participantId, actorType: 'participant' },
      eventType: 'commitment.created',
      payload: { commitmentId, slotId, ...(held ? { held } : {}) },
    });

    return ok({
      commitment: toPublicCommitment(row),
      editToken,
      signupSlug: signupRow.slug,
      slotAt: slot.slotAt,
      repeated: false,
      held,
    });
  });
}

/**
 * A participant's own commitment, by its id and edit token, with their name
 * and email and its signup's slug. The token is all that is checked: the edit
 * page redirects a link whose slug is not `signupSlug` to the one that is.
 *
 * `signupLocale` is the signup's `settings.locale` as stored, or null when it
 * has none: read it with `localeOfSignup` from `@/i18n/locale` for the
 * language the edit page is in. It is the one setting read here. The rest of a
 * signup's settings are the organizer's, and this answers anyone holding the
 * edit link.
 */
export async function getOwnCommitment(
  db: Db,
  commitmentId: string,
  token: string,
): Promise<
  Result<OwnCommitment & { signupSlug: string; signupLocale: string | null }, ServiceError>
> {
  const row = await db
    .select({
      c: commitments,
      pname: commitmentName,
      pemail: participants.email,
      slug: signups.slug,
      locale: storedSignupLocale,
    })
    .from(commitments)
    .innerJoin(participants, eq(participants.id, commitments.participantId))
    // A deleted signup takes its commitments with it, as far as their edit
    // links go: the page, the edit and the cancel are not found, as the
    // signup's own page is.
    .innerJoin(signups, and(eq(signups.id, commitments.signupId), isNull(signups.deletedAt)))
    .where(eq(commitments.id, commitmentId))
    .limit(1);
  const found = row[0];
  if (!found) return err(serviceError('not_found', 'commitment not found'));

  if (!verifyHash(token, found.c.editTokenHash)) {
    return err(serviceError('forbidden', 'invalid edit token'));
  }
  return ok({
    ...toPublicCommitment(found.c),
    participantName: found.pname,
    participantEmail: found.pemail,
    signupSlug: found.slug,
    signupLocale: found.locale,
  });
}

/**
 * Batch lookup for the returning-participant cookie. Resolves a list of
 * (commitmentId, token) pairs against a single signup in one DB query, dropping
 * any rows that don't belong to the signup, are inactive, or fail token verify.
 * Oldest first, so the last of those on one slot is the newest there. Each
 * comes with the name and email it is under, as `getOwnCommitment` gives them.
 */
export async function getOwnCommitmentsForSignup(
  db: Db,
  signupId: string,
  items: { commitmentId: string; token: string }[],
): Promise<OwnCommitment[]> {
  if (items.length === 0) return [];
  const tokenById = new Map(items.map((i) => [i.commitmentId, i.token]));
  const rows = await db
    .select({ c: commitments, pname: commitmentName, pemail: participants.email })
    .from(commitments)
    .innerJoin(participants, eq(participants.id, commitments.participantId))
    .where(
      and(
        eq(commitments.signupId, signupId),
        inArray(commitments.id, [...tokenById.keys()]),
        isActiveCommitment,
      ),
    )
    .orderBy(asc(commitments.createdAt), asc(commitments.position));
  const out: OwnCommitment[] = [];
  for (const { c, pname, pemail } of rows) {
    const token = tokenById.get(c.id);
    if (!token) continue;
    if (!verifyHash(token, c.editTokenHash)) continue;
    out.push({ ...toPublicCommitment(c), participantName: pname, participantEmail: pemail });
  }
  return out;
}

/**
 * The commitment as an edit left it. A move to another slot gives the new
 * commitment, whose id and edit token are new, with `moved` holding what its
 * edit link needs.
 */
type EditedCommitment = PublicCommitment & {
  moved?: Pick<CommitResult, 'editToken' | 'signupSlug' | 'slotAt'>;
};

export async function updateOwnCommitment(
  db: Db,
  commitmentId: string,
  token: string,
  rawInput: unknown,
): Promise<Result<EditedCommitment, ServiceError>> {
  const input = parseInputSafe(CommitmentUpdateInputSchema, rawInput, COMMITMENT_INPUT_REASONS);
  if (!input.ok) return input;
  const data: CommitmentUpdateInput = input.value;

  const gotten = await getOwnCommitment(db, commitmentId, token);
  if (!gotten.ok) return gotten;
  const current = gotten.value;
  // The participant's refused change, written through `db` after a move rolls
  // back, or through `tx` inside the quantity change's transaction.
  const refused = (q: Queryable, payload: Record<string, unknown>) =>
    safeRecordAttemptFailed(q, {
      signupId: current.signupId,
      workspaceId: current.workspaceId,
      actorId: current.participantId,
      actorType: 'participant',
      payload,
    });

  if (data.swapToSlotId && data.swapToSlotId !== current.slotId) {
    const swapToSlotId = data.swapToSlotId;
    // A refusal as closed or full rolls the whole move back, so its
    // attempt_failed row is written after, by the participant who tried.
    let refusal: Record<string, unknown> | undefined;
    return withChangeRule(db, async (tx, askSite) => {
      const target = await tx
        .select({ signupId: slots.signupId })
        .from(slots)
        .where(and(eq(slots.id, swapToSlotId), inWorkspace(slots.workspaceId, current.workspaceId)))
        .limit(1);
      const targetRow = target[0];
      if (!targetRow) return err(serviceError('not_found', 'target slot not found'));
      if (targetRow.signupId !== current.signupId) {
        return err(serviceError('forbidden', 'cannot swap to a slot in a different signup'));
      }

      // Locked and read again before anything is written: `getOwnCommitment`
      // read before this transaction, and a cancel, the site confirming or
      // releasing a hold, or a quantity or notes change in another tab may
      // have landed since. Gone altogether when its slot was deleted.
      // Nothing is written on these paths, so they return like the guards
      // above, with no work to roll back.
      const locked = await lockCommitment(tx, commitmentId, current.workspaceId);
      if (!locked) return err(serviceError('not_found', 'commitment not found'));
      if (locked.status === 'tentative') return err(onlyHeld("it can't move to another slot"));
      const cancelled = await cancelIfActive(tx, commitmentId, current.workspaceId);
      if (!cancelled) return err(notActive(locked.status));

      const newCommit = await commitParticipantToSlot(
        tx,
        swapToSlotId,
        { participantId: current.participantId, leavingSlotId: current.slotId },
        {
          name: data.name,
          keptName: cancelled.name,
          notes: data.notes ?? cancelled.notes,
          quantity: data.quantity ?? cancelled.quantity,
          from: {
            commitmentId,
            name: current.participantName,
            email: current.participantEmail,
          },
        },
        {
          onRefused: (payload) => {
            refusal = payload;
          },
          beforeWriting: async (inner) =>
            askSite?.(inner, {
              kind: 'move',
              commitment: toPublicCommitment(locked),
              toSlotId: swapToSlotId,
              quantity: data.quantity ?? locked.quantity,
            }),
        },
      );
      if (!newCommit.ok) {
        // Rolls back the transaction while preserving the structured error
        // (capacity_full / closed / conflict / forbidden, with its details and
        // suggestion) rather than degrading to a generic 500.
        throw new ServiceException(newCommit.error);
      }

      await recordActivity(tx, {
        signupId: current.signupId,
        workspaceId: current.workspaceId,
        actor: { actorId: current.participantId, actorType: 'participant' },
        eventType: 'commitment.swapped',
        payload: { from: current.id, to: newCommit.value.commitment.id },
      });
      const { commitment, editToken, signupSlug, slotAt } = newCommit.value;
      return ok({ ...commitment, moved: { editToken, signupSlug, slotAt } });
    }).catch(async (e: unknown) => {
      if (refusal) {
        await refused(db, { ...refusal, source: 'move' });
      }
      throw e;
    });
  }

  return withChangeRule(db, async (tx, askSite) => {
    // A quantity change may need the capacity guard, which locks the slot. Take
    // that lock before the commitment's, the order commitToSlot and deleteSlot
    // use (deleteSlot reaches the commitment through its cascade): locking the
    // commitment first and then queueing for the slot is a deadlock with a
    // slot delete. A commitment never changes slot, so the pre-flight slotId is
    // safe to lock by.
    const slotRow =
      data.quantity !== undefined
        ? await lockSlot(tx, current.slotId, current.workspaceId)
        : undefined;

    // Then the commitment, re-read whole under a row lock, before any
    // edit-specific work. `getOwnCommitment` read outside this transaction, so
    // its status and quantity may both be stale: a cancellation may have landed
    // since, and a quantity lowered in another tab would let an increase pass
    // for a decrease and skip the capacity guard. Everything below reads
    // `locked`, and the lock holds it still for the rest of the transaction.
    const locked = await lockCommitment(tx, commitmentId, current.workspaceId);
    if (!locked) return err(serviceError('not_found', 'commitment not found'));
    // `getOwnCommitment` found the signup live, but this may have queued on
    // the locks above while it was deleted, or closed. Read after them, as
    // `commitToSlot` does, and before anything is written.
    const signupRow = await readLiveSignup(tx, locked.signupId);
    if (!signupRow) return err(serviceError('not_found', 'commitment not found'));
    // A terminal commitment always takes the conflict path, whatever else the
    // edit asks for: the checks below would otherwise answer `closed` or
    // `capacity_full`, and write an attempt_failed row, for a commitment
    // nobody can act on.
    if (!ACTIVE_COMMITMENT_STATUSES.includes(locked.status)) {
      return err(notActive(locked.status));
    }

    // The fields whose value differs from what's stored. The edit form sends
    // the name and notes every time, so a Save that changes nothing, an empty
    // body, or a move to the slot already held writes nothing and logs
    // nothing; it still answers with the commitment, since pressing Save twice
    // isn't a mistake.
    const changed = (['name', 'notes', 'quantity'] as const).filter((key) => {
      if (data[key] === undefined) return false;
      if (key === 'name') return data.name !== (locked.name ?? current.participantName);
      return data[key] !== locked[key];
    });
    if (changed.length === 0) return ok(toPublicCommitment(locked));

    // Lower as well as higher: the site is deciding about the number asked for.
    if (locked.status === 'tentative' && changed.includes('quantity')) {
      return err(onlyHeld("its quantity can't change"));
    }

    // Guards that only fire when quantity *increases* on the same slot. The
    // swap path (slotId change) returns earlier and re-runs both through
    // commitParticipantToSlot, so a slot move never reaches here.
    if (data.quantity !== undefined && data.quantity > locked.quantity) {
      // The slot row goes with its commitments (the delete cascades), so with
      // the commitment found above this is only for the type.
      if (!slotRow) return err(serviceError('not_found', 'commitment not found'));

      // Taking more places needs the slot to be taking them, by the same rule
      // as signing up (`whyNotTakingPlaces`): the slot and the signup open, not
      // past `closesAt`, and not inside the lockout before the slot. Without
      // this, a participant could add places after the organizer closed the
      // signup or the slot by raising a quantity instead of signing up again.
      //
      // Everything else an edit link does stays allowed when no more places
      // are being taken: lowering the quantity and cancelling give places
      // back, and a name or notes change only corrects a place already held.
      // Closing stops new places being taken; it does not hold anyone to a
      // place they can no longer fill, and refusing would leave the organizer
      // a no-show rather than a gap they can see. `cancelOwnCommitment` makes
      // no check for the same reason.
      //
      // As in `commitToSlot`, the signup was read, not locked, so a close that
      // commits after that read, in the moment before this transaction does,
      // still lets this one increase through, as it would a sign-up. Locking
      // the signup here would take its lock after the slot's, the order that
      // deadlocks (src/services/locks.ts). A close that commits while this
      // waits on the locks above is seen.
      const shut = whyNotTakingPlaces(signupRow, slotRow);
      if (shut) {
        await refused(tx, {
          slotId: current.slotId,
          reason: shut.reason,
          detail: shut.detail,
          source: 'update',
          requested: data.quantity,
        });
        return err({ ...shut.error, suggestion: 'keep the quantity as it is, or lower it' });
      }

      const cap = slotRow.capacity;
      if (cap !== null) {
        const otherQty = await placesTaken(tx, current.slotId, commitmentId);
        if (otherQty + data.quantity > cap) {
          const remaining = spotsLeft(cap, otherQty);
          await refused(tx, {
            slotId: current.slotId,
            reason: 'capacity_full',
            source: 'update',
            requested: data.quantity,
            remaining,
          });
          return err(
            capacityFull(remaining, data.quantity, cap, {
              message: 'no spots left for additional quantity',
              suggestion: 'lower the quantity',
            }),
          );
        }
      }

      // The signup's limit on one person's spots, counted over everything
      // they hold but this sign-up, under their row lock, taken last (after
      // the slot and the commitment). `remaining` is the most this sign-up may
      // hold, as `capacity_full`'s is on this path.
      const limit = spotsPerParticipantLimit(signupRow.settings);
      if (limit !== null) {
        await lockParticipant(tx, locked.participantId, locked.signupId);
        const othersHeld = await spotsHeldBy(
          tx,
          locked.participantId,
          locked.signupId,
          commitmentId,
        );
        const remaining = spotsLeft(limit, othersHeld);
        if (data.quantity > remaining) {
          await refused(tx, {
            slotId: current.slotId,
            reason: 'spots_per_participant',
            source: 'update',
            requested: data.quantity,
            remaining,
          });
          return err(overSpotLimit(limit, remaining));
        }
      }
    }

    // The site's say, about a new quantity only: a name or notes change is
    // the person's own to make.
    if (data.quantity !== undefined && data.quantity !== locked.quantity) {
      await askSite?.(tx, {
        kind: 'quantity',
        commitment: toPublicCommitment(locked),
        quantity: data.quantity,
      });
    }

    const [updated] = await tx
      .update(commitments)
      .set({
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
        ...(data.quantity !== undefined ? { quantity: data.quantity } : {}),
        ...(data.name ? { name: data.name } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(commitments.id, commitmentId),
          inWorkspace(commitments.workspaceId, current.workspaceId),
          isActiveCommitment,
        ),
      )
      .returning();
    // Unreachable while the lock above is held; kept so the write states the
    // invariant it depends on rather than inheriting it from a distant read.
    if (!updated) return err(notActive(locked.status));

    if (data.name && data.name !== current.participantName) {
      await tx
        .update(participants)
        .set({ name: data.name })
        .where(
          and(
            eq(participants.id, current.participantId),
            inWorkspace(participants.workspaceId, current.workspaceId),
          ),
        );
    }

    await recordActivity(tx, {
      signupId: current.signupId,
      workspaceId: current.workspaceId,
      actor: { actorId: current.participantId, actorType: 'participant' },
      eventType: 'commitment.updated',
      payload: { commitmentId, changed },
    });
    return ok(toPublicCommitment(updated));
  });
}

/**
 * Cancels the commitment if it is still active, and returns it as the cancel
 * left it, or undefined when no active row matched (already cancelled, or
 * gone). The update takes the row's lock if the caller doesn't hold it yet.
 * A participant's move (`updateOwnCommitment`), every cancel
 * (`cancelCommitmentLocked`) and a site's release of a held sign-up
 * (`releaseHeldCommitment`) write through here, and each handles a row that
 * wasn't active its own way.
 */
export async function cancelIfActive(
  tx: Queryable,
  commitmentId: string,
  workspaceId: string | null,
) {
  const now = new Date();
  const [cancelled] = await tx
    .update(commitments)
    .set({ status: 'cancelled', cancelledAt: now, updatedAt: now })
    .where(
      and(
        eq(commitments.id, commitmentId),
        inWorkspace(commitments.workspaceId, workspaceId),
        isActiveCommitment,
      ),
    )
    .returning({
      id: commitments.id,
      quantity: commitments.quantity,
      notes: commitments.notes,
      name: commitments.name,
    });
  return cancelled;
}

/**
 * Cancels one commitment under its row lock, so its places go back to the
 * slot. The participant's own cancel (`cancelOwnCommitment`) and an
 * organizer's removal (`removeCommitment`) both come here, and differ only in
 * the activity row `logged` describes. The caller found the commitment and its
 * signup live before this; both are checked again under the lock, since a
 * slot delete (taking the commitment with it) or a signup delete can commit
 * while this waits for it, and neither may be written to then. Cancelling one
 * already cancelled, by a retry or a lost race, succeeds and writes nothing;
 * `no_show`, which nothing writes yet, is a conflict.
 *
 * The commitment row is the only lock: a cancel gives places back, so it needs
 * no slot lock to guard capacity, and no signup or slot lock may come after
 * this one (src/services/locks.ts). The signup's status and `closesAt`, and
 * the slot's, go unchecked on purpose: a closed signup or slot still takes a
 * place back (see `updateOwnCommitment`).
 *
 * The site has its say about one that is still active, as the change
 * `describe` makes of it (`withChangeRule`).
 */
async function cancelCommitmentLocked(
  db: Queryable,
  target: { commitmentId: string; signupId: string; workspaceId: string | null },
  logged: (
    locked: Pick<CommitmentRow, 'participantId' | 'slotId'>,
  ) => Pick<Parameters<typeof recordActivity>[1], 'actor' | 'eventType' | 'payload'>,
  describe: (commitment: PublicCommitment) => SignUpChange,
): Promise<Result<{ cancelled: true }, ServiceError>> {
  const { commitmentId, signupId, workspaceId } = target;
  return withChangeRule(db, async (tx, askSite) => {
    // Undefined when the slot was deleted, taking the commitment with it.
    const locked = await lockCommitment(tx, commitmentId, workspaceId);
    if (!locked) return err(serviceError('not_found', 'commitment not found'));
    if (!(await readLiveSignup(tx, signupId))) {
      return err(serviceError('not_found', 'commitment not found'));
    }
    if (ACTIVE_COMMITMENT_STATUSES.includes(locked.status)) {
      await askSite?.(tx, describe(toPublicCommitment(locked)));
    }
    if (!(await cancelIfActive(tx, commitmentId, workspaceId))) {
      // The lock holds the row still, so `locked.status` is current, not the
      // caller's read from before it.
      if (locked.status === 'cancelled') return ok({ cancelled: true });
      return err(notActive(locked.status));
    }
    await recordActivity(tx, { signupId, workspaceId, ...logged(locked) });
    return ok({ cancelled: true });
  });
}

export async function cancelOwnCommitment(
  db: Db,
  commitmentId: string,
  token: string,
): Promise<Result<{ cancelled: true }, ServiceError>> {
  const gotten = await getOwnCommitment(db, commitmentId, token);
  if (!gotten.ok) return gotten;
  const current = gotten.value;
  return cancelCommitmentLocked(
    db,
    { commitmentId, signupId: current.signupId, workspaceId: current.workspaceId },
    () => ({
      actor: { actorId: current.participantId, actorType: 'participant' },
      eventType: 'commitment.cancelled',
      payload: { commitmentId },
    }),
    (commitment) => ({ kind: 'cancel', commitment }),
  );
}

/**
 * An organizer takes one person off a slot (the Responses tab's Remove): the
 * commitment is cancelled, as the participant's own cancel would, and its
 * places go back to the slot. Editors and above; a viewer is refused by the
 * guard. Nobody is emailed. Removing a commitment that is already cancelled
 * succeeds and changes nothing; `no_show` is a conflict, as in
 * `cancelOwnCommitment`. A commitment that isn't on `expectedSignupId`, the
 * signup the Responses tab named, is not found, as the field services refuse a
 * field from another signup.
 *
 * Takes an open transaction too, so a site's own code can take someone off
 * along with rows of its own. The site's `before` (`src/site/sign-up-changes.ts`)
 * isn't asked then, and the commitment's row stays locked until that
 * transaction ends, as does the organizer's own row, which recording the
 * activity updates last: take no signup or slot lock in it afterwards
 * (src/services/locks.ts), and take the site's own rows before calling this,
 * after locking the commitment (src/site/README.md).
 */
export async function removeCommitment(
  db: Queryable,
  actor: Actor,
  commitmentId: string,
  expectedSignupId: string,
): Promise<Result<{ cancelled: true }, ServiceError>> {
  // Which signup, and so which workspace, to judge the actor against. Read
  // unscoped, as `deleteSlot` reads its slot, and judged straight after.
  const [found] = await db
    .select({ signupId: commitments.signupId })
    .from(commitments)
    .where(eq(commitments.id, commitmentId))
    .limit(1);
  if (!found || found.signupId !== expectedSignupId) {
    return err(serviceError('not_found', 'commitment not found'));
  }
  const signup = await readLiveSignup(db, found.signupId);
  if (!signup) return err(serviceError('not_found', 'commitment not found'));
  requireWorkspaceWrite(actor, signup.workspaceId);
  requireOrganizer(actor); // for its type: the guard above refuses anyone else

  return cancelCommitmentLocked(
    db,
    { commitmentId, signupId: found.signupId, workspaceId: signup.workspaceId },
    (locked) => ({
      actor: activityActor(actor),
      eventType: 'commitment.removed',
      payload: { commitmentId, participantId: locked.participantId, slotId: locked.slotId },
    }),
    (commitment) => ({ kind: 'remove', commitment, organizer: actor }),
  );
}

export async function listCommitmentsForSignup(
  db: Db,
  signup: { id: string; workspaceId: string | null },
) {
  return db
    .select({
      id: commitments.id,
      slotId: commitments.slotId,
      status: commitments.status,
      quantity: commitments.quantity,
      notes: commitments.notes,
      createdAt: commitments.createdAt,
      participantName: commitmentName,
      participantEmail: participants.email,
    })
    .from(commitments)
    .innerJoin(participants, eq(participants.id, commitments.participantId))
    .where(
      and(
        eq(commitments.signupId, signup.id),
        inWorkspace(commitments.workspaceId, signup.workspaceId),
      ),
    )
    .orderBy(asc(commitments.createdAt));
}

/** A sign-up as the Responses tab and its CSV list it. */
export type ListedCommitment = Awaited<ReturnType<typeof listCommitmentsForSignup>>[number];

/**
 * How a cancelled commitment ended when it was not the participant's own
 * cancel: `removed` by an organizer, `moved` to another slot, or `released` by
 * the site that held it.
 */
export type CommitmentEnding = 'removed' | 'moved' | 'released';

/** The activity row that says each ending. */
const ENDING_BY_EVENT = new Map<string, CommitmentEnding>([
  ['commitment.removed', 'removed'],
  ['commitment.swapped', 'moved'],
  ['commitment.released', 'released'],
]);

/**
 * The commitment an `ENDING_BY_EVENT` row ended: the `from` of a
 * `commitment.swapped` row, the `commitmentId` of the others.
 */
const endedCommitmentId = sql<string | null>`case when ${activity.eventType} = 'commitment.swapped'
    then ${activity.payload}->>'from' else ${activity.payload}->>'commitmentId' end`;

/**
 * How one cancelled commitment ended, from the same rows and the same reading
 * of them as `howCommitmentsEnded`, with `movedTo` the `to` of a move: null
 * when it was the participant's own cancel. A commitment has at most one such
 * row, since each is written only as an active commitment is cancelled
 * (removing one already cancelled writes nothing, only a held one can be
 * released, and a held one can't be moved), so `limit 1` needs no order.
 */
async function howCommitmentEnded(
  db: Db,
  signupId: string,
  commitmentId: string,
): Promise<{ ending: CommitmentEnding; movedTo: string | null } | null> {
  const [row] = await db
    .select({
      eventType: activity.eventType,
      movedTo: sql<string | null>`${activity.payload}->>'to'`,
    })
    .from(activity)
    .where(
      and(
        eq(activity.signupId, signupId),
        inArray(activity.eventType, [...ENDING_BY_EVENT.keys()]),
        sql`${endedCommitmentId} = ${commitmentId}`,
      ),
    )
    .limit(1);
  const ending = row && ENDING_BY_EVENT.get(row.eventType);
  return ending ? { ending, movedTo: row.movedTo } : null;
}

/**
 * How each of a signup's cancelled commitments came to be cancelled, when it
 * was not the participant's own cancel: `removed` by an organizer
 * (`removeCommitment`'s `commitment.removed` row), `moved`, the old one of a
 * move to another slot (the `from` of a `commitment.swapped` row), or
 * `released`, a held one its site let go (`releaseHeldCommitment`'s
 * `commitment.released` row). Keyed by commitment id, from one read of the
 * signup's activity, for the Responses tab's Status. Guard-free, like
 * `listCommitmentsForSignup`: call it only for a signup already checked.
 */
export async function howCommitmentsEnded(
  db: Db,
  signup: { id: string; workspaceId: string | null },
): Promise<Map<string, CommitmentEnding>> {
  const rows = await db
    .select({ eventType: activity.eventType, commitmentId: endedCommitmentId })
    .from(activity)
    .where(
      and(
        eq(activity.signupId, signup.id),
        inWorkspace(activity.workspaceId, signup.workspaceId),
        inArray(activity.eventType, [...ENDING_BY_EVENT.keys()]),
      ),
    );
  const out = new Map<string, CommitmentEnding>();
  for (const r of rows) {
    const ending = ENDING_BY_EVENT.get(r.eventType);
    if (r.commitmentId && ending) out.set(r.commitmentId, ending);
  }
  return out;
}

/**
 * The status an organizer reads for a commitment, on the Responses tab and in
 * its CSV export: `removed`, `moved` or `released` for a cancelled one that
 * `howCommitmentsEnded` says so of, and the stored status otherwise, so a
 * plain `cancelled` is the participant's own cancel.
 */
export function shownCommitmentStatus(
  c: { id: string; status: CommitmentStatus },
  ended: ReadonlyMap<string, CommitmentEnding>,
): CommitmentStatus | CommitmentEnding {
  return c.status === 'cancelled' ? (ended.get(c.id) ?? c.status) : c.status;
}

/**
 * How many sign-ups a signup has that are active and final, for the count on
 * its Responses tab, which says how many people are coming. A cancelled one,
 * whether the participant cancelled, moved or was removed, stays in the tab's
 * table but no longer counts, and a held one (`tentative`) doesn't count until
 * its site confirms it. Guard-free, like `listCommitmentsForSignup`: call it
 * only for a signup already checked.
 */
export async function countFinalCommitmentsForSignup(
  db: Db,
  signup: { id: string; workspaceId: string | null },
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(commitments)
    .where(
      and(
        eq(commitments.signupId, signup.id),
        inWorkspace(commitments.workspaceId, signup.workspaceId),
        inArray(commitments.status, [...FINAL_COMMITMENT_STATUSES]),
      ),
    );
  return rows[0]?.count ?? 0;
}

/** Places taken on a signup's slots, keyed by slot id (`spotsBySlot`). */
export interface SpotsBySlot {
  /** Every place taken, held ones included. Slots with none are absent. */
  taken: Record<string, number>;
  /**
   * How many of those are only held (`tentative`: a site's rule holds the
   * sign-up until the site confirms or releases it). Slots with none are
   * absent, so it is empty on a site that holds nothing.
   */
  held: Record<string, number>;
}

/**
 * How many places each slot has taken, and how many of them are only held, in
 * one read. Confirmed and tentative commitments count as taken; cancelled ones
 * do not — the same rule `commitToSlot` applies when it checks capacity.
 *
 * Guard-free by design, like `listSlotsForSignup`: it is a building block
 * for a read that has already checked the signup (`getSignupForOrganizer`
 * with `includeFilled`, `getPublicSignup`). Never call it with an id taken
 * straight from a request.
 */
export async function spotsBySlot(
  db: Queryable,
  signup: { id: string; workspaceId: string | null },
): Promise<SpotsBySlot> {
  const rows = await db
    .select({
      slotId: commitments.slotId,
      taken: sql<number>`coalesce(sum(${commitments.quantity}), 0)::int`,
      held: sql<number>`coalesce(sum(${commitments.quantity})
        filter (where ${commitments.status} = 'tentative'), 0)::int`,
    })
    .from(commitments)
    .where(
      and(
        eq(commitments.signupId, signup.id),
        inWorkspace(commitments.workspaceId, signup.workspaceId),
        holdsPlace,
      ),
    )
    .groupBy(commitments.slotId);
  const out: SpotsBySlot = { taken: {}, held: {} };
  for (const r of rows) {
    out.taken[r.slotId] = r.taken;
    if (r.held > 0) out.held[r.slotId] = r.held;
  }
  return out;
}

/** How many places each slot has taken, held ones included: `spotsBySlot`'s `taken`. */
export async function committedBySlot(
  db: Queryable,
  signup: { id: string; workspaceId: string | null },
): Promise<Record<string, number>> {
  return (await spotsBySlot(db, signup)).taken;
}

/**
 * The whole rows of a commitment's slot and signup in one read, or undefined
 * once either is gone: for the edit pages (`editLimitsForCommitment`,
 * `cancelledCommitmentState`) and what a site adds to its edit page
 * (`editPageExtrasFor`). A join rather than `readLiveSignup`, so it checks
 * deleted_at itself. Guard-free, like `editLimitsForCommitment`: call it only
 * with a commitment that `getOwnCommitment` has already verified against its
 * edit token.
 */
export async function getSlotAndSignupRows(db: Db, commitment: { slotId: string }) {
  const [row] = await db
    .select({ slot: slots, signup: signups })
    .from(slots)
    .innerJoin(signups, and(eq(signups.id, slots.signupId), isNull(signups.deletedAt)))
    .where(eq(slots.id, commitment.slotId))
    .limit(1);
  return row;
}

type SlotAndSignup = NonNullable<Awaited<ReturnType<typeof getSlotAndSignupRows>>>;

/**
 * A slot's values in a line, read in `locale`, for the edit pages to say which
 * slot a commitment is (or was) for: what `editLimitsForCommitment` and
 * `cancelledCommitmentState` both give as `slotName`.
 */
async function slotNameOf(db: Db, row: SlotAndSignup, locale: CatalogLocale): Promise<string> {
  const fields = await listFieldsForSignup(db, {
    id: row.signup.id,
    workspaceId: row.signup.workspaceId,
  });
  return summarizeSlotValues(fields, row.slot.values, locale);
}

/**
 * What the edit page may offer a commitment. `closed` is true when its slot
 * takes no more places (`whyNotTakingPlaces`: the signup or the slot is
 * closed, the signup is archived or past `closesAt`, or the slot is inside its
 * lockout), and `maxQuantity` is then what the commitment holds now, since the
 * quantity guard in `updateOwnCommitment` refuses any increase. Otherwise
 * `maxQuantity` is the slot's capacity less what every *other* confirmed or
 * tentative commitment holds, the sum that guard checks an increase against
 * (waitlisted places don't count against capacity), or `null` when the slot is
 * unlimited. When the signup limits one person's spots
 * (`spotsPerParticipantLimit`), it is at most that limit less what the
 * participant's other sign-ups hold. The edit page leaves the quantity field
 * out when it is 1, since 1 is then the only value it accepts, and says so
 * when `closed`. `slotName` is
 * the slot's values in a line, as `cancelledCommitmentState` gives it, for the
 * page to say which slot this is, or '' when it has none to show. Its dates and
 * times are read in `locale`.
 *
 * Guard-free, like `committedBySlot`: call it only with a commitment that
 * `getOwnCommitment` has already verified against its edit token.
 */
export async function editLimitsForCommitment(
  db: Db,
  commitment: { id: string; slotId: string; participantId: string },
  locale: CatalogLocale,
): Promise<{ maxQuantity: number | null; closed: boolean; slotName: string }> {
  const row = await getSlotAndSignupRows(db, commitment);
  if (!row) return { maxQuantity: null, closed: false, slotName: '' };
  const slotName = await slotNameOf(db, row, locale);

  if (whyNotTakingPlaces(row.signup, row.slot)) {
    // Read here rather than taken from the caller, whose copy may be older.
    const [own] = await db
      .select({ quantity: commitments.quantity })
      .from(commitments)
      .where(eq(commitments.id, commitment.id))
      .limit(1);
    return { maxQuantity: own?.quantity ?? 0, closed: true, slotName };
  }

  const slotMax =
    row.slot.capacity === null
      ? null
      : spotsLeft(row.slot.capacity, await placesTaken(db, commitment.slotId, commitment.id));
  // The signup's limit on one person's spots, less what their other sign-ups
  // hold: the same count `updateOwnCommitment` checks an increase against.
  const limit = spotsPerParticipantLimit(row.signup.settings);
  if (limit === null) return { maxQuantity: slotMax, closed: false, slotName };
  const personMax = spotsLeft(
    limit,
    await spotsHeldBy(db, commitment.participantId, row.signup.id, commitment.id),
  );
  return {
    maxQuantity: slotMax === null ? personMax : Math.min(slotMax, personMax),
    closed: false,
    slotName,
  };
}

/** How many moves `cancelledCommitmentState` follows before it stops looking. */
const MAX_MOVES_FOLLOWED = 10;

/**
 * What became of a cancelled commitment, for its edit page. A move to another
 * slot (the swap in `updateOwnCommitment`) cancels the commitment and signs up
 * again as a new one, with its own edit link, writing a `commitment.swapped`
 * row `{ from, to }`. So `movedTo` is the commitment this one moved to,
 * followed through any later moves (up to `MAX_MOVES_FOLLOWED`), while that
 * one is still active. Otherwise `movedTo` is null, and `removed` says whether
 * an organizer took the last one off its slot (`removeCommitment`, which
 * writes a `commitment.removed` row `{ commitmentId }`), so the page says who
 * did it. When they did not, `released` says whether the site that held it let
 * it go (`releaseHeldCommitment`, which writes a `commitment.released` row),
 * and `slot` whether the slot last held would take a sign-up again
 * (`CancelledSlotState`), so the page suggests signing up again only when that
 * would not be refused, and otherwise says why. Either way, `slotName` is the
 * slot last held's values in a line, as the confirmation email's subject names
 * it, or '' when it has none to show, with its dates and times read in
 * `locale`.
 *
 * Guard-free, like `editLimitsForCommitment`: call it only with a commitment
 * that `getOwnCommitment` has already verified against its edit token. Each
 * read of the activity log and of commitments is scoped to its signup, which a
 * move never leaves; the slot is read by id alone, since it comes from a
 * commitment already checked against that signup.
 */
export async function cancelledCommitmentState(
  db: Db,
  commitment: { id: string; signupId: string; slotId: string },
  locale: CatalogLocale,
): Promise<
  | { movedTo: string }
  | { movedTo: null; removed: true; slotName: string }
  | {
      movedTo: null;
      removed: false;
      released: boolean;
      slot: CancelledSlotState;
      slotName: string;
    }
> {
  let lastId = commitment.id;
  let ended = await howCommitmentEnded(db, commitment.signupId, lastId);
  for (let moves = 0; moves < MAX_MOVES_FOLLOWED; moves++) {
    if (ended?.ending !== 'moved' || !ended.movedTo) break;
    lastId = ended.movedTo;
    ended = await howCommitmentEnded(db, commitment.signupId, lastId);
  }
  // Past the last move followed, `ended` can still say `moved`: that reads as
  // neither removed nor released below, so as a cancel of the slot it held.

  let slotId = commitment.slotId;
  if (lastId !== commitment.id) {
    const [last] = await db
      .select({ status: commitments.status, slotId: commitments.slotId })
      .from(commitments)
      .where(and(eq(commitments.id, lastId), eq(commitments.signupId, commitment.signupId)))
      .limit(1);
    if (last && ACTIVE_COMMITMENT_STATUSES.includes(last.status)) return { movedTo: lastId };
    // Moved, then cancelled too: it reads as a cancel, of the slot moved to.
    if (last) slotId = last.slotId;
  }

  // Only an active commitment can be removed, so after any moves only the
  // last one can have been.
  const removed = ended?.ending === 'removed';
  const row = await getSlotAndSignupRows(db, { slotId });
  const name = row ? await slotNameOf(db, row, locale) : '';
  if (removed) return { movedTo: null, removed: true, slotName: name };
  return {
    movedTo: null,
    removed: false,
    released: ended?.ending === 'released',
    slot: await slotStateAfterCancel(db, slotId, row),
    slotName: name,
  };
}

/**
 * Whether a slot would take a cancelled sign-up back, and if not, why:
 * `signupClosed` when the signup takes no more places (closed, archived or
 * past `closesAt`), `slotClosed` when only the slot does not (it is closed, or
 * inside its lockout), `full` when every place in it is taken. `open` when a
 * sign-up for 1 would not be refused by the slot. It doesn't know the person,
 * so on a signup that limits one person's spots it can say `open` to someone
 * whose sign-up the limit then refuses; the refusal says why.
 */
export type CancelledSlotState = 'open' | 'full' | 'slotClosed' | 'signupClosed';

async function slotStateAfterCancel(
  db: Db,
  slotId: string,
  row: SlotAndSignup | undefined,
): Promise<CancelledSlotState> {
  // Its signup was deleted since the edit link was checked.
  if (!row) return 'signupClosed';
  if (whyNotTakingPlaces(row.signup, row.slot)) {
    // A slot closed in a signup that is shut too reads as the signup closed,
    // which says more.
    return signupShutReason(row.signup) ? 'signupClosed' : 'slotClosed';
  }
  if (row.slot.capacity === null) return 'open';
  // What `commitToSlot` checks a sign-up against.
  return spotsLeft(row.slot.capacity, await placesTaken(db, slotId)) === 0 ? 'full' : 'open';
}

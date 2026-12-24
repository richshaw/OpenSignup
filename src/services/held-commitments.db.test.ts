import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity, type ActivityEvent } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import {
  cancelledCommitmentState,
  cancelOwnCommitment,
  committedBySlot,
  commitToSlot,
  countFinalCommitmentsForSignup,
  howCommitmentsEnded,
  placesTaken,
  removeCommitment,
  spotsBySlot,
  updateOwnCommitment,
} from '@/services/commitments';
import { confirmHeldCommitment, releaseHeldCommitment } from '@/services/held-commitments';
import type { NewSignUpRule } from '@/services/site-rules';
import {
  closeSignup,
  createSignup,
  deleteSignup,
  getPublicSignup,
  publishSignup,
} from '@/services/signups';
import { addSlot, deleteSlot } from '@/services/slots';
import { settle, untilServiceBlockedOn } from '@/services/testing/locks';

// The site's rule, which each test sets, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({ rule: null as NewSignUpRule | null }));
vi.mock('@/site/new-sign-up', () => ({
  get newSignUp() {
    return site.rule;
  },
}));

const holdEveryone: NewSignUpRule = async () => ({ kind: 'hold' });

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: `held-${workspaceId.slice(-8).toLowerCase()}@example.test`,
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: actor.email, name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `held-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Held sign-ups test',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
});

afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});

beforeEach(() => {
  site.rule = null;
});

const sam = { name: 'Sam Example', email: 'sam@example.com', quantity: 1 };
const robin = { name: 'Robin Example', email: 'robin@example.com', quantity: 1 };

/** A published signup with two open slots of `capacity` spots. */
async function makeSignup(capacity = 5) {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  const a = await addSlot(db, actor, created.value.id, { values: {}, capacity });
  const b = await addSlot(db, actor, created.value.id, { values: {}, capacity });
  if (!a.ok || !b.ok) throw new Error('addSlot failed');
  const published = await publishSignup(db, actor, created.value.id);
  if (!published.ok) throw new Error(published.error.message);
  const { id: signupId, slug } = created.value;
  return { signupId, slug, slotA: a.value.id, slotB: b.value.id };
}

/** Signs `who` up to the slot and gives what came back, which has to be a sign-up. */
async function signUp(slotId: string, who: Record<string, unknown> = sam) {
  const result = await commitToSlot(db, slotId, who);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** A signup, and Sam's sign-up to its first slot, held by the site's rule, which is then taken away. */
async function heldSignUp(opts: { capacity?: number; quantity?: number } = {}) {
  const signup = await makeSignup(opts.capacity);
  site.rule = holdEveryone;
  const { commitment, editToken } = await signUp(signup.slotA, {
    ...sam,
    quantity: opts.quantity ?? 1,
  });
  site.rule = null;
  return { ...signup, id: commitment.id, participantId: commitment.participantId, editToken };
}

async function rowOf(commitmentId: string) {
  const [row] = await db.select().from(commitments).where(eq(commitments.id, commitmentId));
  if (!row) throw new Error('no such commitment');
  return row;
}

const eventsOf = (signupId: string, ...events: ActivityEvent[]) =>
  db
    .select({
      eventType: activity.eventType,
      actorId: activity.actorId,
      actorType: activity.actorType,
      payload: activity.payload,
    })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), inArray(activity.eventType, events)))
    .orderBy(asc(activity.occurredAt), asc(activity.id));

describe('a sign-up the site’s rule holds (db)', () => {
  it('goes in as tentative, says it is held, and takes its spots', async () => {
    const { signupId, slotA } = await makeSignup();
    site.rule = holdEveryone;

    const result = await signUp(slotA, { ...sam, quantity: 2 });

    expect(result).toMatchObject({ held: true, repeated: false });
    expect(result.commitment.status).toBe('tentative');
    expect(await placesTaken(db, slotA)).toBe(2);
    expect((await eventsOf(signupId, 'commitment.created')).map((e) => e.payload)).toEqual([
      { commitmentId: result.commitment.id, slotId: slotA, held: true },
    ]);
  });

  it.each([
    ['no rule', null],
    ['a rule that confirms it', async () => ({ kind: 'confirm' as const })],
  ])('is final at once with %s, and its activity row is as it always was', async (_, rule) => {
    const { signupId, slotA } = await makeSignup();
    site.rule = rule;

    const result = await signUp(slotA);

    expect(result.held).toBe(false);
    expect(result.commitment.status).toBe('confirmed');
    expect((await eventsOf(signupId, 'commitment.created')).map((e) => e.payload)).toEqual([
      { commitmentId: result.commitment.id, slotId: slotA },
    ]);
  });

  it('says on a retry whether it is still held', async () => {
    const { slotA } = await makeSignup();
    site.rule = holdEveryone;
    const input = { ...sam, idempotencyKey: 'held-sign-up-retry-key-01' };
    const { commitment } = await signUp(slotA, input);

    const whileHeld = await signUp(slotA, input);
    expect(whileHeld).toMatchObject({ held: true, repeated: true });
    expect(whileHeld.commitment.id).toBe(commitment.id);

    expect(await confirmHeldCommitment(db, commitment.id)).toMatchObject({ ok: true });
    const once = await signUp(slotA, input);
    expect(once).toMatchObject({ held: false, repeated: true });
    expect(once.commitment.id).toBe(commitment.id);
  });

  it('keeps the last spot from someone else until it is released', async () => {
    const { signupId, slotA } = await makeSignup(1);
    // Only Sam is held, so Robin's refusal is the slot's, not the rule's.
    site.rule = async (_tx, { participant }) =>
      participant.email === sam.email ? { kind: 'hold' } : { kind: 'confirm' };

    // Both go for it at once: Robin queues behind Sam on the slot.
    let first: Awaited<ReturnType<typeof commitToSlot>> | undefined;
    let second: ReturnType<typeof commitToSlot> | undefined;
    const samFirst = db.transaction(async (tx) => {
      first = await commitToSlot(tx, slotA, sam);
      second = commitToSlot(db, slotA, robin);
      await untilServiceBlockedOn(db, tx, second);
    });
    await samFirst.finally(() => settle(second));

    if (!first?.ok) throw new Error(JSON.stringify(first));
    expect(first.value.held).toBe(true);
    expect(await second).toMatchObject({ ok: false, error: { code: 'capacity_full' } });

    expect(await releaseHeldCommitment(db, first.value.commitment.id)).toMatchObject({ ok: true });
    const third = await signUp(slotA, robin);
    expect(third).toMatchObject({ held: false, commitment: { status: 'confirmed' } });
    expect(await placesTaken(db, slotA)).toBe(1);
    expect(await eventsOf(signupId, 'commitment.attempt_failed')).toHaveLength(1);
  });

  it('goes by the last answer when the rule is asked twice', async () => {
    const { slotA, slotB } = await makeSignup();
    // Holds only someone it has seen before. Sam is new when both sign-ups
    // start, and has a row by the time the second one's goes in.
    site.rule = async (_tx, { participant }) =>
      participant.id === null ? { kind: 'confirm' } : { kind: 'hold' };

    let first: Awaited<ReturnType<typeof commitToSlot>> | undefined;
    let second: ReturnType<typeof commitToSlot> | undefined;
    const bySlotA = db.transaction(async (tx) => {
      first = await commitToSlot(tx, slotA, sam);
      second = commitToSlot(db, slotB, sam);
      await untilServiceBlockedOn(db, tx, second);
    });
    await bySlotA.finally(() => settle(second));

    expect(first).toMatchObject({ ok: true, value: { held: false } });
    expect(await second).toMatchObject({
      ok: true,
      value: { held: true, commitment: { status: 'tentative' } },
    });
  });

  it('is a conflict that says it is held when they sign up for the slot again', async () => {
    const { id, slotA } = await heldSignUp();

    const again = await commitToSlot(db, slotA, { ...sam, quantity: 2 });
    expect(again).toMatchObject({ ok: false, error: { code: 'conflict' } });
    if (!again.ok) expect(again.error.details).toEqual({ commitmentId: id, reason: 'held' });

    await confirmHeldCommitment(db, id);
    const onceFinal = await commitToSlot(db, slotA, { ...sam, quantity: 2 });
    expect(onceFinal).toMatchObject({ ok: false, error: { code: 'conflict' } });
    if (!onceFinal.ok) expect(onceFinal.error.details).toEqual({ commitmentId: id });
  });
});

describe('changing a held sign-up (db)', () => {
  it.each([
    ['more', 3],
    ['fewer', 1],
  ])('refuses %s spots, and changes nothing', async (_, quantity) => {
    const { id, editToken, signupId } = await heldSignUp({ quantity: 2 });

    const result = await updateOwnCommitment(db, id, editToken, {
      quantity,
      notes: 'Bringing tea',
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { reason: 'held' } },
    });
    expect(await rowOf(id)).toMatchObject({ status: 'tentative', quantity: 2, notes: '' });
    expect(
      await eventsOf(signupId, 'commitment.updated', 'commitment.attempt_failed'),
    ).toHaveLength(0);
  });

  it('changes the name and notes, with the quantity sent as it is', async () => {
    const { id, editToken } = await heldSignUp({ quantity: 2 });

    const result = await updateOwnCommitment(db, id, editToken, {
      name: 'Sam E.',
      notes: 'Bringing tea',
      quantity: 2,
    });

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await rowOf(id)).toMatchObject({
      status: 'tentative',
      name: 'Sam E.',
      notes: 'Bringing tea',
      quantity: 2,
    });
  });

  it('refuses a move, and leaves it held where it was', async () => {
    const { id, editToken, signupId, slotB } = await heldSignUp();

    expect(await updateOwnCommitment(db, id, editToken, { swapToSlotId: slotB })).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { reason: 'held' } },
    });

    expect(await rowOf(id)).toMatchObject({ status: 'tentative', cancelledAt: null });
    expect(await placesTaken(db, slotB)).toBe(0);
    expect(
      await eventsOf(signupId, 'commitment.swapped', 'commitment.attempt_failed'),
    ).toHaveLength(0);
  });

  it('allows both once it is confirmed, even by a site that confirms while a move waits', async () => {
    const { id, editToken, slotB } = await heldSignUp({ quantity: 2 });

    let move: ReturnType<typeof updateOwnCommitment> | undefined;
    const confirming = db.transaction(async (tx) => {
      expect(await confirmHeldCommitment(tx, id)).toEqual({ ok: true, value: { repeated: false } });
      move = updateOwnCommitment(db, id, editToken, { swapToSlotId: slotB, quantity: 3 });
      await untilServiceBlockedOn(db, tx, move);
    });
    await confirming.finally(() => settle(move));

    expect(await move).toMatchObject({
      ok: true,
      value: { slotId: slotB, quantity: 3, status: 'confirmed' },
    });
    expect((await rowOf(id)).status).toBe('cancelled');
  });

  it('lets the person cancel it and an organizer remove it, as any other', async () => {
    const own = await heldSignUp();
    expect(await cancelOwnCommitment(db, own.id, own.editToken)).toMatchObject({ ok: true });
    expect((await rowOf(own.id)).status).toBe('cancelled');
    expect(await eventsOf(own.signupId, 'commitment.cancelled')).toHaveLength(1);

    const other = await heldSignUp();
    expect(await removeCommitment(db, actor, other.id, other.signupId)).toMatchObject({ ok: true });
    expect((await rowOf(other.id)).status).toBe('cancelled');
    expect(await eventsOf(other.signupId, 'commitment.removed')).toHaveLength(1);
  });

  it('refuses a move to a slot where it would start held, and keeps the old spot', async () => {
    const { signupId, slotA, slotB } = await makeSignup();
    const { commitment, editToken } = await signUp(slotA);
    site.rule = holdEveryone;

    await expect(
      updateOwnCommitment(db, commitment.id, editToken, { swapToSlotId: slotB }),
    ).rejects.toMatchObject({
      serviceError: { code: 'conflict', details: { reason: 'would_be_held' } },
    });

    expect(await rowOf(commitment.id)).toMatchObject({ status: 'confirmed', slotId: slotA });
    expect(await placesTaken(db, slotB)).toBe(0);
    expect(await eventsOf(signupId, 'commitment.attempt_failed')).toEqual([
      {
        eventType: 'commitment.attempt_failed',
        actorId: commitment.participantId,
        actorType: 'participant',
        payload: { slotId: slotB, reason: 'would_be_held', requested: 1, source: 'move' },
      },
    ]);
  });
});

describe('confirmHeldCommitment (db)', () => {
  it('makes it final, once, and records that the site did', async () => {
    const { id, participantId, signupId, slotA } = await heldSignUp();

    expect(await confirmHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: false } });
    expect(await confirmHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: true } });

    expect(await rowOf(id)).toMatchObject({ status: 'confirmed', cancelledAt: null });
    expect(await eventsOf(signupId, 'commitment.confirmed', 'commitment.released')).toEqual([
      {
        eventType: 'commitment.confirmed',
        actorId: null,
        actorType: 'system',
        payload: { commitmentId: id, participantId, slotId: slotA },
      },
    ]);
  });

  it('asks neither capacity nor whether the signup has closed since', async () => {
    const { id, signupId } = await heldSignUp({ capacity: 1 });
    expect(await closeSignup(db, actor, signupId)).toMatchObject({ ok: true });

    expect(await confirmHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: false } });
    expect((await rowOf(id)).status).toBe('confirmed');
  });

  it('is a conflict with the status once it was cancelled', async () => {
    const { id, editToken, signupId } = await heldSignUp();
    await cancelOwnCommitment(db, id, editToken);

    expect(await confirmHeldCommitment(db, id)).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { status: 'cancelled' } },
    });
    expect((await rowOf(id)).status).toBe('cancelled');
    expect(await eventsOf(signupId, 'commitment.confirmed')).toHaveLength(0);
  });

  it('is not found when it is gone, or its signup is deleted', async () => {
    const { id, signupId } = await heldSignUp();
    expect(await deleteSignup(db, actor, signupId)).toMatchObject({ ok: true });

    for (const commitmentId of [id, makeId('com')]) {
      expect(await confirmHeldCommitment(db, commitmentId)).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      });
    }
    expect((await rowOf(id)).status).toBe('tentative');
  });
});

describe('releaseHeldCommitment (db)', () => {
  it('cancels it, once, and records that the site did', async () => {
    const { id, participantId, signupId, slotA } = await heldSignUp();

    expect(await releaseHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: false } });
    expect(await releaseHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: true } });

    expect(await rowOf(id)).toMatchObject({ status: 'cancelled', cancelledAt: expect.any(Date) });
    expect(await placesTaken(db, slotA)).toBe(0);
    expect(await eventsOf(signupId, 'commitment.confirmed', 'commitment.released')).toEqual([
      {
        eventType: 'commitment.released',
        actorId: null,
        actorType: 'system',
        payload: { commitmentId: id, participantId, slotId: slotA },
      },
    ]);
  });

  it('never releases one that was confirmed', async () => {
    const { id, signupId } = await heldSignUp();
    await confirmHeldCommitment(db, id);

    expect(await releaseHeldCommitment(db, id)).toMatchObject({
      ok: false,
      error: { code: 'conflict', details: { status: 'confirmed' } },
    });
    expect(await rowOf(id)).toMatchObject({ status: 'confirmed', cancelledAt: null });
    expect(await eventsOf(signupId, 'commitment.released')).toHaveLength(0);
  });

  it('still releases one whose signup was deleted', async () => {
    const { id, signupId } = await heldSignUp();
    expect(await deleteSignup(db, actor, signupId)).toMatchObject({ ok: true });

    expect(await releaseHeldCommitment(db, id)).toEqual({ ok: true, value: { repeated: false } });
    expect((await rowOf(id)).status).toBe('cancelled');
  });

  it('is not found once its slot was deleted, taking it along', async () => {
    const { id, slotA } = await heldSignUp();
    expect(await deleteSlot(db, actor, slotA, { force: true })).toMatchObject({ ok: true });

    expect(await releaseHeldCommitment(db, id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});

describe('what the pages read about a held sign-up (db)', () => {
  it('counts its spots as taken, and says how many are only held', async () => {
    const { signupId, slug, slotA, slotB, id } = await heldSignUp({ quantity: 2 });
    await signUp(slotA, robin);
    await signUp(slotB, robin);
    const ref = { id: signupId, workspaceId };

    expect(await spotsBySlot(db, ref)).toEqual({
      taken: { [slotA]: 3, [slotB]: 1 },
      held: { [slotA]: 2 },
    });
    expect(await committedBySlot(db, ref)).toEqual({ [slotA]: 3, [slotB]: 1 });
    expect(await getPublicSignup(db, slug)).toMatchObject({
      ok: true,
      value: { committedBySlot: { [slotA]: 3, [slotB]: 1 }, heldBySlot: { [slotA]: 2 } },
    });

    expect(await confirmHeldCommitment(db, id)).toMatchObject({ ok: true });
    expect(await spotsBySlot(db, ref)).toEqual({ taken: { [slotA]: 3, [slotB]: 1 }, held: {} });
  });

  it('leaves it out of the Responses tab’s count until it is final', async () => {
    const { signupId, slotA, id } = await heldSignUp();
    await signUp(slotA, robin);
    const ref = { id: signupId, workspaceId };
    expect(await countFinalCommitmentsForSignup(db, ref)).toBe(1);
    expect(await confirmHeldCommitment(db, id)).toMatchObject({ ok: true });
    expect(await countFinalCommitmentsForSignup(db, ref)).toBe(2);
  });

  it('tells one the site released from one the person cancelled', async () => {
    const released = await heldSignUp();
    expect(await releaseHeldCommitment(db, released.id)).toMatchObject({ ok: true });
    expect(await howCommitmentsEnded(db, { id: released.signupId, workspaceId })).toEqual(
      new Map([[released.id, 'released']]),
    );
    expect(await cancelledCommitmentState(db, await rowOf(released.id), 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: true,
      slot: 'open',
      slotName: '',
    });

    const cancelled = await heldSignUp();
    expect(await cancelOwnCommitment(db, cancelled.id, cancelled.editToken)).toMatchObject({
      ok: true,
    });
    expect(await howCommitmentsEnded(db, { id: cancelled.signupId, workspaceId })).toEqual(
      new Map(),
    );
    expect(await cancelledCommitmentState(db, await rowOf(cancelled.id), 'en')).toMatchObject({
      removed: false,
      released: false,
    });
  });
});

describe('ending a hold in more than one place (db)', () => {
  it.each([
    ['confirmed', confirmHeldCommitment, releaseHeldCommitment, 'commitment.confirmed'],
    ['cancelled', releaseHeldCommitment, confirmHeldCommitment, 'commitment.released'],
  ] as const)(
    'is %s when that gets there first, and the other says so',
    async (status, winner, loser, event) => {
      const { id, signupId } = await heldSignUp();

      let waiting: ReturnType<typeof loser> | undefined;
      const first = db.transaction(async (tx) => {
        expect(await winner(tx, id)).toEqual({ ok: true, value: { repeated: false } });
        waiting = loser(db, id);
        await untilServiceBlockedOn(db, tx, waiting);
      });
      await first.finally(() => settle(waiting));

      expect(await waiting).toMatchObject({
        ok: false,
        error: { code: 'conflict', details: { status } },
      });
      expect((await rowOf(id)).status).toBe(status);
      const ended = await eventsOf(signupId, 'commitment.confirmed', 'commitment.released');
      expect(ended.map((e) => e.eventType)).toEqual([event]);
    },
  );

  it('has one winner when both start together', async () => {
    const { id, signupId } = await heldSignUp();

    const results = await Promise.all([
      confirmHeldCommitment(db, id),
      releaseHeldCommitment(db, id),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const { status } = await rowOf(id);
    expect(results.find((r) => !r.ok)).toMatchObject({
      error: { code: 'conflict', details: { status } },
    });
    expect(await eventsOf(signupId, 'commitment.confirmed', 'commitment.released')).toHaveLength(1);
  });

  it('stands or falls with the site’s own transaction', async () => {
    const { id, signupId } = await heldSignUp();

    await expect(
      db.transaction(async (tx) => {
        expect(await confirmHeldCommitment(tx, id)).toMatchObject({ ok: true });
        throw new Error("the site's own row failed");
      }),
    ).rejects.toThrow("the site's own row failed");

    expect((await rowOf(id)).status).toBe('tentative');
    expect(await eventsOf(signupId, 'commitment.confirmed')).toHaveLength(0);
  });
});

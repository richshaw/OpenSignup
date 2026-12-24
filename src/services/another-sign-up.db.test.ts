import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import {
  cancelOwnCommitment,
  commitToSlot,
  getOwnCommitmentsForSignup,
  updateOwnCommitment,
} from '@/services/commitments';
import { confirmHeldCommitment } from '@/services/held-commitments';
import type { AnotherSignUp, AnotherSignUpRule, NewSignUpRule } from '@/services/site-rules';
import { createSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';

// The site's two rules, which each test sets, in place of vitest.db.setup.ts's nulls.
const site = vi.hoisted(() => ({
  another: null as AnotherSignUpRule | null,
  newSignUp: null as NewSignUpRule | null,
}));
vi.mock('@/site/another-sign-up', () => ({
  get anotherSignUp() {
    return site.another;
  },
}));
vi.mock('@/site/new-sign-up', () => ({
  get newSignUp() {
    return site.newSignUp;
  },
}));

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: `again-${workspaceId.slice(-8).toLowerCase()}@example.test`,
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: actor.email, name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `again-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Another sign-up test',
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
  site.another = null;
  site.newSignUp = null;
});

const sam = { name: 'Sam Example', email: 'sam@example.com', quantity: 1 };
const samAgain = { ...sam, another: true };

/** A published signup with two open slots of `capacity` spots. */
async function makeSignup({ capacity = 5, limit }: { capacity?: number; limit?: number } = {}) {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings: limit === undefined ? {} : { maxSpotsPerParticipant: limit },
  });
  if (!created.ok) throw new Error(created.error.message);
  const a = await addSlot(db, actor, created.value.id, { values: {}, capacity });
  const b = await addSlot(db, actor, created.value.id, { values: {}, capacity });
  if (!a.ok || !b.ok) throw new Error('addSlot failed');
  const published = await publishSignup(db, actor, created.value.id);
  if (!published.ok) throw new Error(published.error.message);
  return { signupId: created.value.id, slotA: a.value.id, slotB: b.value.id };
}

/** Signs `who` up to the slot and gives what came back, which has to be a sign-up. */
async function signUp(slotId: string, who: Record<string, unknown> = sam) {
  const result = await commitToSlot(db, slotId, who);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** Signs `who` up to the slot and gives the refusal, which it has to be. */
async function refusal(slotId: string, who: Record<string, unknown>) {
  const result = await commitToSlot(db, slotId, who);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

/** The slot's sign-ups that aren't cancelled, oldest first. */
const activeOn = (slotId: string) =>
  db
    .select()
    .from(commitments)
    .where(and(eq(commitments.slotId, slotId), eq(commitments.status, 'confirmed')))
    .orderBy(asc(commitments.position));

/** A rule that says `answer`, and keeps what it was told. */
function answering(answer: boolean) {
  const asked: AnotherSignUp[] = [];
  site.another = async (_tx, about) => {
    asked.push(about);
    return answer;
  };
  return asked;
}

describe('another sign-up by one person on one slot (db)', () => {
  it("is refused when the request doesn't ask for it, whatever the site allows", async () => {
    const asked = answering(true);
    const { slotA } = await makeSignup();
    const first = await signUp(slotA);

    const error = await refusal(slotA, sam);

    expect(error).toMatchObject({
      code: 'conflict',
      details: { commitmentId: first.commitment.id },
    });
    expect(error.details).not.toHaveProperty('reason');
    expect(asked).toHaveLength(0);
    expect(await activeOn(slotA)).toHaveLength(1);
  });

  it('is refused just the same when it asks and the site has no rule, or its rule says no', async () => {
    const { slotA } = await makeSignup();
    await signUp(slotA);
    const today = await refusal(slotA, sam);

    expect(await refusal(slotA, samAgain)).toEqual(today);
    const asked = answering(false);
    expect(await refusal(slotA, samAgain)).toEqual(today);
    expect(asked).toHaveLength(1);
    expect(await activeOn(slotA)).toHaveLength(1);
  });

  it('is made when the request asks and the site allows it, for the same person', async () => {
    const asked = answering(true);
    const { signupId, slotA } = await makeSignup();
    const first = await signUp(slotA);
    const second = await signUp(slotA, { ...samAgain, quantity: 2 });

    expect(second.repeated).toBe(false);
    expect(second.commitment.id).not.toBe(first.commitment.id);
    expect(second.commitment.participantId).toBe(first.commitment.participantId);
    expect((await activeOn(slotA)).map((c) => c.quantity)).toEqual([1, 2]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.signup.id).toBe(signupId);
    expect(asked[0]!.slot.id).toBe(slotA);
    expect(asked[0]!.existing.map((c) => c.id)).toEqual([first.commitment.id]);

    // The next one is told of both, oldest first.
    await signUp(slotA, samAgain);
    expect(asked[1]!.existing.map((c) => c.id)).toEqual([
      first.commitment.id,
      second.commitment.id,
    ]);
  });

  it("doesn't ask the rule about someone with no sign-up on the slot now", async () => {
    const asked = answering(false);
    const { slotA, slotB } = await makeSignup();
    await signUp(slotB);
    const cancelled = await signUp(slotA);
    await cancelOwnCommitment(db, cancelled.commitment.id, cancelled.editToken);

    await signUp(slotA, samAgain);
    expect(asked).toHaveLength(0);
  });

  it('is refused as held, without asking the rule, while any of theirs on the slot is held', async () => {
    const asked = answering(true);
    const { slotA } = await makeSignup();
    site.newSignUp = async () => ({ kind: 'hold' });
    const held = await signUp(slotA);
    site.newSignUp = null;

    expect(await refusal(slotA, samAgain)).toMatchObject({
      code: 'conflict',
      details: { reason: 'held', commitmentId: held.commitment.id },
    });
    expect(asked).toHaveLength(0);

    // Once it's final another can be made, and held in its turn: then the
    // first being final doesn't hide it.
    await confirmHeldCommitment(db, held.commitment.id);
    site.newSignUp = async () => ({ kind: 'hold' });
    const second = await signUp(slotA, samAgain);
    expect(second.held).toBe(true);
    expect(asked).toHaveLength(1);
    expect(await refusal(slotA, samAgain)).toMatchObject({
      details: { reason: 'held', commitmentId: second.commitment.id },
    });
    expect(asked).toHaveLength(1);
  });

  it('counts both against the slot’s capacity', async () => {
    answering(true);
    const { slotA } = await makeSignup({ capacity: 3 });
    await signUp(slotA, { ...sam, quantity: 2 });

    expect(await refusal(slotA, { ...samAgain, quantity: 2 })).toMatchObject({
      code: 'capacity_full',
      details: { remaining: 1, requested: 2 },
    });
    await signUp(slotA, samAgain);
    expect(await refusal(slotA, samAgain)).toMatchObject({ code: 'capacity_full' });
  });

  it('counts both against the limit on one person’s spots', async () => {
    answering(true);
    const { slotA } = await makeSignup({ limit: 2 });
    await signUp(slotA);

    expect(await refusal(slotA, { ...samAgain, quantity: 2 })).toMatchObject({
      code: 'conflict',
      details: { reason: 'spots_per_participant', limit: 2, remaining: 1 },
    });
    await signUp(slotA, samAgain);
    expect(await refusal(slotA, samAgain)).toMatchObject({
      details: { reason: 'spots_per_participant', remaining: 0 },
    });
  });

  it('still has to pass the site’s rule for new sign-ups', async () => {
    answering(true);
    const { slotA } = await makeSignup();
    await signUp(slotA);
    site.newSignUp = async () => ({
      kind: 'refuse',
      reason: 'site.members_only',
      message: 'only members can sign up',
    });
    expect(await refusal(slotA, samAgain)).toMatchObject({
      details: { reason: 'site.members_only' },
    });
  });

  it('makes one when sent again with the same key, and gives that one back', async () => {
    answering(true);
    const { slotA } = await makeSignup();
    const firstKey = 'a'.repeat(16);
    const first = await signUp(slotA, { ...sam, idempotencyKey: firstKey });
    // The same key, but asking for another: a different request.
    const second = await signUp(slotA, { ...samAgain, idempotencyKey: firstKey });
    expect(second.commitment.id).not.toBe(first.commitment.id);

    const retried = await signUp(slotA, { ...samAgain, idempotencyKey: firstKey });
    expect(retried).toMatchObject({ repeated: true, commitment: { id: second.commitment.id } });
    const firstRetried = await signUp(slotA, { ...sam, idempotencyKey: firstKey });
    expect(firstRetried.commitment.id).toBe(first.commitment.id);
    expect(await activeOn(slotA)).toHaveLength(2);
  });

  it('is never made by a move onto a slot they already have', async () => {
    const asked = answering(true);
    const { slotA, slotB } = await makeSignup();
    await signUp(slotA);
    const onB = await signUp(slotB);
    await expect(
      updateOwnCommitment(db, onB.commitment.id, onB.editToken, { swapToSlotId: slotA }),
    ).rejects.toThrow('you already committed to this slot');
    expect(asked).toHaveLength(0);
    expect(await activeOn(slotB)).toHaveLength(1);
  });

  it('can be read, changed and cancelled apart from the first', async () => {
    answering(true);
    const { signupId, slotA } = await makeSignup();
    const first = await signUp(slotA);
    const second = await signUp(slotA, { ...samAgain, name: 'Robin Example' });
    const remembered = [second, first].map((s) => ({
      commitmentId: s.commitment.id,
      token: s.editToken,
    }));

    // Oldest first, each under the name it was made with.
    expect(await getOwnCommitmentsForSignup(db, signupId, remembered)).toMatchObject([
      {
        id: first.commitment.id,
        participantName: 'Sam Example',
        participantEmail: 'sam@example.com',
      },
      {
        id: second.commitment.id,
        participantName: 'Robin Example',
        participantEmail: 'sam@example.com',
      },
    ]);

    const changed = await updateOwnCommitment(db, first.commitment.id, first.editToken, {
      quantity: 3,
    });
    expect(changed.ok).toBe(true);
    expect((await activeOn(slotA)).map((c) => c.quantity)).toEqual([3, 1]);

    const cancelled = await cancelOwnCommitment(db, second.commitment.id, second.editToken);
    expect(cancelled.ok).toBe(true);
    expect((await activeOn(slotA)).map((c) => c.id)).toEqual([first.commitment.id]);
    expect(await getOwnCommitmentsForSignup(db, signupId, remembered)).toHaveLength(1);
  });
});

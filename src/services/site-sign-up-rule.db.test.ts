import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { participants } from '@/db/schema/participants';
import { workspaces } from '@/db/schema/workspaces';
import { httpStatusFor } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot, updateOwnCommitment } from '@/services/commitments';
import type { NewSignUp, NewSignUpRule } from '@/services/site-rules';
import { createSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';

// The site's rule, which each test sets: `src/site/new-sign-up.ts` is null here.
const site = vi.hoisted(() => ({ rule: null as NewSignUpRule | null }));
vi.mock('@/site/new-sign-up', () => ({
  get newSignUp() {
    return site.rule;
  },
}));

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: 'pat@example.com',
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: 'pat@example.com', name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `site-rule-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Site rule test',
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

/** A published signup with two open slots of 5 spots. */
async function makeSignup() {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  const a = await addSlot(db, actor, created.value.id, { values: {}, capacity: 5 });
  const b = await addSlot(db, actor, created.value.id, { values: {}, capacity: 5 });
  if (!a.ok || !b.ok) throw new Error('addSlot failed');
  const published = await publishSignup(db, actor, created.value.id);
  if (!published.ok) throw new Error(published.error.message);
  return { signupId: created.value.id, slotA: a.value.id, slotB: b.value.id };
}

/** A rule that refuses everyone as not on the member list, and keeps what it was told. */
function refusing() {
  const seen: NewSignUp[] = [];
  site.rule = async (_tx, signUp) => {
    seen.push(signUp);
    return {
      kind: 'refuse',
      reason: 'site.members_only',
      message: 'only members can sign up',
      values: { club: 'Chess club' },
    };
  };
  return seen;
}

const failedAttempts = (signupId: string) =>
  db
    .select({ payload: activity.payload, actorType: activity.actorType })
    .from(activity)
    .where(
      and(eq(activity.signupId, signupId), eq(activity.eventType, 'commitment.attempt_failed')),
    );

describe("a site's rule for new sign-ups (db)", () => {
  it('refuses a sign-up with a 409 that carries its reason and values, and writes only the attempt', async () => {
    const { signupId, slotA } = await makeSignup();
    const seen = refusing();

    const result = await commitToSlot(db, slotA, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 2,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({
      code: 'conflict',
      message: 'only members can sign up',
      details: { reason: 'site.members_only', values: { club: 'Chess club' } },
    });
    expect(httpStatusFor(result.error.code)).toBe(409);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      quantity: 2,
      participant: { id: null, name: 'Sam Example', email: 'sam@example.com' },
      from: null,
    });
    expect(seen[0]!.slot.id).toBe(slotA);
    expect(seen[0]!.signup.id).toBe(signupId);

    expect(
      await db.select().from(commitments).where(eq(commitments.signupId, signupId)),
    ).toHaveLength(0);
    expect(
      await db.select().from(participants).where(eq(participants.signupId, signupId)),
    ).toHaveLength(0);
    expect(await failedAttempts(signupId)).toEqual([
      {
        actorType: 'system',
        payload: { slotId: slotA, reason: 'site.members_only', requested: 2 },
      },
    ]);
  });

  it('makes the sign-up when the rule confirms it', async () => {
    const { signupId, slotA } = await makeSignup();
    const rule = vi.fn<NewSignUpRule>(async () => ({ kind: 'confirm' }));
    site.rule = rule;

    const result = await commitToSlot(db, slotA, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
    });

    expect(result.ok).toBe(true);
    expect(rule).toHaveBeenCalledTimes(1);
    expect(await failedAttempts(signupId)).toHaveLength(0);
  });

  it('is asked after our own checks, so a full slot is refused as full', async () => {
    const { slotA } = await makeSignup();
    const seen = refusing();

    const result = await commitToSlot(db, slotA, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 6,
    });

    expect(!result.ok && result.error.code).toBe('capacity_full');
    expect(seen).toHaveLength(0);
  });

  it("isn't asked about a retry its idempotency key finds", async () => {
    const { slotA } = await makeSignup();
    const input = {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
      idempotencyKey: 'site-rule-retry-key-0001',
    };
    const first = await commitToSlot(db, slotA, input);
    expect(first.ok).toBe(true);
    const seen = refusing();

    const again = await commitToSlot(db, slotA, input);

    expect(again.ok && again.value.repeated).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('refuses a move and leaves the old sign-up in place', async () => {
    const { signupId, slotA, slotB } = await makeSignup();
    const first = await commitToSlot(db, slotA, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
    });
    if (!first.ok) throw new Error(first.error.message);
    const { commitment, editToken } = first.value;
    const seen = refusing();

    await expect(
      updateOwnCommitment(db, commitment.id, editToken, { swapToSlotId: slotB }),
    ).rejects.toMatchObject({
      serviceError: { code: 'conflict', details: { reason: 'site.members_only' } },
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      quantity: 1,
      participant: { name: 'Sam Example', email: 'sam@example.com' },
      from: commitment.id,
    });
    expect(seen[0]!.participant.id).toMatch(/^par_/);

    const rows = await db
      .select({ id: commitments.id, slotId: commitments.slotId, status: commitments.status })
      .from(commitments)
      .where(eq(commitments.signupId, signupId));
    expect(rows).toEqual([{ id: commitment.id, slotId: slotA, status: 'confirmed' }]);
    expect(await failedAttempts(signupId)).toEqual([
      {
        actorType: 'participant',
        payload: { slotId: slotB, reason: 'site.members_only', requested: 1, source: 'move' },
      },
    ]);
  });

  it("throws on a refusal whose reason isn't site. and a name", async () => {
    const { signupId, slotA } = await makeSignup();
    site.rule = async () => ({
      kind: 'refuse',
      reason: 'site.not a name',
      message: 'no',
    });

    await expect(
      commitToSlot(db, slotA, { name: 'Sam Example', email: 'sam@example.com', quantity: 1 }),
    ).rejects.toThrow(/site\.members_only/);
    expect(
      await db.select().from(commitments).where(eq(commitments.signupId, signupId)),
    ).toHaveLength(0);
  });
});

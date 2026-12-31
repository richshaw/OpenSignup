import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { getDb, SESSION_SETTINGS, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { participants } from '@/db/schema/participants';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getEnv } from '@/lib/env';
import { ServiceException } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import { QUANTITY_MAX } from '@/lib/participant-limits';
import type { Actor } from '@/lib/policy';
import { formatSlotDate } from '@/lib/slot-label';
import { PUBLIC_COMMITMENT_FIELDS } from '@/lib/public-commitment';
import { editTokenFor } from '@/lib/token';
import { getTestTranslator } from '@/i18n/testing/translator';
import { responsesCsv } from '@/lib/responses-csv';
import type { StoredSignupSettings } from '@/schemas/signups';
import {
  cancelledCommitmentState,
  cancelOwnCommitment,
  committedBySlot,
  commitToSlot,
  countFinalCommitmentsForSignup,
  editLimitsForCommitment,
  getOwnCommitment,
  getOwnCommitmentsForSignup,
  howCommitmentsEnded,
  listCommitmentsForSignup,
  removeCommitment,
  updateOwnCommitment,
  type CommitResult,
} from '@/services/commitments';
import {
  archiveSignup,
  closeSignup,
  createSignup,
  deleteSignup,
  publishSignup,
  updateSignup,
} from '@/services/signups';
import { addSlot, deleteSlot, listSlotsForSignup, updateSlot } from '@/services/slots';
import { listFieldsForSignup } from '@/services/slot-fields';
import { settle, untilServiceBlockedOn } from '@/services/testing/locks';
import { removeParticipantEmail } from '@/services/testing/participants';
import { signupRef } from '@/services/testing/signup-ref';

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  actor: Actor;
}

async function setupWorkspace(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const memberId = makeId('mem');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Test Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Test Workspace',
      type: 'personal',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values({
      id: memberId,
      workspaceId,
      organizerId,
      role: 'owner',
      status: 'active',
    });
  });

  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };

  return { db, workspaceId, organizerId, actor };
}

async function teardownWorkspace(db: Db, workspaceId: string, organizerId: string): Promise<void> {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
}

async function makeOpenSignupWithSlot(
  fx: Fixture,
  title: string,
  settings: { requireEmail?: boolean } = {},
) {
  const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
    title,
    description: '',
    tags: [],
    visibility: 'unlisted' as const,
    settings,
  });
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);

  const slot = await addSlot(fx.db, fx.actor, created.value.id, {
    values: {},
    capacity: 5,
  });
  if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);

  const pub = await publishSignup(fx.db, fx.actor, created.value.id);
  if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);

  return { signupId: created.value.id, slotId: slot.value.id };
}

describe('commitToSlot (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('returns signupSlug matching the signup slug', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Slug test signup');
    const [signupRow] = await fx.db
      .select({ slug: signups.slug })
      .from(signups)
      .where(eq(signups.id, signupId))
      .limit(1);
    if (!signupRow) throw new Error('signup not found');

    const result = await commitToSlot(fx.db, slotId, {
      name: 'Slug Tester',
      email: 'slugtester@example.test',
      quantity: 1,
    });
    if (!result.ok) throw new Error(`commitToSlot failed: ${result.error.message}`);
    expect(result.value.signupSlug).toBe(signupRow.slug);
  });
});

describe('updateOwnCommitment swap (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('rejects a swap whose target slot is in a different signup', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup A');
    const b = await makeOpenSignupWithSlot(fx, 'Signup B');

    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Alice',
      email: 'alice@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const original = committed.value.commitment;
    const editToken = committed.value.editToken;

    const r = await updateOwnCommitment(fx.db, original.id, editToken, {
      swapToSlotId: b.slotId,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('forbidden');

    // Original commitment in signup A is still confirmed (transaction rolled back).
    const stillThere = await fx.db
      .select()
      .from(commitments)
      .where(eq(commitments.id, original.id))
      .limit(1);
    expect(stillThere[0]?.status).toBe('confirmed');

    // No commitment row was created in signup B.
    const inB = await fx.db.select().from(commitments).where(eq(commitments.signupId, b.signupId));
    expect(inB.length).toBe(0);
  });

  it('allows a swap to another slot within the same signup', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup C');
    const second = await addSlot(fx.db, fx.actor, a.signupId, {
      values: {},
      capacity: 5,
    });
    if (!second.ok) throw new Error(`second addSlot failed: ${second.error.message}`);

    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Bob',
      email: 'bob@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const original = committed.value.commitment;
    const editToken = committed.value.editToken;

    const r = await updateOwnCommitment(fx.db, original.id, editToken, {
      swapToSlotId: second.value.id,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.slotId).toBe(second.value.id);
    expect(r.value.signupId).toBe(a.signupId);

    // Original is now cancelled; new commitment is on the second slot.
    const originalRow = await fx.db
      .select()
      .from(commitments)
      .where(eq(commitments.id, original.id))
      .limit(1);
    expect(originalRow[0]?.status).toBe('cancelled');

    const onSecond = await fx.db
      .select()
      .from(commitments)
      .where(and(eq(commitments.slotId, second.value.id), eq(commitments.status, 'confirmed')));
    expect(onSecond.length).toBe(1);
  });

  // The move commits the participant it already has rather than looking them
  // up again by email, so it must not depend on the email being there.
  it('keeps the same participant when it moves them to another slot', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup G');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Gil',
      email: 'gil@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { participantId } = mine.value.commitment;

    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      swapToSlotId: second.value.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value.participantId).toBe(participantId);

    const people = await fx.db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.signupId, a.signupId));
    expect(people).toEqual([{ id: participantId }]);

    const events = await fx.db
      .select({ eventType: activity.eventType, actorId: activity.actorId })
      .from(activity)
      .where(eq(activity.signupId, a.signupId));
    expect(events.filter((e) => e.eventType === 'participant.created')).toHaveLength(1);
    expect(events.find((e) => e.eventType === 'commitment.swapped')?.actorId).toBe(participantId);
  });

  it('moves the participant it has, not one found by email', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup M');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Mo',
      email: 'mo@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { participantId } = mine.value.commitment;
    // No lookup by the participant's email finds them now. A move that looked
    // them up again would add a second participant for the same person.
    await fx.db
      .update(participants)
      .set({ emailLower: 'no-lookup-matches-this' })
      .where(eq(participants.id, participantId));

    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      swapToSlotId: second.value.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value.participantId).toBe(participantId);

    const people = await fx.db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.signupId, a.signupId));
    expect(people).toEqual([{ id: participantId }]);
  });

  it('carries the quantity and notes as they are when the move locks the commitment', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup N');
    const target = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 2 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Ned',
      email: 'ned@example.test',
      notes: 'first tab',
      quantity: 3,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    let moving: ReturnType<typeof updateOwnCommitment> | undefined;
    // Another tab lowers the quantity to 1 and changes the notes, landing
    // after the move's pre-flight read saw 3. Three places would not fit the
    // target slot; the one Ned holds now does.
    const held = fx.db.transaction(async (tx) => {
      await tx
        .update(commitments)
        .set({ quantity: 1, notes: 'second tab' })
        .where(eq(commitments.id, mine.value.commitment.id));
      moving = updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: target.value.id,
      });
      await untilServiceBlockedOn(fx.db, tx, moving);
    });
    await held.finally(() => settle(moving));

    const r = await moving!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ slotId: target.value.id, quantity: 1, notes: 'second tab' });
  });

  it('leaves the name alone when the move sends none, even one changed since it was read', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup O');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Oz',
      email: 'oz@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { participantId } = mine.value.commitment;
    const longAgo = new Date('2020-01-01T00:00:00Z');
    await fx.db
      .update(participants)
      .set({ lastSeenAt: longAgo })
      .where(eq(participants.id, participantId));

    let moving: ReturnType<typeof updateOwnCommitment> | undefined;
    // A rename lands after the move's pre-flight read saw "Oz", and the move
    // waits for it on the participant row.
    const held = fx.db.transaction(async (tx) => {
      await tx
        .update(participants)
        .set({ name: 'Oz Renamed' })
        .where(eq(participants.id, participantId));
      moving = updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: second.value.id,
      });
      await untilServiceBlockedOn(fx.db, tx, moving);
    });
    await held.finally(() => settle(moving));

    const r = await moving!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [p] = await fx.db
      .select({ name: participants.name, lastSeenAt: participants.lastSeenAt })
      .from(participants)
      .where(eq(participants.id, participantId));
    expect(p?.name).toBe('Oz Renamed');
    expect(p?.lastSeenAt.getTime()).toBeGreaterThan(longAgo.getTime());
  });

  // A commitment's participant is always in its signup, so this takes a row
  // that should never exist: nothing about it may be written.
  it('refuses to move a participant who belongs to another signup', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup P');
    const b = await makeOpenSignupWithSlot(fx, 'Signup Q');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const elsewhere = await commitToSlot(fx.db, b.slotId, {
      name: 'Quinn',
      email: 'quinn@example.test',
      quantity: 1,
    });
    if (!elsewhere.ok) throw new Error(`commitToSlot failed: ${elsewhere.error.message}`);
    const outsider = elsewhere.value.commitment.participantId;
    const longAgo = new Date('2020-01-01T00:00:00Z');
    await fx.db
      .update(participants)
      .set({ lastSeenAt: longAgo })
      .where(eq(participants.id, outsider));
    await fx.db
      .update(commitments)
      .set({ participantId: outsider })
      .where(eq(commitments.id, mine.value.commitment.id));

    await expect(
      updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: second.value.id,
        name: 'Changed',
      }),
    ).rejects.toMatchObject({ serviceError: { code: 'forbidden' } });

    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, mine.value.commitment.id));
    expect(row?.status).toBe('confirmed');
    const onSecond = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.slotId, second.value.id));
    expect(onSecond).toEqual([]);
    const [p] = await fx.db
      .select({ name: participants.name, lastSeenAt: participants.lastSeenAt })
      .from(participants)
      .where(eq(participants.id, outsider));
    expect(p).toEqual({ name: 'Quinn', lastSeenAt: longAgo });
  });

  it('renames the participant when a move also changes the name', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup H');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Hal',
      email: 'hal@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { participantId } = mine.value.commitment;
    const longAgo = new Date('2020-01-01T00:00:00Z');
    await fx.db
      .update(participants)
      .set({ lastSeenAt: longAgo })
      .where(eq(participants.id, participantId));

    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      swapToSlotId: second.value.id,
      name: 'Hal Example',
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const [p] = await fx.db
      .select({ name: participants.name, lastSeenAt: participants.lastSeenAt })
      .from(participants)
      .where(eq(participants.id, participantId));
    expect(p?.name).toBe('Hal Example');
    expect(p?.lastSeenAt.getTime()).toBeGreaterThan(longAgo.getTime());
  });

  it('refuses a move whose new name is blank, and changes nothing', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup K');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Kit',
      email: 'kit@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    // Returned, not thrown: it is refused before the move writes anything.
    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      swapToSlotId: second.value.id,
      name: '   ',
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid_input', field: 'name' } });

    const [row] = await fx.db
      .select({ status: commitments.status, name: participants.name })
      .from(commitments)
      .innerJoin(participants, eq(participants.id, commitments.participantId))
      .where(eq(commitments.id, mine.value.commitment.id));
    expect(row).toEqual({ status: 'confirmed', name: 'Kit' });
    const onSecond = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.slotId, second.value.id));
    expect(onSecond).toEqual([]);
  });

  it('refuses a name of only spaces on sign-up and on edit', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup Blank');
    const blank = await commitToSlot(fx.db, a.slotId, {
      name: '   ',
      email: 'mo@example.test',
      quantity: 1,
    });
    expect(blank.ok).toBe(false);
    if (blank.ok) return;
    expect(blank.error).toMatchObject({
      code: 'invalid_input',
      field: 'name',
      details: { reason: 'name_required' },
    });

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Mo',
      email: 'mo@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const edit = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      name: '   ',
    });
    expect(edit.ok).toBe(false);
    if (edit.ok) return;
    expect(edit.error).toMatchObject({
      code: 'invalid_input',
      field: 'name',
      details: { reason: 'name_required' },
    });

    const [p] = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.id, mine.value.commitment.participantId));
    expect(p?.name).toBe('Mo');
  });

  // Signing up used to store a name of spaces blank, so such rows exist. A
  // move that sends no name must not check that stored one again.
  it('moves someone whose stored name is blank when the move sends no name', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup L');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Lou',
      email: 'lou@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { participantId } = mine.value.commitment;
    await fx.db.update(participants).set({ name: '' }).where(eq(participants.id, participantId));

    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      swapToSlotId: second.value.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const [p] = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.id, participantId));
    expect(p?.name).toBe('');
  });

  it('refuses to move someone to a slot they already hold', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup I');
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const person = { name: 'Ivy', email: 'ivy@example.test', quantity: 1 };
    const first = await commitToSlot(fx.db, a.slotId, person);
    if (!first.ok) throw new Error(`commitToSlot failed: ${first.error.message}`);
    const held = await commitToSlot(fx.db, second.value.id, person);
    if (!held.ok) throw new Error(`commitToSlot failed: ${held.error.message}`);

    await expect(
      updateOwnCommitment(fx.db, first.value.commitment.id, first.value.editToken, {
        swapToSlotId: second.value.id,
      }),
    ).rejects.toMatchObject({
      serviceError: { code: 'conflict', details: { commitmentId: held.value.commitment.id } },
    });

    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, first.value.commitment.id));
    expect(row?.status).toBe('confirmed');
  });

  it('refuses to move someone to a closed slot', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup J');
    const shut = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!shut.ok) throw new Error(`addSlot failed: ${shut.error.message}`);
    const closed = await updateSlot(fx.db, fx.actor, shut.value.id, { status: 'closed' });
    if (!closed.ok) throw new Error(`updateSlot failed: ${closed.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Jo',
      email: 'jo@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    await expect(
      updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: shut.value.id,
      }),
    ).rejects.toMatchObject({ serviceError: { code: 'closed' } });

    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, mine.value.commitment.id));
    expect(row?.status).toBe('confirmed');
  });

  it('surfaces the structured error (not a generic 500) when the target slot is full', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup D');
    const full = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!full.ok) throw new Error(`addSlot failed: ${full.error.message}`);

    // Fill the target slot with someone else's commitment.
    const filler = await commitToSlot(fx.db, full.value.id, {
      name: 'Filler',
      email: 'filler@example.test',
      quantity: 1,
    });
    if (!filler.ok) throw new Error(`commitToSlot failed: ${filler.error.message}`);

    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Dana',
      email: 'dana@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    // A failed inner commit inside the swap transaction must short-circuit via
    // ServiceException so the route handler returns capacity_full, not internal.
    await expect(
      updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: full.value.id,
      }),
    ).rejects.toMatchObject({ serviceError: { code: 'capacity_full' } });

    // Rolled back: the original commitment is still active on its slot.
    const originalRow = await fx.db
      .select({ status: commitments.status, slotId: commitments.slotId })
      .from(commitments)
      .where(eq(commitments.id, mine.value.commitment.id))
      .limit(1);
    expect(originalRow[0]?.status).toBe('confirmed');
    expect(originalRow[0]?.slotId).toBe(a.slotId);
  });

  it('refuses to edit a cancelled commitment', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup E');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Eli',
      email: 'eli@example.test',
      notes: 'original',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    const cancelled = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(cancelled.ok).toBe(true);

    // The edit token still verifies, so only the status guard stops this.
    // The details say why, for the edit page to tell a participant.
    const r = await updateOwnCommitment(fx.db, commitment.id, editToken, { notes: 'changed' });
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected a conflict');
    expect(r.error.code).toBe('conflict');
    expect(r.error.details).toEqual({ status: 'cancelled' });

    // A move is refused the same way.
    const second = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);
    const moved = await updateOwnCommitment(fx.db, commitment.id, editToken, {
      swapToSlotId: second.value.id,
    });
    expect(moved.ok).toBe(false);
    if (moved.ok) throw new Error('expected a conflict');
    expect(moved.error.code).toBe('conflict');
    expect(moved.error.details).toEqual({ status: 'cancelled' });

    const row = await fx.db
      .select({ notes: commitments.notes })
      .from(commitments)
      .where(eq(commitments.id, commitment.id))
      .limit(1);
    expect(row[0]?.notes).toBe('original');
  });

  it('reports conflict, not capacity_full, when a cancelled commitment asks for more', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Signup F');
    const slot = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 2 });
    if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);

    const mine = await commitToSlot(fx.db, slot.value.id, {
      name: 'Fay',
      email: 'fay@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    const cancelled = await cancelOwnCommitment(
      fx.db,
      mine.value.commitment.id,
      mine.value.editToken,
    );
    expect(cancelled.ok).toBe(true);

    // Someone else takes the whole slot, so a quantity increase would trip the
    // capacity guard if it ran before the status check.
    const filler = await commitToSlot(fx.db, slot.value.id, {
      name: 'Filler',
      email: 'filler-f@example.test',
      quantity: 2,
    });
    if (!filler.ok) throw new Error(`commitToSlot failed: ${filler.error.message}`);

    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      quantity: 2,
    });
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected a conflict');
    expect(r.error.code).toBe('conflict');

    // A terminal commitment must not leave an attempt_failed row behind.
    const events = await fx.db
      .select()
      .from(activity)
      .where(
        and(eq(activity.signupId, a.signupId), eq(activity.eventType, 'commitment.attempt_failed')),
      );
    expect(events.length).toBe(0);
  });
});

describe('updateOwnCommitment quantity edit under concurrency (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('does not deadlock with the slot being deleted while it raises the quantity', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Edit during slot delete');
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Gus',
      email: 'gus@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    let editing: ReturnType<typeof updateOwnCommitment> | undefined;
    // What deleteSlot does, held open between its two steps: it locks the slot,
    // and only then deletes it, which cascades to the commitment. An edit that
    // locked the commitment first and then queued for the slot would close the
    // cycle, and Postgres would fail one of the two.
    const held = fx.db.transaction(async (tx) => {
      await tx.select().from(slots).where(eq(slots.id, a.slotId)).for('update');
      editing = updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        quantity: 3,
      });
      await untilServiceBlockedOn(fx.db, tx, editing);
      const deleted = await deleteSlot(tx as unknown as Db, fx.actor, a.slotId, { force: true });
      expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    });
    await held.finally(() => settle(editing));

    const r = await editing!;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  it('checks capacity against the quantity as it is now, not as the pre-flight read saw it', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Edit after a stale read');
    const slot = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 4 });
    if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);
    const mine = await commitToSlot(fx.db, slot.value.id, {
      name: 'Hana',
      email: 'hana@example.test',
      quantity: 3,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const other = await commitToSlot(fx.db, slot.value.id, {
      name: 'Ivo',
      email: 'ivo@example.test',
      quantity: 1,
    });
    if (!other.ok) throw new Error(`commitToSlot failed: ${other.error.message}`);

    let editing: ReturnType<typeof updateOwnCommitment> | undefined;
    // Hana drops to 1 in another tab and Ivo takes the two places that frees,
    // landing after this edit's pre-flight read saw 3. Asking for 2 is then an
    // increase on a full slot, though it looked like a decrease from 3.
    const held = fx.db.transaction(async (tx) => {
      await tx
        .update(commitments)
        .set({ quantity: 1 })
        .where(eq(commitments.id, mine.value.commitment.id));
      await tx
        .update(commitments)
        .set({ quantity: 3 })
        .where(eq(commitments.id, other.value.commitment.id));
      editing = updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        quantity: 2,
      });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));

    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('capacity_full');

    const [booked] = await fx.db
      .select({ places: sql<number>`coalesce(sum(${commitments.quantity}), 0)::int` })
      .from(commitments)
      .where(and(eq(commitments.slotId, slot.value.id), eq(commitments.status, 'confirmed')));
    expect(booked?.places).toBe(4);
  });
});

// A slot takes no more places once the organizer closes or archives its
// signup or closes the slot, or the signup's closesAt or the lockout before the
// slot comes. Signing up already checked all of that; raising a quantity
// through an edit link did not. Lowering it, fixing a name or notes, and
// cancelling only give places back or correct details, so they still work.
describe('updateOwnCommitment on a slot that takes no more places (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  async function succeeds(r: Promise<{ ok: boolean }>) {
    const done = await r;
    expect(done.ok, JSON.stringify(done)).toBe(true);
  }

  type Shut = (fx: Fixture, s: { signupId: string; slotId: string }) => Promise<void>;
  const SHUT: Array<[string, Shut, { reason: string; detail: string }]> = [
    [
      'closed',
      (fx, s) => succeeds(closeSignup(fx.db, fx.actor, s.signupId)),
      { reason: 'closed', detail: 'signup_closed' },
    ],
    [
      'archived',
      (fx, s) => succeeds(archiveSignup(fx.db, fx.actor, s.signupId)),
      { reason: 'closed', detail: 'signup_archived' },
    ],
    [
      'past its closesAt',
      (fx, s) =>
        succeeds(
          updateSignup(fx.db, fx.actor, s.signupId, {
            closesAt: new Date(Date.now() - 60_000).toISOString(),
          }),
        ),
      { reason: 'over_window', detail: 'closes_at_elapsed' },
    ],
    [
      'whose slot is closed',
      (fx, s) => succeeds(updateSlot(fx.db, fx.actor, s.slotId, { status: 'closed' })),
      { reason: 'closed', detail: 'slot_closed' },
    ],
    // Tomorrow's date anchors at noon UTC, well inside a 72-hour lockout.
    [
      'inside the lockout before its slot',
      async (fx, s) => {
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        await succeeds(updateSlot(fx.db, fx.actor, s.slotId, { values: { date: tomorrow } }));
        await succeeds(
          updateSignup(fx.db, fx.actor, s.signupId, { settings: { lockoutHoursBeforeSlot: 72 } }),
        );
      },
      { reason: 'over_window', detail: 'slot_lockout' },
    ],
  ];

  /** An open signup (one slot, capacity 5) where Pat holds 2 places. */
  async function holdingTwo(title: string) {
    const a = await makeOpenSignupWithSlot(fx, title);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      notes: 'original',
      quantity: 2,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    return { ...a, commitment: mine.value.commitment, editToken: mine.value.editToken };
  }

  async function activityOf(
    signupId: string,
    eventType: 'commitment.attempt_failed' | 'commitment.updated',
  ) {
    return fx.db
      .select()
      .from(activity)
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, eventType)));
  }

  it.each(SHUT)('refuses an increase on a signup %s', async (name, shutDown, logged) => {
    const s = await holdingTwo(`Increase, ${name}`);
    await shutDown(fx, s);

    const r = await updateOwnCommitment(fx.db, s.commitment.id, s.editToken, {
      quantity: 3,
      notes: 'changed',
    });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('closed');

    // Nothing in the request was written, the notes included.
    const [row] = await fx.db
      .select({ quantity: commitments.quantity, notes: commitments.notes })
      .from(commitments)
      .where(eq(commitments.id, s.commitment.id));
    expect(row).toEqual({ quantity: 2, notes: 'original' });
    expect(await activityOf(s.signupId, 'commitment.updated')).toHaveLength(0);

    // The refusal is logged the way a refused sign-up is.
    const failed = await activityOf(s.signupId, 'commitment.attempt_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.actorType).toBe('participant');
    expect(failed[0]?.payload).toEqual({
      slotId: s.slotId,
      ...logged,
      source: 'update',
      requested: 3,
    });
  });

  // The rules moved out of commitToSlot into the helper both share; signing up
  // must still be refused, and logged, exactly as before.
  it.each(SHUT)('refuses a sign-up on a signup %s, as before', async (name, shutDown, logged) => {
    const s = await holdingTwo(`Sign-up, ${name}`);
    await shutDown(fx, s);

    const r = await commitToSlot(fx.db, s.slotId, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
    });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('closed');

    const failed = await activityOf(s.signupId, 'commitment.attempt_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.actorType).toBe('system');
    expect(failed[0]?.payload).toEqual({ slotId: s.slotId, ...logged });
  });

  it.each(SHUT)('lets a decrease through on a signup %s', async (name, shutDown) => {
    const s = await holdingTwo(`Decrease, ${name}`);
    await shutDown(fx, s);

    const r = await updateOwnCommitment(fx.db, s.commitment.id, s.editToken, { quantity: 1 });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok) expect(r.value.quantity).toBe(1);
    expect(await activityOf(s.signupId, 'commitment.attempt_failed')).toHaveLength(0);
  });

  // The edit page sends the quantity it shows with every save, so a name or
  // notes change arrives with the quantity unchanged.
  it.each(SHUT)('lets a name and notes change through on a signup %s', async (name, shutDown) => {
    const s = await holdingTwo(`Details, ${name}`);
    await shutDown(fx, s);

    const r = await updateOwnCommitment(fx.db, s.commitment.id, s.editToken, {
      name: 'Pat Q. Example',
      notes: 'changed',
      quantity: 2,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok)
      expect({ quantity: r.value.quantity, notes: r.value.notes }).toEqual({
        quantity: 2,
        notes: 'changed',
      });
    const [p] = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.id, s.commitment.participantId));
    expect(p?.name).toBe('Pat Q. Example');
  });

  it.each(SHUT)('lets a cancel through on a signup %s', async (name, shutDown) => {
    const s = await holdingTwo(`Cancel, ${name}`);
    await shutDown(fx, s);

    const r = await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, s.commitment.id));
    expect(row?.status).toBe('cancelled');
  });

  // The edit page caps its field with this; offering more than the save
  // accepts would only lead to the error.
  it.each(SHUT)('caps the edit page at what is held on a signup %s', async (name, shutDown) => {
    const s = await holdingTwo(`Max, ${name}`);
    expect(await editLimitsForCommitment(fx.db, s.commitment, 'en')).toMatchObject({
      maxQuantity: 5,
      closed: false,
    });
    await shutDown(fx, s);
    expect(await editLimitsForCommitment(fx.db, s.commitment, 'en')).toMatchObject({
      maxQuantity: 2,
      closed: true,
    });
  });

  // The signup is read after the commitment lock, so a close that commits
  // while the edit waits on it is seen, not the open signup the edit link's
  // pre-flight read found.
  it('refuses an increase when the signup closes while it waits on the commitment', async () => {
    const s = await holdingTwo('Closed while queued');

    let editing: ReturnType<typeof updateOwnCommitment> | undefined;
    const held = fx.db.transaction(async (tx) => {
      await tx.select().from(commitments).where(eq(commitments.id, s.commitment.id)).for('update');
      editing = updateOwnCommitment(fx.db, s.commitment.id, s.editToken, { quantity: 3 });
      await untilServiceBlockedOn(fx.db, tx, editing);
      await succeeds(closeSignup(fx.db, fx.actor, s.signupId));
    });
    await held.finally(() => settle(editing));

    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('closed');
    const [row] = await fx.db
      .select({ quantity: commitments.quantity })
      .from(commitments)
      .where(eq(commitments.id, s.commitment.id));
    expect(row?.quantity).toBe(2);
  });
});

describe('an edit that changes nothing (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** Pat's sign-up on an open signup, and how to read back what an edit left. */
  async function patsSignUp(title: string) {
    const a = await makeOpenSignupWithSlot(fx, title);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      notes: 'bringing chairs',
      quantity: 2,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const { commitment, editToken } = mine.value;
    const updatedAt = async () => {
      const [row] = await fx.db
        .select({ updatedAt: commitments.updatedAt })
        .from(commitments)
        .where(eq(commitments.id, commitment.id));
      return row?.updatedAt;
    };
    const logged = () =>
      fx.db
        .select({ payload: activity.payload })
        .from(activity)
        .where(
          and(eq(activity.signupId, a.signupId), eq(activity.eventType, 'commitment.updated')),
        );
    return { ...a, commitment, editToken, updatedAt, logged };
  }

  it.each([
    ['an empty edit', {}],
    ['a move to the slot already held', 'same-slot'],
    [
      'the name, notes and quantity as they are',
      { name: 'Pat Example', notes: 'bringing chairs', quantity: 2 },
    ],
  ] as const)('saves and logs nothing for %s', async (name, edit) => {
    const s = await patsSignUp(`No-op edit, ${name}`);
    const before = await s.updatedAt();

    const r = await updateOwnCommitment(
      fx.db,
      s.commitment.id,
      s.editToken,
      edit === 'same-slot' ? { swapToSlotId: s.slotId } : edit,
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value.id).toBe(s.commitment.id);
    expect(r.value.notes).toBe('bringing chairs');
    expect(r.value.quantity).toBe(2);

    expect(await s.updatedAt()).toEqual(before);
    expect(await s.logged()).toHaveLength(0);
  });

  it('logs only the fields that changed', async () => {
    const s = await patsSignUp('Notes-only edit');

    // The edit form sends the name every time, unchanged here.
    const r = await updateOwnCommitment(fx.db, s.commitment.id, s.editToken, {
      name: 'Pat Example',
      notes: 'bringing a table',
      quantity: 2,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok) expect(r.value.notes).toBe('bringing a table');

    const rows = await s.logged();
    expect(rows.map((row) => row.payload)).toEqual([
      { commitmentId: s.commitment.id, changed: ['notes'] },
    ]);
  });
});

describe('cancelOwnCommitment (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('cancels a confirmed commitment and writes exactly one activity row', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Cancel Confirmed');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Carla',
      email: 'carla@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    const r = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(r.ok).toBe(true);

    const row = await fx.db
      .select()
      .from(commitments)
      .where(eq(commitments.id, commitment.id))
      .limit(1);
    expect(row[0]?.status).toBe('cancelled');
    expect(row[0]?.cancelledAt).not.toBeNull();

    const events = await fx.db
      .select()
      .from(activity)
      .where(
        and(eq(activity.signupId, a.signupId), eq(activity.eventType, 'commitment.cancelled')),
      );
    expect(events.length).toBe(1);
  });

  it('allows a waitlisted participant to cancel themselves', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Cancel Waitlist');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Wendy',
      email: 'wendy@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    // Force the row into the 'waitlist' status — simulates capacity-overflow path.
    await fx.db
      .update(commitments)
      .set({ status: 'waitlist' })
      .where(eq(commitments.id, commitment.id));

    const r = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(r.ok).toBe(true);

    const row = await fx.db
      .select()
      .from(commitments)
      .where(eq(commitments.id, commitment.id))
      .limit(1);
    expect(row[0]?.status).toBe('cancelled');
  });

  it('is idempotent: a second cancel returns ok and does not double-log activity', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Cancel Idempotent');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Ivan',
      email: 'ivan@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    const first = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(first.ok).toBe(true);

    const second = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(second.ok).toBe(true);

    const events = await fx.db
      .select()
      .from(activity)
      .where(
        and(eq(activity.signupId, a.signupId), eq(activity.eventType, 'commitment.cancelled')),
      );
    expect(events.length).toBe(1);
  });

  it('rejects cancelling an organizer-applied terminal status (no_show)', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Cancel NoShow');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Nora',
      email: 'nora@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    await fx.db
      .update(commitments)
      .set({ status: 'no_show' })
      .where(eq(commitments.id, commitment.id));

    const r = await cancelOwnCommitment(fx.db, commitment.id, editToken);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('conflict');
    expect(r.error.details).toEqual({ status: 'no_show' });

    const row = await fx.db
      .select()
      .from(commitments)
      .where(eq(commitments.id, commitment.id))
      .limit(1);
    expect(row[0]?.status).toBe('no_show');
  });

  it('handles two concurrent cancels: one writes activity, both return ok', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Cancel Race');
    const committed = await commitToSlot(fx.db, a.slotId, {
      name: 'Rita',
      email: 'rita@example.test',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    const { commitment, editToken } = committed.value;

    const [r1, r2] = await Promise.all([
      cancelOwnCommitment(fx.db, commitment.id, editToken),
      cancelOwnCommitment(fx.db, commitment.id, editToken),
    ]);
    // Both should be ok — the loser sees status='cancelled' on its pre-flight read
    // and takes the idempotent success path.
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);

    const events = await fx.db
      .select()
      .from(activity)
      .where(
        and(eq(activity.signupId, a.signupId), eq(activity.eventType, 'commitment.cancelled')),
      );
    expect(events.length).toBe(1);
  });
});

describe('removeCommitment (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  async function signedUp(title: string, quantity = 1) {
    const s = await makeOpenSignupWithSlot(fx, title);
    const committed = await commitToSlot(fx.db, s.slotId, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);
    return { ...s, commitment: committed.value.commitment, editToken: committed.value.editToken };
  }

  async function commitmentRow(id: string) {
    const [row] = await fx.db.select().from(commitments).where(eq(commitments.id, id));
    return row;
  }

  async function removedRows(signupId: string) {
    return fx.db
      .select()
      .from(activity)
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'commitment.removed')));
  }

  it('cancels the commitment, frees its places, and logs who removed it', async () => {
    const s = await signedUp('Remove', 2);
    expect((await committedBySlot(fx.db, await signupRef(fx.db, s.signupId)))[s.slotId]).toBe(2);

    const r = await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId);
    expect(r).toEqual({ ok: true, value: { cancelled: true } });

    const row = await commitmentRow(s.commitment.id);
    expect(row?.status).toBe('cancelled');
    expect(row?.cancelledAt).toBeInstanceOf(Date);
    expect(await committedBySlot(fx.db, await signupRef(fx.db, s.signupId))).toEqual({});

    const events = await removedRows(s.signupId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      workspaceId: fx.workspaceId,
      actorId: fx.organizerId,
      actorType: 'organizer',
      payload: {
        commitmentId: s.commitment.id,
        participantId: s.commitment.participantId,
        slotId: s.slotId,
      },
    });
    // Not the participant's own cancel.
    const cancels = await fx.db
      .select()
      .from(activity)
      .where(
        and(eq(activity.signupId, s.signupId), eq(activity.eventType, 'commitment.cancelled')),
      );
    expect(cancels).toHaveLength(0);
  });

  it('changes nothing when the commitment is already cancelled', async () => {
    const s = await signedUp('Remove twice');
    expect((await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId)).ok).toBe(true);
    const first = await commitmentRow(s.commitment.id);

    const again = await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId);
    expect(again).toEqual({ ok: true, value: { cancelled: true } });
    expect(await commitmentRow(s.commitment.id)).toEqual(first);
    expect(await removedRows(s.signupId)).toHaveLength(1);

    // Someone who cancelled themselves first: no removal is logged.
    const t = await signedUp('Cancelled first');
    expect((await cancelOwnCommitment(fx.db, t.commitment.id, t.editToken)).ok).toBe(true);
    expect((await removeCommitment(fx.db, fx.actor, t.commitment.id, t.signupId)).ok).toBe(true);
    expect(await removedRows(t.signupId)).toHaveLength(0);
  });

  it('refuses a no_show as a conflict', async () => {
    const s = await signedUp('Remove no_show');
    await fx.db
      .update(commitments)
      .set({ status: 'no_show' })
      .where(eq(commitments.id, s.commitment.id));

    const r = await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('conflict');
    // The same conflict as the participant's own cancel, status and all.
    if (!r.ok) expect(r.error.details).toEqual({ status: 'no_show' });
    expect((await commitmentRow(s.commitment.id))?.status).toBe('no_show');
    expect(await removedRows(s.signupId)).toHaveLength(0);
  });

  it('refuses a viewer', async () => {
    const s = await signedUp('Remove as viewer');
    const viewer: Actor = {
      kind: 'organizer',
      id: fx.organizerId,
      email: 'viewer@example.test',
      workspaceIds: [fx.workspaceId],
      workspaceRoles: { [fx.workspaceId]: 'viewer' },
    };

    await expect(removeCommitment(fx.db, viewer, s.commitment.id, s.signupId)).rejects.toThrow(
      /your role cannot modify this workspace/,
    );
    expect((await commitmentRow(s.commitment.id))?.status).toBe('confirmed');
    expect(await removedRows(s.signupId)).toHaveLength(0);
  });

  // Refused by the policy guard, as every organizer service refuses a signup,
  // slot or field in a workspace the actor is not a member of.
  it('refuses an organizer from another workspace', async () => {
    const s = await signedUp('Remove from elsewhere');
    const other = await setupWorkspace();
    try {
      await expect(
        removeCommitment(other.db, other.actor, s.commitment.id, s.signupId),
      ).rejects.toThrow(/not a member/);
    } finally {
      await teardownWorkspace(other.db, other.workspaceId, other.organizerId);
    }
    expect((await commitmentRow(s.commitment.id))?.status).toBe('confirmed');
    expect(await removedRows(s.signupId)).toHaveLength(0);
  });

  it('is not_found for an unknown commitment', async () => {
    const s = await makeOpenSignupWithSlot(fx, 'Remove unknown');
    const r = await removeCommitment(fx.db, fx.actor, makeId('com'), s.signupId);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  // The Responses tab names the signup in its URL; a commitment from another
  // signup, even one the organizer can write to, is not found under it.
  it("is not_found for another signup's commitment, and leaves it alone", async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Remove under A');
    const b = await signedUp('Remove from B');

    const r = await removeCommitment(fx.db, fx.actor, b.commitment.id, a.signupId);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
    expect((await commitmentRow(b.commitment.id))?.status).toBe('confirmed');
    expect(await removedRows(b.signupId)).toHaveLength(0);
    expect(await removedRows(a.signupId)).toHaveLength(0);
  });

  // `recordActivity` stamps the organizer's lastActiveAt after inserting the
  // row, so holding that organizer row stops the removal after both its
  // update and its activity insert, before it commits.
  it('cancels and logs in one transaction', async () => {
    const s = await signedUp('Remove atomically');
    let running: ReturnType<typeof removeCommitment> | undefined;
    const held = fx.db.transaction(async (tx) => {
      await tx.select().from(organizers).where(eq(organizers.id, fx.organizerId)).for('update');
      running = removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId);
      await untilServiceBlockedOn(fx.db, tx, running);
      // Read from outside both transactions: neither change shows yet.
      expect((await commitmentRow(s.commitment.id))?.status).toBe('confirmed');
      expect(await removedRows(s.signupId)).toHaveLength(0);
    });
    await held.finally(() => settle(running));

    expect((await running!).ok).toBe(true);
    expect((await commitmentRow(s.commitment.id))?.status).toBe('cancelled');
    expect(await removedRows(s.signupId)).toHaveLength(1);
  });
});

describe('one email signing up under two names (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** Alex on the first slot, then Sam on a second, both with one email. */
  async function twoNamesOneEmail(title: string) {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, title);
    const second = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);
    const alex = await commitToSlot(fx.db, slotId, {
      name: 'Alex Example',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!alex.ok) throw new Error(`first commit failed: ${alex.error.message}`);
    const sam = await commitToSlot(fx.db, second.value.id, {
      name: 'Sam Example',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!sam.ok) throw new Error(`second commit failed: ${sam.error.message}`);
    expect(sam.value.commitment.participantId).toBe(alex.value.commitment.participantId);
    return { signupId, slotIds: [slotId, second.value.id], alex: alex.value, sam: sam.value };
  }

  async function namesOn(signupId: string) {
    const rows = await listCommitmentsForSignup(fx.db, await signupRef(fx.db, signupId));
    return Object.fromEntries(rows.map((r) => [r.id, r.participantName]));
  }

  it('keeps the name each sign-up was made under', async () => {
    const { signupId, slotIds, alex, sam } = await twoNamesOneEmail('Two names');

    const rows = await listCommitmentsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(await namesOn(signupId)).toEqual({
      [alex.commitment.id]: 'Alex Example',
      [sam.commitment.id]: 'Sam Example',
    });

    const csv = responsesCsv(
      {
        fields: [],
        slots: slotIds.map((id) => ({ id, values: {} })),
        commitments: rows,
        ended: new Map(),
        siteColumns: [],
      },
      getTestTranslator('organizer.responses'),
      ',',
    );
    const lines = csv.split('\n').slice(1);
    expect(lines[0]).toMatch(/^Alex Example,/);
    expect(lines[1]).toMatch(/^Sam Example,/);

    const ownAlex = await getOwnCommitment(fx.db, alex.commitment.id, alex.editToken);
    const ownSam = await getOwnCommitment(fx.db, sam.commitment.id, sam.editToken);
    expect(ownAlex.ok && ownAlex.value.participantName).toBe('Alex Example');
    expect(ownSam.ok && ownSam.value.participantName).toBe('Sam Example');
  });

  it('renames only the sign-up whose edit link changed the name', async () => {
    const { signupId, alex, sam } = await twoNamesOneEmail('Rename one');

    const r = await updateOwnCommitment(fx.db, alex.commitment.id, alex.editToken, {
      name: 'Alex Renamed',
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    expect(await namesOn(signupId)).toEqual({
      [alex.commitment.id]: 'Alex Renamed',
      [sam.commitment.id]: 'Sam Example',
    });
  });

  it('keeps the name of a sign-up that moves without a new one', async () => {
    const { signupId, sam } = await twoNamesOneEmail('Move keeps name');
    const third = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!third.ok) throw new Error(`addSlot failed: ${third.error.message}`);

    const moved = await updateOwnCommitment(fx.db, sam.commitment.id, sam.editToken, {
      swapToSlotId: third.value.id,
    });
    if (!moved.ok) throw new Error(`move failed: ${moved.error.message}`);

    const names = await namesOn(signupId);
    expect(names[moved.value.id]).toBe('Sam Example');
  });

  it('names a moved sign-up by the name the move sends', async () => {
    const { signupId, alex, sam } = await twoNamesOneEmail('Move renames');
    const third = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!third.ok) throw new Error(`addSlot failed: ${third.error.message}`);

    const moved = await updateOwnCommitment(fx.db, alex.commitment.id, alex.editToken, {
      swapToSlotId: third.value.id,
      name: 'Alex Moved',
    });
    if (!moved.ok) throw new Error(`move failed: ${moved.error.message}`);

    const names = await namesOn(signupId);
    expect(names[moved.value.id]).toBe('Alex Moved');
    expect(names[sam.commitment.id]).toBe('Sam Example');
  });
});

describe('commitToSlot participant dedup (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('reuses the same participant row for emails that differ only by case', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Case dedup signup');
    const slot2 = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!slot2.ok) throw new Error(`addSlot failed: ${slot2.error.message}`);

    const r1 = await commitToSlot(fx.db, slotId, {
      name: 'Alice',
      email: 'Alice@Example.test',
      quantity: 1,
    });
    if (!r1.ok) throw new Error(`first commit failed: ${r1.error.message}`);

    const r2 = await commitToSlot(fx.db, slot2.value.id, {
      name: 'Alice',
      email: 'alice@example.test',
      quantity: 1,
    });
    if (!r2.ok) throw new Error(`second commit failed: ${r2.error.message}`);

    expect(r2.value.commitment.participantId).toBe(r1.value.commitment.participantId);

    const [row] = await fx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(participants)
      .where(eq(participants.signupId, signupId));
    expect(row?.n).toBe(1);

    const stored = await fx.db
      .select({ email: participants.email, emailLower: participants.emailLower })
      .from(participants)
      .where(eq(participants.id, r1.value.commitment.participantId));
    expect(stored[0]?.email).toBe('Alice@Example.test');
    expect(stored[0]?.emailLower).toBe('alice@example.test');
  });
});

describe('participants without an email (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('reads back through the edit link with a null email', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'No email edit link');
    const r = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'sam@example.test',
      quantity: 1,
    });
    if (!r.ok) throw new Error(`commit failed: ${r.error.message}`);
    await removeParticipantEmail(fx.db, r.value.commitment.participantId);

    const own = await getOwnCommitment(fx.db, r.value.commitment.id, r.value.editToken);
    if (!own.ok) throw new Error(`getOwnCommitment failed: ${own.error.message}`);
    expect(own.value.participantName).toBe('Sam');
    expect(own.value.participantEmail).toBeNull();

    const returning = await getOwnCommitmentsForSignup(fx.db, signupId, [
      { commitmentId: r.value.commitment.id, token: r.value.editToken },
    ]);
    expect(returning.map((c) => c.id)).toEqual([r.value.commitment.id]);
  });

  it('can move to another slot', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'No email move');
    const second = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);
    const r = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'sam@example.test',
      quantity: 1,
    });
    if (!r.ok) throw new Error(`commit failed: ${r.error.message}`);
    const { participantId } = r.value.commitment;
    await removeParticipantEmail(fx.db, participantId);

    const moved = await updateOwnCommitment(fx.db, r.value.commitment.id, r.value.editToken, {
      swapToSlotId: second.value.id,
    });
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    if (!moved.ok) return;
    expect(moved.value.participantId).toBe(participantId);
  });

  it('can be more than one on the same signup', async () => {
    // The unique index on (signup_id, email_lower) treats NULLs as distinct.
    const { signupId } = await makeOpenSignupWithSlot(fx, 'Two without email');
    for (const name of ['Sam', 'Robin']) {
      await fx.db.insert(participants).values({
        id: makeId('par'),
        signupId,
        workspaceId: fx.workspaceId,
        email: null,
        emailLower: null,
        name,
      });
    }
    const [row] = await fx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(participants)
      .where(eq(participants.signupId, signupId));
    expect(row?.n).toBe(2);
  });

  // No email is exactly null in both columns, never blank.
  it.each([
    { email: 'sam@example.test', emailLower: null },
    { email: null, emailLower: 'sam@example.test' },
    { email: '', emailLower: '' },
    { email: 'sam@example.test', emailLower: '' },
    { email: '', emailLower: null },
  ])('refuses email $email with email_lower $emailLower', async ({ email, emailLower }) => {
    const { signupId } = await makeOpenSignupWithSlot(fx, 'Half an email');
    await expect(
      fx.db.insert(participants).values({
        id: makeId('par'),
        signupId,
        workspaceId: fx.workspaceId,
        email,
        emailLower,
        name: 'Sam',
      }),
    ).rejects.toMatchObject({
      cause: { code: '23514', constraint_name: 'participants_email_lower_with_email' },
    });
  });
});

describe('signing up without an email (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  const optional = { requireEmail: false };

  async function peopleOn(signupId: string) {
    return fx.db
      .select({
        id: participants.id,
        email: participants.email,
        emailLower: participants.emailLower,
      })
      .from(participants)
      .where(eq(participants.signupId, signupId));
  }

  async function eventsOn(signupId: string) {
    return fx.db
      .select({ eventType: activity.eventType, actorId: activity.actorId })
      .from(activity)
      .where(eq(activity.signupId, signupId));
  }

  it('adds a participant with no email where the signup makes it optional', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Optional email', optional);
    const r = await commitToSlot(fx.db, slotId, { name: 'Sam', email: '', quantity: 1 });
    if (!r.ok) throw new Error(`commit failed: ${r.error.message}`);
    const { participantId } = r.value.commitment;

    expect(await peopleOn(signupId)).toEqual([
      { id: participantId, email: null, emailLower: null },
    ]);
    const created = (await eventsOn(signupId)).filter((e) => e.eventType === 'participant.created');
    expect(created).toEqual([{ eventType: 'participant.created', actorId: participantId }]);
  });

  it('gives each person without an email a participant of their own', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Two optional', optional);
    const sam = await commitToSlot(fx.db, slotId, { name: 'Sam', quantity: 1 });
    const robin = await commitToSlot(fx.db, slotId, { name: 'Robin', email: '   ', quantity: 1 });
    if (!sam.ok || !robin.ok) throw new Error('commit failed');

    expect(sam.value.commitment.participantId).not.toBe(robin.value.commitment.participantId);
    expect(await peopleOn(signupId)).toHaveLength(2);
  });

  it('still finds someone again by the email they gave', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Optional, given', optional);
    const second = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);

    const first = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'Sam@Example.test',
      quantity: 1,
    });
    const again = await commitToSlot(fx.db, second.value.id, {
      name: 'Sam',
      email: 'sam@example.test',
      quantity: 1,
    });
    if (!first.ok || !again.ok) throw new Error('commit failed');

    expect(again.value.commitment.participantId).toBe(first.value.commitment.participantId);
    expect(await peopleOn(signupId)).toEqual([
      {
        id: first.value.commitment.participantId,
        email: 'Sam@Example.test',
        emailLower: 'sam@example.test',
      },
    ]);
  });

  it('refuses a blank email where the signup requires one, and writes nothing', async () => {
    // Default settings: the email is required.
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Required email');
    const eventsBefore = await eventsOn(signupId);
    const r = await commitToSlot(fx.db, slotId, { name: 'Sam', email: ' ', quantity: 1 });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    // `details.reason` tells the sign-up sheet this from an email it refused
    // as not an address, which is `invalid_input` on `email` too.
    expect(r.error).toEqual({
      code: 'invalid_input',
      message: 'Email is required for this signup.',
      field: 'email',
      suggestion: 'Add your email and try again.',
      details: { reason: 'email_required' },
    });
    expect(await peopleOn(signupId)).toEqual([]);
    const held = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.signupId, signupId));
    expect(held).toEqual([]);
    expect(await eventsOn(signupId)).toEqual(eventsBefore);
  });

  it('refuses an email that is not an address as email_invalid, not email_required', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Required, not an address');
    const r = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'sam@localhost',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toEqual({
      code: 'invalid_input',
      message: 'Invalid email',
      field: 'email',
      suggestion: 'Check the value of "email".',
      details: { reason: 'email_invalid' },
    });
  });

  it('lets someone without an email move after the signup requires one again', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Required again', optional);
    const second = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);
    const r = await commitToSlot(fx.db, slotId, { name: 'Sam', quantity: 1 });
    if (!r.ok) throw new Error(`commit failed: ${r.error.message}`);

    const required = await updateSignup(fx.db, fx.actor, signupId, {
      settings: { requireEmail: true },
    });
    if (!required.ok) throw new Error(`updateSignup failed: ${required.error.message}`);
    const refused = await commitToSlot(fx.db, slotId, { name: 'Robin', quantity: 1 });
    expect(refused.ok).toBe(false);

    const moved = await updateOwnCommitment(fx.db, r.value.commitment.id, r.value.editToken, {
      swapToSlotId: second.value.id,
    });
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    if (!moved.ok) return;
    expect(moved.value.participantId).toBe(r.value.commitment.participantId);
    expect(moved.value.slotId).toBe(second.value.id);
    // Without an email nothing sends them the new link, so the move hands it back.
    expect(moved.value.moved?.editToken).toEqual(expect.any(String));
    expect(moved.value.moved?.editToken).not.toBe(r.value.editToken);
  });
});

// A sign-up whose response never arrived, sent again by the form with the same
// key, gets the first one back rather than a second place (#387).
describe('signing up again with the same idempotency key (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  const optional = { requireEmail: false };

  /** What the sign-up form sends: 128 random bits, as hex. */
  function newKey(): string {
    return randomBytes(16).toString('hex');
  }

  function signUp(
    slotId: string,
    idempotencyKey: string | undefined,
    who: { name?: string; email?: string } = {},
  ) {
    return commitToSlot(fx.db, slotId, {
      name: 'Sam Example',
      quantity: 1,
      idempotencyKey,
      ...who,
    });
  }

  async function mustSignUp(...args: Parameters<typeof signUp>): Promise<CommitResult> {
    const r = await signUp(...args);
    if (!r.ok) throw new Error(`commitToSlot failed: ${r.error.code} ${r.error.message}`);
    return r.value;
  }

  /** How many of each row a sign-up writes there are on the signup. */
  async function writtenOn(signupId: string) {
    const count = sql<number>`count(*)::int`;
    const [people] = await fx.db
      .select({ n: count })
      .from(participants)
      .where(eq(participants.signupId, signupId));
    const [held] = await fx.db
      .select({ n: count })
      .from(commitments)
      .where(eq(commitments.signupId, signupId));
    const [events] = await fx.db
      .select({ n: count })
      .from(activity)
      .where(eq(activity.signupId, signupId));
    return { participants: people?.n, commitments: held?.n, activity: events?.n };
  }

  async function statusOf(commitmentId: string) {
    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, commitmentId));
    return row?.status;
  }

  it('gives the first sign-up back, and writes nothing, when the same request comes again', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Same key twice', optional);
    const key = newKey();

    const first = await mustSignUp(slotId, key);
    expect(first.repeated).toBe(false);
    const afterFirst = await writtenOn(signupId);
    expect(afterFirst).toMatchObject({ participants: 1, commitments: 1 });

    const again = await mustSignUp(slotId, key);
    expect(again.repeated).toBe(true);
    expect(again.commitment).toEqual(first.commitment);
    expect(again.editToken).toBe(first.editToken);
    expect(again.signupSlug).toBe(first.signupSlug);
    expect(await writtenOn(signupId)).toEqual(afterFirst);
  });

  it('keeps only a hash of the key, since the key brings back the edit link', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Key stored hashed', optional);
    const key = newKey();
    const { commitment } = await mustSignUp(slotId, key);

    const [row] = await fx.db
      .select({ hash: commitments.idempotencyKeyHash })
      .from(commitments)
      .where(eq(commitments.id, commitment.id));
    expect(row?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.hash).not.toContain(key);
  });

  it('makes a second sign-up for a different key, or for no key at all', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Different keys', optional);

    const sam = await mustSignUp(slotId, newKey());
    const robin = await mustSignUp(slotId, newKey(), { name: 'Robin Example' });
    const kim = await mustSignUp(slotId, undefined, { name: 'Kim Example' });
    const lee = await mustSignUp(slotId, undefined, { name: 'Lee Example' });

    const all = [sam, robin, kim, lee];
    expect(all.map((r) => r.repeated)).toEqual([false, false, false, false]);
    expect(new Set(all.map((r) => r.commitment.id)).size).toBe(4);
    expect(await writtenOn(signupId)).toMatchObject({ participants: 4, commitments: 4 });
  });

  // So a client that picks a guessable key can't hand one person's edit link
  // to someone else who sends the same key.
  it('makes a new sign-up, not the earlier one, for the same key with other details', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(
      fx,
      'Same key, new details',
      optional,
    );
    const key = newKey();

    const sam = await mustSignUp(slotId, key);
    const robin = await mustSignUp(slotId, key, { name: 'Robin Example' });

    expect(robin.repeated).toBe(false);
    expect(robin.commitment.id).not.toBe(sam.commitment.id);
    expect(robin.editToken).not.toBe(sam.editToken);
    expect(await writtenOn(signupId)).toMatchObject({ participants: 2, commitments: 2 });
  });

  it('gives the sign-up back to someone who gave an email, rather than refusing it as a duplicate', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Same key, with email');
    const key = newKey();
    const email = { email: 'sam@example.test' };

    const first = await mustSignUp(slotId, key, email);
    const afterFirst = await writtenOn(signupId);
    const again = await mustSignUp(slotId, key, email);

    expect(again.repeated).toBe(true);
    expect(again.commitment.id).toBe(first.commitment.id);
    expect(again.editToken).toBe(first.editToken);
    expect(await writtenOn(signupId)).toEqual(afterFirst);
  });

  it('still refuses the same email sent with a different key as a duplicate', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'New key, same email');
    const email = { email: 'sam@example.test' };

    const first = await mustSignUp(slotId, newKey(), email);
    const other = await signUp(slotId, newKey(), email);

    expect(other.ok).toBe(false);
    if (other.ok) return;
    expect(other.error.code).toBe('conflict');
    expect(other.error.details).toEqual({ commitmentId: first.commitment.id });
  });

  it('gives the sign-up back after its place filled the slot', async () => {
    const { signupId } = await makeOpenSignupWithSlot(fx, 'Filled since', optional);
    const onePlace = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 1 });
    if (!onePlace.ok) throw new Error(`addSlot failed: ${onePlace.error.message}`);
    const slotId = onePlace.value.id;
    const key = newKey();

    const first = await mustSignUp(slotId, key);
    const robin = await signUp(slotId, newKey(), { name: 'Robin Example' });
    expect(robin.ok ? 'ok' : robin.error.code).toBe('capacity_full');

    const before = await writtenOn(signupId);
    const again = await mustSignUp(slotId, key);
    expect(again.repeated).toBe(true);
    expect(again.commitment.id).toBe(first.commitment.id);
    // Not even an attempt_failed row: the place is taken, by this sign-up.
    expect(await writtenOn(signupId)).toEqual(before);
  });

  it('gives the sign-up back after the signup was closed', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Closed since', optional);
    const key = newKey();
    const first = await mustSignUp(slotId, key);

    const closed = await closeSignup(fx.db, fx.actor, signupId);
    if (!closed.ok) throw new Error(`closeSignup failed: ${closed.error.message}`);
    const robin = await signUp(slotId, newKey(), { name: 'Robin Example' });
    expect(robin.ok ? 'ok' : robin.error.code).toBe('closed');

    const before = await writtenOn(signupId);
    const again = await mustSignUp(slotId, key);
    expect(again.repeated).toBe(true);
    expect(again.commitment.id).toBe(first.commitment.id);
    expect(again.editToken).toBe(first.editToken);
    expect(await writtenOn(signupId)).toEqual(before);
  });

  it('gives the sign-up back after the organizer made the email required', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Required since', optional);
    const key = newKey();
    const first = await mustSignUp(slotId, key);

    const required = await updateSignup(fx.db, fx.actor, signupId, {
      settings: { requireEmail: true },
    });
    if (!required.ok) throw new Error(`updateSignup failed: ${required.error.message}`);
    const robin = await signUp(slotId, newKey(), { name: 'Robin Example' });
    expect(robin.ok ? 'ok' : robin.error.code).toBe('invalid_input');

    const again = await mustSignUp(slotId, key);
    expect(again.repeated).toBe(true);
    expect(again.commitment.id).toBe(first.commitment.id);
  });

  it('signs up anew when the sign-up made with that key was cancelled', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Cancelled since', optional);
    const key = newKey();
    const first = await mustSignUp(slotId, key);
    const cancelled = await cancelOwnCommitment(fx.db, first.commitment.id, first.editToken);
    expect(cancelled.ok).toBe(true);

    const again = await mustSignUp(slotId, key);
    expect(again.repeated).toBe(false);
    expect(again.commitment.id).not.toBe(first.commitment.id);
    expect(again.editToken).not.toBe(first.editToken);
    expect(await statusOf(first.commitment.id)).toBe('cancelled');
    expect(await statusOf(again.commitment.id)).toBe('confirmed');
    expect(await writtenOn(signupId)).toMatchObject({ participants: 2, commitments: 2 });
  });

  it('treats the same key on another slot of the signup as a separate sign-up', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Key on two slots', optional);
    const second = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!second.ok) throw new Error(`addSlot failed: ${second.error.message}`);
    const key = newKey();

    const onFirst = await mustSignUp(slotId, key);
    const onSecond = await mustSignUp(second.value.id, key);
    expect(onSecond.repeated).toBe(false);
    expect(onSecond.commitment.id).not.toBe(onFirst.commitment.id);
    expect(onSecond.commitment.slotId).toBe(second.value.id);

    // And each slot then hands back its own.
    const againOnSecond = await mustSignUp(second.value.id, key);
    expect(againOnSecond.repeated).toBe(true);
    expect(againOnSecond.commitment.id).toBe(onSecond.commitment.id);
    expect(await writtenOn(signupId)).toMatchObject({ participants: 2, commitments: 2 });
  });

  it('gives the first sign-up back to a retry that queued behind it', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Retry while it runs', optional);
    const key = newKey();

    // The first try held open once it has taken the place, so the retry
    // queues behind its lock on the slot and goes on when it commits. A
    // lookup made by the statement that waited for the lock would miss it.
    let first: CommitResult | undefined;
    let retry: ReturnType<typeof signUp> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const r = await commitToSlot(tx, slotId, {
        name: 'Sam Example',
        quantity: 1,
        idempotencyKey: key,
      });
      if (!r.ok) throw new Error(`commitToSlot failed: ${r.error.message}`);
      first = r.value;
      retry = signUp(slotId, key);
      await untilServiceBlockedOn(fx.db, tx, retry);
    });
    await held.finally(() => settle(retry));

    const again = await retry!;
    if (!again.ok) throw new Error(`retry failed: ${again.error.message}`);
    expect(again.value.repeated).toBe(true);
    expect(again.value.commitment.id).toBe(first?.commitment.id);
    expect(again.value.editToken).toBe(first?.editToken);
    expect(await writtenOn(signupId)).toMatchObject({ participants: 1, commitments: 1 });
  });
});

describe("getOwnCommitment and its signup's language (db)", () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /**
   * A sign-up on a signup whose settings are `settings`, written straight to
   * the row: `createSignup` refuses a language that hasn't shipped, and the
   * read has to hand back whatever is stored.
   */
  async function signUpWhereSettingsAre(title: string, settings: StoredSignupSettings) {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, title);
    await fx.db.update(signups).set({ settings }).where(eq(signups.id, signupId));
    const r = await commitToSlot(fx.db, slotId, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!r.ok) throw new Error(`commit failed: ${r.error.message}`);
    return { signupId, commitmentId: r.value.commitment.id, editToken: r.value.editToken };
  }

  // The edit link's answer goes to anyone holding the link, so of the
  // signup's settings, which are the organizer's, only the language comes back.
  it("gives the signup's language as stored, and none of its other settings", async () => {
    const { commitmentId, editToken } = await signUpWhereSettingsAre('Stored language', {
      locale: OTHER_LOCALE,
      sendReminders: false,
      lockoutHoursBeforeSlot: 6,
      maxSpotsPerParticipant: 2,
      confirmationMessage: 'Organizers only: the gate code is 4321',
    });
    const own = await getOwnCommitment(fx.db, commitmentId, editToken);
    if (!own.ok) throw new Error(`getOwnCommitment failed: ${own.error.message}`);

    // As stored, shipped or not: reading it as the language in effect is the
    // page's job (`localeOfSignup`).
    expect(own.value.signupLocale).toBe(OTHER_LOCALE);
    expect(Object.keys(own.value).sort()).toEqual(
      [
        ...PUBLIC_COMMITMENT_FIELDS,
        'participantName',
        'participantEmail',
        'signupSlug',
        'signupLocale',
      ].sort(),
    );
    expect(JSON.stringify(own.value)).not.toMatch(
      /"(settings|locale|sendReminders|lockoutHoursBeforeSlot|maxSpotsPerParticipant|confirmationMessage)"|gate code/,
    );
  });

  it('gives null for a signup with no language', async () => {
    const { commitmentId, editToken } = await signUpWhereSettingsAre('No language', {
      sendReminders: false,
    });
    const own = await getOwnCommitment(fx.db, commitmentId, editToken);
    expect(own.ok && own.value.signupLocale).toBeNull();
  });

  it('is not found once the signup is deleted, whatever language it stores', async () => {
    const { signupId, commitmentId, editToken } = await signUpWhereSettingsAre(
      'Deleted with a language',
      { locale: OTHER_LOCALE },
    );
    expect((await deleteSignup(fx.db, fx.actor, signupId)).ok).toBe(true);
    const own = await getOwnCommitment(fx.db, commitmentId, editToken);
    expect(own.ok).toBe(false);
    if (!own.ok) expect(own.error.code).toBe('not_found');
  });
});

describe('editLimitsForCommitment (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('is the capacity less what everyone else holds, not counting cancelled places', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Max quantity signup');
    const mine = await commitToSlot(fx.db, slotId, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 2,
    });
    if (!mine.ok) throw new Error(`commit failed: ${mine.error.message}`);
    const theirs = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'sam@example.test',
      quantity: 1,
    });
    if (!theirs.ok) throw new Error(`commit failed: ${theirs.error.message}`);

    // Capacity 5: Sam's 1 is the only place that isn't Pat's own.
    expect(await editLimitsForCommitment(fx.db, mine.value.commitment, 'en')).toEqual({
      maxQuantity: 4,
      closed: false,
      slotName: '',
    });

    const cancelled = await cancelOwnCommitment(
      fx.db,
      theirs.value.commitment.id,
      theirs.value.editToken,
    );
    if (!cancelled.ok) throw new Error(`cancel failed: ${cancelled.error.message}`);
    expect(await editLimitsForCommitment(fx.db, mine.value.commitment, 'en')).toEqual({
      maxQuantity: 5,
      closed: false,
      slotName: '',
    });
  });

  // The edit page caps its field with this read and the edit guard enforces
  // its own sum; if the two ever disagree, the field offers a value the save
  // refuses, or hides one it would accept.
  it('agrees with the edit guard: the max is accepted and one more is refused', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Max quantity guard');
    const mine = await commitToSlot(fx.db, slotId, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commit failed: ${mine.error.message}`);
    const theirs = await commitToSlot(fx.db, slotId, {
      name: 'Sam',
      email: 'sam@example.test',
      quantity: 2,
    });
    if (!theirs.ok) throw new Error(`commit failed: ${theirs.error.message}`);

    const { maxQuantity: max } = await editLimitsForCommitment(fx.db, mine.value.commitment, 'en');
    expect(max).toBe(3);

    const over = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      quantity: max! + 1,
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.code).toBe('capacity_full');

    const atMax = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      quantity: max!,
    });
    expect(atMax.ok).toBe(true);
  });

  it('is 1 for the holder of a one-place slot, and null on an unlimited slot', async () => {
    const { signupId } = await makeOpenSignupWithSlot(fx, 'Max quantity edges');
    const single = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 1 });
    if (!single.ok) throw new Error(`addSlot failed: ${single.error.message}`);
    const unlimited = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: null });
    if (!unlimited.ok) throw new Error(`addSlot failed: ${unlimited.error.message}`);

    const onSingle = await commitToSlot(fx.db, single.value.id, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!onSingle.ok) throw new Error(`commit failed: ${onSingle.error.message}`);
    const onUnlimited = await commitToSlot(fx.db, unlimited.value.id, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 3,
    });
    if (!onUnlimited.ok) throw new Error(`commit failed: ${onUnlimited.error.message}`);

    expect(await editLimitsForCommitment(fx.db, onSingle.value.commitment, 'en')).toEqual({
      maxQuantity: 1,
      closed: false,
      slotName: '',
    });
    expect(await editLimitsForCommitment(fx.db, onUnlimited.value.commitment, 'en')).toEqual({
      maxQuantity: null,
      closed: false,
      slotName: '',
    });
  });

  it("names the slot by its values, or '' when it has none to show", async () => {
    const { signupId, slotId: blankSlotId } = await makeOpenSignupWithSlot(fx, 'Slot name');
    const named = await addSlot(fx.db, fx.actor, signupId, {
      values: { what: 'Juice' },
      capacity: 5,
    });
    if (!named.ok) throw new Error(`addSlot failed: ${named.error.message}`);

    const onNamed = await commitToSlot(fx.db, named.value.id, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!onNamed.ok) throw new Error(`commit failed: ${onNamed.error.message}`);
    const onBlank = await commitToSlot(fx.db, blankSlotId, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!onBlank.ok) throw new Error(`commit failed: ${onBlank.error.message}`);

    expect((await editLimitsForCommitment(fx.db, onNamed.value.commitment, 'en')).slotName).toBe(
      'Juice',
    );
    expect((await editLimitsForCommitment(fx.db, onBlank.value.commitment, 'en')).slotName).toBe(
      '',
    );

    // Closed, the limits take the other branch and still name the slot.
    expect((await closeSignup(fx.db, fx.actor, signupId)).ok).toBe(true);
    expect(await editLimitsForCommitment(fx.db, onNamed.value.commitment, 'en')).toEqual({
      maxQuantity: 1,
      closed: true,
      slotName: 'Juice',
    });
  });

  it("reads the slot's date in the language it is given, here and once cancelled", async () => {
    const { signupId } = await makeOpenSignupWithSlot(fx, 'Slot name language');
    const dated = await addSlot(fx.db, fx.actor, signupId, {
      values: { what: 'Juice', date: '2027-05-03' },
      capacity: 5,
    });
    if (!dated.ok) throw new Error(`addSlot failed: ${dated.error.message}`);
    const mine = await commitToSlot(fx.db, dated.value.id, {
      name: 'Pat',
      email: 'pat@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commit failed: ${mine.error.message}`);
    const { commitment, editToken } = mine.value;

    expect((await editLimitsForCommitment(fx.db, commitment, 'en')).slotName).toBe(
      'Juice · Mon, May 3',
    );
    expect((await editLimitsForCommitment(fx.db, commitment, OTHER_LOCALE)).slotName).toBe(
      `Juice · ${formatSlotDate('2027-05-03', OTHER_LOCALE)}`,
    );

    expect((await cancelOwnCommitment(fx.db, commitment.id, editToken)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, commitment, OTHER_LOCALE)).toMatchObject({
      slotName: `Juice · ${formatSlotDate('2027-05-03', OTHER_LOCALE)}`,
    });
  });
});

describe('cancelledCommitmentState (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** An open signup with two slots, and Pat on the first. */
  async function signedUp(title: string) {
    const a = await makeOpenSignupWithSlot(fx, title);
    const other = await addSlot(fx.db, fx.actor, a.signupId, {
      values: { what: 'Juice' },
      capacity: 5,
    });
    if (!other.ok) throw new Error(`addSlot failed: ${other.error.message}`);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    return {
      ...a,
      otherSlotId: other.value.id,
      commitment: mine.value.commitment,
      editToken: mine.value.editToken,
    };
  }

  async function moved(id: string, token: string, slotId: string) {
    const r = await updateOwnCommitment(fx.db, id, token, { swapToSlotId: slotId });
    if (!r.ok) throw new Error(`move failed: ${r.error.message}`);
    return r.value;
  }

  it('says whether the slot still takes places after a cancel', async () => {
    const s = await signedUp('Cancelled');
    expect((await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'open',
      slotName: '',
    });

    expect((await closeSignup(fx.db, fx.actor, s.signupId)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'signupClosed',
      slotName: '',
    });
  });

  it('says the slot is closed when only the slot is', async () => {
    const s = await signedUp('Cancelled, slot closed');
    expect((await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken)).ok).toBe(true);
    expect((await updateSlot(fx.db, fx.actor, s.slotId, { status: 'closed' })).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'slotClosed',
      slotName: '',
    });

    // The whole signup closed says more, so it wins.
    expect((await closeSignup(fx.db, fx.actor, s.signupId)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'signupClosed',
      slotName: '',
    });
  });

  it('says the slot is full once its places are taken', async () => {
    const s = await signedUp('Cancelled, slot full');
    expect((await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken)).ok).toBe(true);
    // Capacity 5: 4 places still leave room for 1.
    const others = await commitToSlot(fx.db, s.slotId, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 4,
    });
    if (!others.ok) throw new Error(`commitToSlot failed: ${others.error.message}`);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'open',
      slotName: '',
    });

    const last = await commitToSlot(fx.db, s.slotId, {
      name: 'Alex Example',
      email: 'alex@example.com',
      quantity: 1,
    });
    if (!last.ok) throw new Error(`commitToSlot failed: ${last.error.message}`);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'full',
      slotName: '',
    });
  });

  it('follows a move, and every move after it, to the sign-up that is active', async () => {
    const s = await signedUp('Moved');
    const first = await moved(s.commitment.id, s.editToken, s.otherSlotId);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: first.id,
    });

    // Moved back again, with the link the first move sent.
    const second = await moved(first.id, editTokenFor(first.id), s.slotId);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: second.id,
    });
    expect(await cancelledCommitmentState(fx.db, first, 'en')).toEqual({ movedTo: second.id });
  });

  // It follows 10 moves, then stops at the 11th sign-up in the chain, which
  // was itself moved on: that reads as neither removed nor released, only
  // as a cancel of the slot it held.
  it('stops following a long chain of moves and reads where it stopped as a cancel', async () => {
    const s = await signedUp('Moved many times');
    let id = s.commitment.id;
    let token = s.editToken;
    for (let i = 1; i <= 11; i++) {
      const next = await moved(id, token, i % 2 === 1 ? s.otherSlotId : s.slotId);
      id = next.id;
      token = editTokenFor(next.id);
    }
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'open',
      slotName: '',
    });
  });

  it('says an organizer removed it', async () => {
    const s = await signedUp('Removed');
    expect((await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: true,
      slotName: '',
    });
  });

  it('follows a move to the sign-up an organizer then removed', async () => {
    const s = await signedUp('Moved, then removed');
    const first = await moved(s.commitment.id, s.editToken, s.otherSlotId);
    expect((await removeCommitment(fx.db, fx.actor, first.id, s.signupId)).ok).toBe(true);
    // Named for the slot it was taken off, the one it moved to.
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: true,
      slotName: 'Juice',
    });
    expect(await cancelledCommitmentState(fx.db, first, 'en')).toEqual({
      movedTo: null,
      removed: true,
      slotName: 'Juice',
    });
  });

  // The participant's own cancel, then a Remove that finds nothing to do.
  it('is not a removal when the participant cancelled first', async () => {
    const s = await signedUp('Cancelled, then removed');
    expect((await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken)).ok).toBe(true);
    expect((await removeCommitment(fx.db, fx.actor, s.commitment.id, s.signupId)).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'open',
      slotName: '',
    });
  });

  it('reads the slot it names once', async () => {
    // A client of its own that logs every statement, as in
    // src/services/slots.db.test.ts.
    const sent: string[] = [];
    const client = postgres(getEnv().DATABASE_URL, {
      max: 1,
      prepare: false,
      connection: SESSION_SETTINGS,
      debug: (_connection, query) => {
        sent.push(query);
      },
    });
    try {
      const db: Db = drizzle(client, { schema, casing: 'snake_case' });
      const s = await signedUp('Cancelled, slot read once');
      expect((await cancelOwnCommitment(fx.db, s.commitment.id, s.editToken)).ok).toBe(true);
      sent.length = 0;
      expect(await cancelledCommitmentState(db, s.commitment, 'en')).toEqual({
        movedTo: null,
        removed: false,
        released: false,
        slot: 'open',
        slotName: '',
      });
      expect(sent.filter((q) => /\bfrom "slots"/.test(q))).toHaveLength(1);
    } finally {
      await client.end();
    }
  });

  it('reads as a cancel when the sign-up it moved to was cancelled too', async () => {
    const s = await signedUp('Moved, then cancelled');
    const first = await moved(s.commitment.id, s.editToken, s.otherSlotId);
    expect((await cancelOwnCommitment(fx.db, first.id, editTokenFor(first.id))).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'open',
      slotName: 'Juice',
    });

    // Named and judged by the slot it moved to, the one last held.
    expect((await updateSlot(fx.db, fx.actor, s.otherSlotId, { status: 'closed' })).ok).toBe(true);
    expect(await cancelledCommitmentState(fx.db, s.commitment, 'en')).toEqual({
      movedTo: null,
      removed: false,
      released: false,
      slot: 'slotClosed',
      slotName: 'Juice',
    });
  });
});

describe('the Responses tab: its count and its Status (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** Three people on one slot: one cancels, one is removed, one moves. */
  async function threeWaysOut() {
    const a = await makeOpenSignupWithSlot(fx, 'Three ways out');
    const other = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!other.ok) throw new Error(`addSlot failed: ${other.error.message}`);
    const people: CommitResult[] = [];
    for (const name of ['Pat', 'Sam', 'Alex']) {
      const r = await commitToSlot(fx.db, a.slotId, {
        name: `${name} Example`,
        email: `${name.toLowerCase()}@example.com`,
        quantity: 1,
      });
      if (!r.ok) throw new Error(`commitToSlot failed: ${r.error.message}`);
      people.push(r.value);
    }
    const [cancels, removed, moves] = people as [CommitResult, CommitResult, CommitResult];
    expect(await countFinalCommitmentsForSignup(fx.db, await signupRef(fx.db, a.signupId))).toBe(3);

    const own = await cancelOwnCommitment(fx.db, cancels.commitment.id, cancels.editToken);
    expect(own.ok).toBe(true);
    expect((await removeCommitment(fx.db, fx.actor, removed.commitment.id, a.signupId)).ok).toBe(
      true,
    );
    const move = await updateOwnCommitment(fx.db, moves.commitment.id, moves.editToken, {
      swapToSlotId: other.value.id,
    });
    if (!move.ok) throw new Error(`move failed: ${move.error.message}`);
    return { signupId: a.signupId, cancels, removed, moves, movedTo: move.value.id };
  }

  it('counts only the sign-ups still active', async () => {
    const s = await threeWaysOut();
    // Only the one the move made.
    expect(await countFinalCommitmentsForSignup(fx.db, await signupRef(fx.db, s.signupId))).toBe(1);
  });

  it('says which cancelled sign-ups were removed and which moved', async () => {
    const s = await threeWaysOut();
    const ended = await howCommitmentsEnded(fx.db, { id: s.signupId, workspaceId: fx.workspaceId });
    expect(Object.fromEntries(ended)).toEqual({
      [s.removed.commitment.id]: 'removed',
      [s.moves.commitment.id]: 'moved',
    });

    // Read within the signup's workspace only.
    const elsewhere = await howCommitmentsEnded(fx.db, {
      id: s.signupId,
      workspaceId: makeId('ws'),
    });
    expect(elsewhere.size).toBe(0);
  });
});

describe('a refused sign-up or move leaves no trace but its attempt_failed row (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  async function participantsOf(signupId: string) {
    return fx.db
      .select({ name: participants.name, emailLower: participants.emailLower })
      .from(participants)
      .where(eq(participants.signupId, signupId));
  }

  async function eventsOf(signupId: string, eventType: string) {
    return fx.db
      .select({
        actorId: activity.actorId,
        actorType: activity.actorType,
        payload: activity.payload,
      })
      .from(activity)
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, eventType)));
  }

  it('keeps the name of someone refused for signing up twice', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Refused twice');
    const first = await commitToSlot(fx.db, a.slotId, {
      name: 'Alice Example',
      email: 'alice@example.com',
      quantity: 1,
    });
    if (!first.ok) throw new Error(`commitToSlot failed: ${first.error.message}`);

    const again = await commitToSlot(fx.db, a.slotId, {
      name: 'Bob Example',
      email: 'alice@example.com',
      quantity: 1,
    });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('conflict');

    expect(await participantsOf(a.signupId)).toEqual([
      { name: 'Alice Example', emailLower: 'alice@example.com' },
    ]);
  });

  it('keeps the name of someone refused because the slot is full', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Refused full, renamed');
    const full = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!full.ok) throw new Error(`addSlot failed: ${full.error.message}`);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Alice Example',
      email: 'alice@example.com',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const filler = await commitToSlot(fx.db, full.value.id, {
      name: 'Filler Example',
      email: 'filler@example.com',
      quantity: 1,
    });
    if (!filler.ok) throw new Error(`commitToSlot failed: ${filler.error.message}`);

    const r = await commitToSlot(fx.db, full.value.id, {
      name: 'Bob Example',
      email: 'alice@example.com',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('capacity_full');

    const people = await participantsOf(a.signupId);
    expect(people.find((p) => p.emailLower === 'alice@example.com')?.name).toBe('Alice Example');
  });

  it.each([
    ['an email', 'new@example.com'],
    ['no email', undefined],
  ])('adds no participant for a refused sign-up with %s', async (_, email) => {
    const a = await makeOpenSignupWithSlot(fx, `Refused full, ${_}`, { requireEmail: false });
    const full = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!full.ok) throw new Error(`addSlot failed: ${full.error.message}`);
    const filler = await commitToSlot(fx.db, full.value.id, {
      name: 'Filler Example',
      email: 'filler@example.com',
      quantity: 1,
    });
    if (!filler.ok) throw new Error(`commitToSlot failed: ${filler.error.message}`);

    const r = await commitToSlot(fx.db, full.value.id, {
      name: 'Nobody Example',
      ...(email !== undefined ? { email } : {}),
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('capacity_full');

    expect(await participantsOf(a.signupId)).toEqual([
      { name: 'Filler Example', emailLower: 'filler@example.com' },
    ]);
    expect(await eventsOf(a.signupId, 'participant.created')).toHaveLength(1);
    expect(await eventsOf(a.signupId, 'commitment.attempt_failed')).toHaveLength(1);
  });

  it('logs a move refused because the target is full, by the participant', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Move refused, full');
    const full = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!full.ok) throw new Error(`addSlot failed: ${full.error.message}`);
    const filler = await commitToSlot(fx.db, full.value.id, {
      name: 'Filler Example',
      email: 'filler@example.com',
      quantity: 1,
    });
    if (!filler.ok) throw new Error(`commitToSlot failed: ${filler.error.message}`);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    await expect(
      updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: full.value.id,
        name: 'Renamed Example',
      }),
    ).rejects.toMatchObject({ serviceError: { code: 'capacity_full' } });

    expect(await eventsOf(a.signupId, 'commitment.attempt_failed')).toEqual([
      {
        actorId: mine.value.commitment.participantId,
        actorType: 'participant',
        payload: {
          slotId: full.value.id,
          reason: 'capacity_full',
          requested: 1,
          remaining: 0,
          source: 'move',
        },
      },
    ]);
    const people = await participantsOf(a.signupId);
    expect(people.find((p) => p.emailLower === 'pat@example.com')?.name).toBe('Pat Example');
  });

  it('logs a move refused because the target is closed, by the participant', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Move refused, closed');
    const shut = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!shut.ok) throw new Error(`addSlot failed: ${shut.error.message}`);
    const closed = await updateSlot(fx.db, fx.actor, shut.value.id, { status: 'closed' });
    if (!closed.ok) throw new Error(`updateSlot failed: ${closed.error.message}`);
    const mine = await commitToSlot(fx.db, a.slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);

    await expect(
      updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
        swapToSlotId: shut.value.id,
      }),
    ).rejects.toMatchObject({ serviceError: { code: 'closed' } });

    expect(await eventsOf(a.signupId, 'commitment.attempt_failed')).toEqual([
      {
        actorId: mine.value.commitment.participantId,
        actorType: 'participant',
        payload: { slotId: shut.value.id, reason: 'closed', detail: 'slot_closed', source: 'move' },
      },
    ]);
  });
});

// Signing up and raising a quantity both refuse with `capacity_full`. REST and
// MCP callers read the message, suggestion and details as they are, so pin
// every byte, key order included, for both callers in both cases.
describe('the capacity_full error (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  async function signupWithSmallSlot(title: string) {
    const a = await makeOpenSignupWithSlot(fx, title);
    const small = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 3 });
    if (!small.ok) throw new Error(`addSlot failed: ${small.error.message}`);
    // The signup's other open slots, in sortOrder: none of them has a date,
    // and nobody has signed up for them.
    const others = await fx.db
      .select({ id: slots.id, ref: slots.ref, capacity: slots.capacity })
      .from(slots)
      .where(and(eq(slots.signupId, a.signupId), sql`${slots.id} <> ${small.value.id}`))
      .orderBy(slots.sortOrder);
    expect(others.length).toBeGreaterThan(0);
    return {
      smallId: small.value.id,
      /** The other slots with room for `quantity` places. */
      alternativesFor: (quantity: number) =>
        others
          .filter((o) => o.capacity === null || o.capacity >= quantity)
          .map((o) => ({ id: o.id, ref: o.ref, slotAt: null })),
    };
  }

  async function take(slotId: string, who: string, quantity: number) {
    const r = await commitToSlot(fx.db, slotId, {
      name: `${who} Example`,
      email: `${who.toLowerCase()}@example.com`,
      quantity,
    });
    if (!r.ok) throw new Error(`commitToSlot failed: ${r.error.message}`);
    return r.value;
  }

  it('signing up for more places than are left', async () => {
    const s = await signupWithSmallSlot('Capacity error, sign-up over');
    await take(s.smallId, 'Filler', 1);

    const r = await commitToSlot(fx.db, s.smallId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 3,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toEqual({
      code: 'capacity_full',
      message: 'only 2 left — you asked for 3',
      details: { remaining: 2, requested: 3, capacity: 3, alternatives: s.alternativesFor(3) },
      suggestion: 'lower the quantity to 2 or fewer',
    });
    expect(Object.keys(r.error)).toEqual(['code', 'message', 'details', 'suggestion']);
    expect(Object.keys(r.error.details ?? {})).toEqual([
      'remaining',
      'requested',
      'capacity',
      'alternatives',
    ]);
  });

  it('signing up for a slot with none left', async () => {
    const s = await signupWithSmallSlot('Capacity error, sign-up full');
    await take(s.smallId, 'Filler', 3);

    const r = await commitToSlot(fx.db, s.smallId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toEqual({
      code: 'capacity_full',
      message: 'that slot just filled',
      details: { remaining: 0, requested: 1, capacity: 3, alternatives: s.alternativesFor(1) },
      suggestion: 'pick one of the suggested open slots',
    });
    expect(Object.keys(r.error)).toEqual(['code', 'message', 'details', 'suggestion']);
    expect(Object.keys(r.error.details ?? {})).toEqual([
      'remaining',
      'requested',
      'capacity',
      'alternatives',
    ]);
  });

  /** Fill every slot the signup has so far: one place each, all taken. */
  async function fillEvery(signupId: string) {
    const rows = await fx.db
      .update(slots)
      .set({ capacity: 1 })
      .where(eq(slots.signupId, signupId))
      .returning({ id: slots.id });
    for (const [i, row] of rows.entries()) await take(row.id, `Filler${i}`, 1);
  }

  it('offers no alternatives when every other slot is full', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Capacity error, all full');
    const target = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);
    await fillEvery(a.signupId);

    const r = await commitToSlot(fx.db, target.value.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('capacity_full');
    expect(r.error.details).toMatchObject({ remaining: 0, alternatives: [] });
  });

  it('leaves full and locked-out slots out of the alternatives', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Capacity error, mixed others');
    const target = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);
    // Every slot so far is full, the one Pat asks for included.
    await fillEvery(a.signupId);
    const day = 86_400_000;
    const tomorrow = new Date(Date.now() + day).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 10 * day).toISOString().slice(0, 10);
    // Tomorrow anchors at noon UTC, inside a 72-hour lockout; ten days out is not.
    const locked = await addSlot(fx.db, fx.actor, a.signupId, {
      values: { date: tomorrow },
      capacity: 5,
    });
    if (!locked.ok) throw new Error(`addSlot failed: ${locked.error.message}`);
    const roomy = await addSlot(fx.db, fx.actor, a.signupId, {
      values: { date: later },
      capacity: 5,
    });
    if (!roomy.ok) throw new Error(`addSlot failed: ${roomy.error.message}`);
    // A cancelled sign-up on the roomy slot holds no place.
    const gone = await take(roomy.value.id, 'Gone', 1);
    await fx.db
      .update(commitments)
      .set({ status: 'cancelled' })
      .where(eq(commitments.id, gone.commitment.id));
    const shut = await updateSignup(fx.db, fx.actor, a.signupId, {
      settings: { lockoutHoursBeforeSlot: 72 },
    });
    if (!shut.ok) throw new Error(`updateSignup failed: ${shut.error.message}`);

    const [roomyRow] = await fx.db
      .select({ slotAt: slots.slotAt })
      .from(slots)
      .where(eq(slots.id, roomy.value.id));
    expect(roomyRow?.slotAt).toBeInstanceOf(Date);

    const r = await commitToSlot(fx.db, target.value.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('capacity_full');
    expect(r.error.details?.alternatives).toEqual([
      { id: roomy.value.id, ref: roomy.value.ref, slotAt: roomyRow?.slotAt?.toISOString() },
    ]);
  });

  it('offers only slots with room for every place asked for', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Capacity error, room for the quantity');
    const target = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);
    await fillEvery(a.signupId);
    const oneLeft = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!oneLeft.ok) throw new Error(`addSlot failed: ${oneLeft.error.message}`);
    const fiveLeft = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!fiveLeft.ok) throw new Error(`addSlot failed: ${fiveLeft.error.message}`);
    const unlimited = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: null });
    if (!unlimited.ok) throw new Error(`addSlot failed: ${unlimited.error.message}`);

    const r = await commitToSlot(fx.db, target.value.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 3,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('capacity_full');
    expect(r.error.details?.alternatives).toEqual([
      { id: fiveLeft.value.id, ref: fiveLeft.value.ref, slotAt: null },
      { id: unlimited.value.id, ref: unlimited.value.ref, slotAt: null },
    ]);
  });

  it('offers no alternatives when no other slot has room for the places asked for', async () => {
    const a = await makeOpenSignupWithSlot(fx, 'Capacity error, no room for the quantity');
    const target = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);
    await fillEvery(a.signupId);
    const fiveCapacity = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 5 });
    if (!fiveCapacity.ok) throw new Error(`addSlot failed: ${fiveCapacity.error.message}`);
    // Three of its five places are taken, so two are left.
    await take(fiveCapacity.value.id, 'Sam', 3);

    const r = await commitToSlot(fx.db, target.value.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 3,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('capacity_full');
    expect(r.error.details?.alternatives).toEqual([]);
  });

  /** A signup whose slots are all full but `held`, which has `heldCapacity`
   *  places, and `full`, the slot Pat is refused on. */
  async function fullButOne(title: string, heldCapacity: number) {
    const a = await makeOpenSignupWithSlot(fx, title);
    const full = await addSlot(fx.db, fx.actor, a.signupId, { values: {}, capacity: 1 });
    if (!full.ok) throw new Error(`addSlot failed: ${full.error.message}`);
    await fillEvery(a.signupId);
    const held = await addSlot(fx.db, fx.actor, a.signupId, {
      values: {},
      capacity: heldCapacity,
    });
    if (!held.ok) throw new Error(`addSlot failed: ${held.error.message}`);
    return { fullId: full.value.id, held: held.value };
  }

  it('leaves out a slot the person already holds when they sign up', async () => {
    const s = await fullButOne('Capacity error, held slot on sign-up', 5);
    await take(s.held.id, 'Pat', 1);

    const r = await commitToSlot(fx.db, s.fullId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('capacity_full');
    expect(r.error.details?.alternatives).toEqual([]);

    // Someone else is still offered it.
    const sam = await commitToSlot(fx.db, s.fullId, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
    });
    expect(sam.ok).toBe(false);
    if (sam.ok) return;
    expect(sam.error.details?.alternatives).toEqual([
      { id: s.held.id, ref: s.held.ref, slotAt: null },
    ]);
  });

  it('leaves out the slot a refused move is leaving', async () => {
    // One place, held by Pat alone: cancelled for the move, it reads as free.
    const s = await fullButOne('Capacity error, held slot on move', 1);
    const mine = await take(s.held.id, 'Pat', 1);

    const moved = updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      swapToSlotId: s.fullId,
    });
    await expect(moved).rejects.toBeInstanceOf(ServiceException);
    const error = await moved.catch((e: ServiceException) => e.serviceError);
    expect(error).toMatchObject({ code: 'capacity_full' });
    expect((error as { details?: { alternatives?: unknown } }).details?.alternatives).toEqual([]);

    // The move rolled back: Pat still holds their place.
    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, mine.commitment.id));
    expect(row?.status).not.toBe('cancelled');
  });

  it('raising a quantity past what is left', async () => {
    const s = await signupWithSmallSlot('Capacity error, edit over');
    await take(s.smallId, 'Filler', 1);
    const mine = await take(s.smallId, 'Pat', 1);

    const r = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: 3,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toEqual({
      code: 'capacity_full',
      message: 'only 2 left — you asked for 3',
      details: { remaining: 2, requested: 3, capacity: 3 },
      suggestion: 'lower the quantity to 2 or fewer',
    });
    expect(Object.keys(r.error)).toEqual(['code', 'message', 'details', 'suggestion']);
    expect(Object.keys(r.error.details ?? {})).toEqual(['remaining', 'requested', 'capacity']);
  });

  it('raising a quantity when none are left', async () => {
    const s = await signupWithSmallSlot('Capacity error, edit full');
    await take(s.smallId, 'Filler', 2);
    const mine = await take(s.smallId, 'Pat', 1);
    // The others already hold every place once the cap drops to 2.
    await fx.db.update(slots).set({ capacity: 2 }).where(eq(slots.id, s.smallId));

    const r = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: 2,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toEqual({
      code: 'capacity_full',
      message: 'no spots left for additional quantity',
      details: { remaining: 0, requested: 2, capacity: 2 },
      suggestion: 'lower the quantity',
    });
    expect(Object.keys(r.error)).toEqual(['code', 'message', 'details', 'suggestion']);
    expect(Object.keys(r.error.details ?? {})).toEqual(['remaining', 'requested', 'capacity']);
  });
});

// Which refusals carry a `details.reason` (see `ErrorReason`): an
// `invalid_input` the participant pages word by its case, and nothing whose
// code already says it. Either way the other fields are as they always were.
describe('the reason a refused sign-up or edit names (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('names too many spots on the edit link', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Reasons, quantity');
    const mine = await commitToSlot(fx.db, slotId, {
      name: 'Lee',
      email: 'lee@example.test',
      quantity: 1,
    });
    if (!mine.ok) throw new Error(`commitToSlot failed: ${mine.error.message}`);
    const r = await updateOwnCommitment(fx.db, mine.value.commitment.id, mine.value.editToken, {
      quantity: QUANTITY_MAX + 1,
    });
    expect(r).toEqual({
      ok: false,
      error: {
        code: 'invalid_input',
        message: `Number must be less than or equal to ${QUANTITY_MAX}`,
        field: 'quantity',
        suggestion: 'Check the value of "quantity".',
        details: { reason: 'quantity_too_large' },
      },
    });
  });

  it('gives a second sign-up by the same email and a wrong edit token no reason', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Reasons, none');
    const person = { name: 'Lee', email: 'lee@example.test', quantity: 1 };
    const first = await commitToSlot(fx.db, slotId, person);
    if (!first.ok) throw new Error(`commitToSlot failed: ${first.error.message}`);

    expect(await commitToSlot(fx.db, slotId, person)).toEqual({
      ok: false,
      error: {
        code: 'conflict',
        message: 'you already committed to this slot',
        suggestion: 'edit or cancel your existing commitment',
        details: { commitmentId: first.value.commitment.id },
      },
    });
    expect(
      await updateOwnCommitment(fx.db, first.value.commitment.id, 'not-the-token', { notes: 'x' }),
    ).toEqual({ ok: false, error: { code: 'forbidden', message: 'invalid edit token' } });
  });
});

describe('a limit on the spots one person can take (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** An open signup with `slotCount` slots of 5 spots, and these settings. */
  async function limitedSignup(title: string, settings: StoredSignupSettings, slotCount = 3) {
    const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
      title,
      description: '',
      tags: [],
      settings,
    });
    if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
    const slotIds: string[] = [];
    for (let i = 0; i < slotCount; i++) {
      const slot = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 5 });
      if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);
      slotIds.push(slot.value.id);
    }
    const pub = await publishSignup(fx.db, fx.actor, created.value.id);
    if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);
    return { signupId: created.value.id, slotIds: slotIds as [string, string, string] };
  }

  async function signUp(slotId: string, email: string, quantity = 1, name = 'Pat Example') {
    return commitToSlot(fx.db, slotId, { name, email, quantity });
  }

  async function signedUp(slotId: string, email: string, quantity = 1, name = 'Pat Example') {
    const r = await signUp(slotId, email, quantity, name);
    if (!r.ok) throw new Error(`commitToSlot failed: ${r.error.message}`);
    return r.value;
  }

  function expectOverLimit(
    r: { ok: true } | { ok: false; error: { code: string; details?: unknown } },
    limit: number,
    remaining: number,
  ) {
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('conflict');
    expect(r.error.details).toEqual({ reason: 'spots_per_participant', limit, remaining });
  }

  async function attemptsFailed(signupId: string) {
    return fx.db
      .select({ payload: activity.payload })
      .from(activity)
      .where(
        and(eq(activity.signupId, signupId), eq(activity.eventType, 'commitment.attempt_failed')),
      );
  }

  it('takes sign-ups within the limit and refuses the one that would pass it', async () => {
    const s = await limitedSignup('Limit of 2', { maxSpotsPerParticipant: 2 });
    await signedUp(s.slotIds[0], 'pat@example.com');
    await signedUp(s.slotIds[1], 'pat@example.com');
    const [participant] = await fx.db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.signupId, s.signupId));
    const before = await fx.db
      .select({ id: activity.id })
      .from(activity)
      .where(eq(activity.signupId, s.signupId));

    const third = await signUp(s.slotIds[2], 'pat@example.com', 1, 'Someone Else');
    expectOverLimit(third, 2, 0);

    // Only the attempt_failed row is written, and the name is left alone.
    const after = await fx.db
      .select({ id: activity.id, eventType: activity.eventType })
      .from(activity)
      .where(eq(activity.signupId, s.signupId));
    expect(after.length).toBe(before.length + 1);
    expect(await attemptsFailed(s.signupId)).toEqual([
      {
        payload: {
          slotId: s.slotIds[2],
          reason: 'spots_per_participant',
          requested: 1,
          remaining: 0,
        },
      },
    ]);
    const names = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.id, participant!.id));
    expect(names).toEqual([{ name: 'Pat Example' }]);
    const held = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.slotId, s.slotIds[2]));
    expect(held).toEqual([]);
  });

  it('says how many more a first sign-up and a returning one can take', async () => {
    const s = await limitedSignup('Limit of 3', { maxSpotsPerParticipant: 3 });
    // A first sign-up for more than the limit: nothing held, so 3 remain.
    expectOverLimit(await signUp(s.slotIds[0], 'pat@example.com', 4), 3, 3);
    const none = await fx.db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.signupId, s.signupId));
    expect(none).toEqual([]);

    await signedUp(s.slotIds[0], 'pat@example.com', 2);
    expectOverLimit(await signUp(s.slotIds[1], 'pat@example.com', 2), 3, 1);
    await signedUp(s.slotIds[1], 'pat@example.com', 1);
  });

  it('counts emails that differ only by case as one person', async () => {
    const s = await limitedSignup('Limit by case', { maxSpotsPerParticipant: 1 });
    await signedUp(s.slotIds[0], 'Pat@Example.com');
    expectOverLimit(await signUp(s.slotIds[1], 'pat@example.com'), 1, 0);
  });

  it('frees the spots of a cancelled, moved or removed sign-up', async () => {
    const s = await limitedSignup('Limit freed', { maxSpotsPerParticipant: 1 });

    const cancelled = await signedUp(s.slotIds[0], 'pat@example.com');
    expect(
      (await cancelOwnCommitment(fx.db, cancelled.commitment.id, cancelled.editToken)).ok,
    ).toBe(true);
    const moving = await signedUp(s.slotIds[0], 'pat@example.com');
    // A move cancels the old sign-up first, so it doesn't count against the new.
    const moved = await updateOwnCommitment(fx.db, moving.commitment.id, moving.editToken, {
      swapToSlotId: s.slotIds[1],
    });
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    if (!moved.ok) return;
    const removed = await removeCommitment(fx.db, fx.actor, moved.value.id, s.signupId);
    expect(removed.ok).toBe(true);

    await signedUp(s.slotIds[2], 'pat@example.com');
  });

  it('checks a move to another slot', async () => {
    const s = await limitedSignup('Limit on a move', { maxSpotsPerParticipant: 3 });
    const kept = await signedUp(s.slotIds[0], 'pat@example.com', 2);
    const moving = await signedUp(s.slotIds[1], 'pat@example.com', 1);

    // Moving the 1-spot sign-up and asking for 2 there: 2 are held elsewhere.
    // A refused move throws, to roll back its cancel, as every refused move does.
    const thrown = await updateOwnCommitment(fx.db, moving.commitment.id, moving.editToken, {
      swapToSlotId: s.slotIds[2],
      quantity: 2,
    }).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(ServiceException);
    expectOverLimit({ ok: false, error: (thrown as ServiceException).serviceError }, 3, 1);
    // Rolled back: the sign-up stays where it was.
    const [still] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, moving.commitment.id));
    expect(still?.status).toBe('confirmed');
    expect(await attemptsFailed(s.signupId)).toEqual([
      {
        payload: {
          slotId: s.slotIds[2],
          reason: 'spots_per_participant',
          requested: 2,
          remaining: 1,
          source: 'move',
        },
      },
    ]);

    const ok = await updateOwnCommitment(fx.db, moving.commitment.id, moving.editToken, {
      swapToSlotId: s.slotIds[2],
    });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(kept.commitment.quantity).toBe(2);
  });

  it('checks raising the quantity, with the most this sign-up may hold', async () => {
    const s = await limitedSignup('Limit on a raise', { maxSpotsPerParticipant: 4 });
    await signedUp(s.slotIds[0], 'pat@example.com', 1);
    const mine = await signedUp(s.slotIds[1], 'pat@example.com', 1);

    const r = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: 4,
    });
    expectOverLimit(r, 4, 3);
    expect(await attemptsFailed(s.signupId)).toEqual([
      {
        payload: {
          slotId: s.slotIds[1],
          reason: 'spots_per_participant',
          source: 'update',
          requested: 4,
          remaining: 3,
        },
      },
    ]);

    const raised = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: 3,
    });
    expect(raised.ok, JSON.stringify(raised)).toBe(true);
    // Lowering is never refused, even below a limit lowered since.
    const lowered = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: 2,
    });
    expect(lowered.ok).toBe(true);
  });

  it('caps the edit page’s maximum at the person’s spots left', async () => {
    const s = await limitedSignup('Limit on the edit page', { maxSpotsPerParticipant: 3 });
    await signedUp(s.slotIds[0], 'pat@example.com', 2);
    const mine = await signedUp(s.slotIds[1], 'pat@example.com', 1);
    const limits = await editLimitsForCommitment(fx.db, mine.commitment, 'en');
    // The slot has 4 more spots, but the person only 1 more, so this holds 1.
    expect(limits.maxQuantity).toBe(1);

    // On an unlimited slot too.
    const open = await addSlot(fx.db, fx.actor, s.signupId, { values: {}, capacity: null });
    if (!open.ok) throw new Error(`addSlot failed: ${open.error.message}`);
    const other = await signedUp(open.value.id, 'sam@example.com', 1, 'Sam Example');
    expect((await editLimitsForCommitment(fx.db, other.commitment, 'en')).maxQuantity).toBe(3);
  });

  it('agrees with the edit guard: the max is accepted and one more is refused', async () => {
    const s = await limitedSignup('Limit max and guard', { maxSpotsPerParticipant: 4 });
    await signedUp(s.slotIds[0], 'pat@example.com', 1);
    const mine = await signedUp(s.slotIds[1], 'pat@example.com', 1);
    // The slot has 4 more spots, the person 3 more, so the limit decides.
    const { maxQuantity: max } = await editLimitsForCommitment(fx.db, mine.commitment, 'en');
    expect(max).toBe(3);

    const over = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: max! + 1,
    });
    expectOverLimit(over, 4, max!);

    const atMax = await updateOwnCommitment(fx.db, mine.commitment.id, mine.editToken, {
      quantity: max!,
    });
    expect(atMax.ok, JSON.stringify(atMax)).toBe(true);
  });

  it('lets only one of two sign-ups at once by someone who has signed up before', async () => {
    const s = await limitedSignup('Limit race, returning', { maxSpotsPerParticipant: 2 });
    await signedUp(s.slotIds[0], 'pat@example.com');

    let second: ReturnType<typeof commitToSlot> | undefined;
    let first: Awaited<ReturnType<typeof commitToSlot>> | undefined;
    const held = fx.db.transaction(async (tx) => {
      first = await commitToSlot(tx as unknown as Db, s.slotIds[1], {
        name: 'Pat Example',
        email: 'pat@example.com',
        quantity: 1,
      });
      second = signUp(s.slotIds[2], 'pat@example.com');
      await untilServiceBlockedOn(fx.db, tx, second);
    });
    await held.finally(() => settle(second));

    expect(first?.ok, JSON.stringify(first)).toBe(true);
    expectOverLimit(await second!, 2, 0);
  });

  it('lets only one of two first sign-ups at once by the same new email', async () => {
    const s = await limitedSignup('Limit race, new', { maxSpotsPerParticipant: 1 });

    let second: ReturnType<typeof commitToSlot> | undefined;
    let first: Awaited<ReturnType<typeof commitToSlot>> | undefined;
    const held = fx.db.transaction(async (tx) => {
      first = await commitToSlot(tx as unknown as Db, s.slotIds[0], {
        name: 'Pat Example',
        email: 'pat@example.com',
        quantity: 1,
      });
      second = signUp(s.slotIds[1], 'Pat@example.com');
      await untilServiceBlockedOn(fx.db, tx, second);
    });
    await held.finally(() => settle(second));

    expect(first?.ok, JSON.stringify(first)).toBe(true);
    expectOverLimit(await second!, 1, 0);
    const people = await fx.db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.signupId, s.signupId));
    expect(people).toHaveLength(1);
  });

  it('with no limit, takes two first sign-ups at once by one email under one participant', async () => {
    const s = await limitedSignup('No limit race', {});

    let second: ReturnType<typeof commitToSlot> | undefined;
    let first: Awaited<ReturnType<typeof commitToSlot>> | undefined;
    const held = fx.db.transaction(async (tx) => {
      first = await commitToSlot(tx as unknown as Db, s.slotIds[0], {
        name: 'Pat Example',
        email: 'pat@example.com',
        quantity: 1,
      });
      second = signUp(s.slotIds[1], 'pat@example.com', 1, 'Pat Renamed');
      await untilServiceBlockedOn(fx.db, tx, second);
    });
    await held.finally(() => settle(second));

    expect(first?.ok, JSON.stringify(first)).toBe(true);
    const r = await second!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!first?.ok || !r.ok) return;
    expect(r.value.commitment.participantId).toBe(first.value.commitment.participantId);
    const people = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.signupId, s.signupId));
    // Found and renamed as any returning participant is, and created once.
    expect(people).toEqual([{ name: 'Pat Renamed' }]);
    const created = await fx.db
      .select({ id: activity.id })
      .from(activity)
      .where(and(eq(activity.signupId, s.signupId), eq(activity.eventType, 'participant.created')));
    expect(created).toHaveLength(1);
  });

  it('limits nothing with a value stored under the old name', async () => {
    const s = await limitedSignup('Old name', {});
    await fx.db
      .update(signups)
      .set({ settings: sql`${signups.settings} || '{"maxCommitmentsPerParticipant": 1}'::jsonb` })
      .where(eq(signups.id, s.signupId));
    await signedUp(s.slotIds[0], 'pat@example.com', 3);
    await signedUp(s.slotIds[1], 'pat@example.com', 3);
  });

  it('changes nothing with no limit set', async () => {
    const s = await limitedSignup('No limit', {});
    const mine = await signedUp(s.slotIds[0], 'pat@example.com', 5);
    await signedUp(s.slotIds[1], 'pat@example.com', 5);
    expect((await editLimitsForCommitment(fx.db, mine.commitment, 'en')).maxQuantity).toBe(5);
    expect(await attemptsFailed(s.signupId)).toEqual([]);
  });
});

describe("a signup's read helpers stay in the workspace they're given (db)", () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('returns nothing for the right signup id with another workspace', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Workspace scope');
    const signed = await commitToSlot(fx.db, slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!signed.ok) throw new Error(`commit failed: ${signed.error.message}`);

    const own = { id: signupId, workspaceId: fx.workspaceId };
    expect((await listSlotsForSignup(fx.db, own)).length).toBeGreaterThan(0);
    expect((await listFieldsForSignup(fx.db, own)).length).toBeGreaterThan(0);
    expect(await listCommitmentsForSignup(fx.db, own)).toHaveLength(1);
    expect(await countFinalCommitmentsForSignup(fx.db, own)).toBe(1);
    expect(await committedBySlot(fx.db, own)).toEqual({ [slotId]: 1 });

    for (const workspaceId of [makeId('ws'), null]) {
      const other = { id: signupId, workspaceId };
      expect(await listSlotsForSignup(fx.db, other)).toEqual([]);
      expect(await listFieldsForSignup(fx.db, other)).toEqual([]);
      expect(await listCommitmentsForSignup(fx.db, other)).toEqual([]);
      expect(await countFinalCommitmentsForSignup(fx.db, other)).toBe(0);
      expect(await committedBySlot(fx.db, other)).toEqual({});
    }
  });
});

describe("a participant's edit stays in their commitment's workspace (db)", () => {
  let fx: Fixture;
  let elsewhere: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
    elsewhere = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
    await teardownWorkspace(elsewhere.db, elsewhere.workspaceId, elsewhere.organizerId);
  });

  it('does not move a sign-up to a slot in another workspace', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Move scope');
    const target = await addSlot(fx.db, fx.actor, signupId, { values: {}, capacity: 5 });
    if (!target.ok) throw new Error(`addSlot failed: ${target.error.message}`);
    const signed = await commitToSlot(fx.db, slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!signed.ok) throw new Error(`commit failed: ${signed.error.message}`);
    const { commitment, editToken } = signed.value;

    // Rows of one signup always share its workspace; this one is made not to,
    // so only the move's own scope can refuse it.
    await fx.db
      .update(slots)
      .set({ workspaceId: elsewhere.workspaceId })
      .where(eq(slots.id, target.value.id));

    const moved = await updateOwnCommitment(fx.db, commitment.id, editToken, {
      swapToSlotId: target.value.id,
    });
    expect(moved.ok).toBe(false);
    if (moved.ok) throw new Error('expected not_found');
    expect(moved.error.code).toBe('not_found');

    const [row] = await fx.db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, commitment.id));
    expect(row?.status).toBe('confirmed');
  });

  it('renames only a participant in the same workspace', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Rename scope');
    const signed = await commitToSlot(fx.db, slotId, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 1,
    });
    if (!signed.ok) throw new Error(`commit failed: ${signed.error.message}`);
    const { commitment, editToken } = signed.value;
    const participantId = commitment.participantId;

    await fx.db
      .update(participants)
      .set({ workspaceId: elsewhere.workspaceId })
      .where(eq(participants.id, participantId));

    const edited = await updateOwnCommitment(fx.db, commitment.id, editToken, {
      name: 'Sam Example',
    });
    if (!edited.ok) throw new Error(`edit failed: ${edited.error.message}`);
    const [own] = await fx.db
      .select({ name: commitments.name })
      .from(commitments)
      .where(eq(commitments.id, commitment.id));
    expect(own?.name).toBe('Sam Example');

    const [person] = await fx.db
      .select({ name: participants.name })
      .from(participants)
      .where(eq(participants.id, participantId));
    expect(person?.name).toBe('Pat Example');
  });
});

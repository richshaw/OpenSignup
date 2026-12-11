import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { getDb, type Db } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot } from '@/services/commitments';
import { createSignup, publishSignup } from '@/services/signups';
import { addSlot, listSlotsForSignup, updateSlot } from '@/services/slots';
import { DELETE } from './route';
import { signupRef } from '@/services/testing/signup-ref';

// The route reads the organizer from the session cookie. Tests hand it one
// directly instead of going through Auth.js.
const session = vi.hoisted(() => ({ actor: { kind: 'anonymous' } as Actor }));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return { getOrganizerSession: async () => sessionOf(session.actor) };
});

function del(slotId: string, query = '') {
  const req = new NextRequest(`http://localhost/api/slots/${slotId}${query}`, {
    method: 'DELETE',
  });
  return DELETE(req, { params: Promise.resolve({ id: slotId }) });
}

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  owner: Actor;
}

async function setupFixture(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `sd-${workspaceId.slice(-8).toLowerCase()}`;
  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email: `${slug}@example.test` });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Slot Delete Route Test',
      type: 'personal',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values({
      id: makeId('mem'),
      workspaceId,
      organizerId,
      role: 'owner',
      status: 'active',
    });
  });
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  return { db, workspaceId, organizerId, owner };
}

/** An open signup with two slots of three spots: one with a sign-up for two, one empty. */
async function openSignup(fx: Fixture) {
  const created = await createSignup(fx.db, fx.owner, fx.workspaceId, {
    title: 'Slot delete route test',
  });
  if (!created.ok) throw new Error(created.error.message);
  const signupId = created.value.id;
  const added = await addSlot(fx.db, fx.owner, signupId, { values: {} });
  if (!added.ok) throw new Error(added.error.message);
  const [held, empty] = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
  if (!held || !empty) throw new Error('expected two slots');
  for (const slot of [held, empty]) {
    if (!(await updateSlot(fx.db, fx.owner, slot.id, { capacity: 3 })).ok) {
      throw new Error('capacity');
    }
  }
  if (!(await publishSignup(fx.db, fx.owner, signupId)).ok) throw new Error('publish');
  const done = await commitToSlot(fx.db, held.id, {
    name: 'Pat',
    email: 'pat@example.com',
    quantity: 2,
  });
  if (!done.ok) throw new Error(done.error.message);
  return { signupId, held: held.id, empty: empty.id };
}

describe('DELETE /api/slots/[id] (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupFixture();
    session.actor = fx.owner;
  });

  afterAll(async () => {
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  it('refuses a slot people have signed up for, with the spots they hold, and keeps it', async () => {
    const { signupId, held } = await openSignup(fx);
    const res = await del(held);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; details: unknown } };
    expect(body.error.code).toBe('conflict');
    expect(body.error.details).toMatchObject({ reason: 'slot_has_signups', filled: 2 });
    expect(
      (await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).map((s) => s.id),
    ).toContain(held);
  });

  it('deletes it, and their places, with ?force=true', async () => {
    const { signupId, held } = await openSignup(fx);
    const res = await del(held, '?force=true');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { deleted: true, commitmentsRemoved: 1 } });
    expect(
      (await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).map((s) => s.id),
    ).not.toContain(held);
  });

  it('deletes a slot nobody has signed up for without being asked to force', async () => {
    const { signupId, empty } = await openSignup(fx);
    const res = await del(empty);
    expect(res.status).toBe(200);
    expect(
      (await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).map((s) => s.id),
    ).not.toContain(empty);
  });
});

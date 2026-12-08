import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { getDb } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot, removeCommitment } from '@/services/commitments';
import { createSignup, deleteSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';
import { GET } from './route';

// The route reads the organizer from the session cookie. The test hands it one
// directly instead of going through Auth.js, read from the database as the
// cookie's would be.
const session = vi.hoisted(() => ({ actor: { kind: 'anonymous' } as Actor }));
vi.mock('@/auth/session', async () => {
  const { loadOrganizerSessionById } = await import('@/auth/organizer-session');
  const { getDb } = await import('@/db/client');
  return {
    getOrganizerSession: async () =>
      session.actor.kind === 'organizer'
        ? loadOrganizerSessionById(getDb(), session.actor.id)
        : null,
  };
});

type People = { people: { id: string; name: string; email: string | null }[]; total: number };

describe('GET /api/slots/[id]/commitments (db)', () => {
  const db = getDb();
  const workspaceId = makeId('ws');
  const otherWorkspaceId = makeId('ws');
  const wsSlug = `sp-${workspaceId.slice(-8).toLowerCase()}`;
  const ownerId = makeId('org');
  const viewerId = makeId('org');
  const outsiderId = makeId('org');
  const emailOf = (id: string) => `${id.slice(-10).toLowerCase()}@example.test`;
  const organizer = (id: string, ws: string, role: 'owner' | 'viewer'): Actor => ({
    kind: 'organizer',
    id,
    email: emailOf(id),
    workspaceIds: [ws],
    workspaceRoles: { [ws]: role },
  });
  const owner = organizer(ownerId, workspaceId, 'owner');
  const viewer = organizer(viewerId, workspaceId, 'viewer');
  const outsider = organizer(outsiderId, otherWorkspaceId, 'owner');
  let signupId = '';
  let slotId = '';
  const ids: Record<string, string> = {};

  async function get(as: Actor, id: string, query = '') {
    session.actor = as;
    const req = new NextRequest(`http://localhost/api/slots/${id}/commitments${query}`);
    const res = await GET(req, { params: Promise.resolve({ id }) });
    return { status: res.status, body: (await res.json()) as { data: People } };
  }

  async function signUp(name: string, email: string | null) {
    const made = await commitToSlot(db, slotId, {
      name,
      ...(email ? { email: `${email}-${wsSlug}@example.test` } : {}),
      quantity: 1,
    });
    if (!made.ok) throw new Error(made.error.message);
    ids[name] = made.value.commitment.id;
  }

  beforeAll(async () => {
    await db
      .insert(organizers)
      .values([ownerId, viewerId, outsiderId].map((id) => ({ id, email: emailOf(id) })));
    await db.insert(workspaces).values(
      [workspaceId, otherWorkspaceId].map((id, i) => ({
        id,
        slug: `${wsSlug}-${i}`,
        name: 'Slot people test',
        type: 'personal' as const,
        plan: 'free' as const,
      })),
    );
    await db.insert(workspaceMembers).values([
      { id: makeId('mem'), workspaceId, organizerId: ownerId, role: 'owner', status: 'active' },
      { id: makeId('mem'), workspaceId, organizerId: viewerId, role: 'viewer', status: 'active' },
      {
        id: makeId('mem'),
        workspaceId: otherWorkspaceId,
        organizerId: outsiderId,
        role: 'owner',
        status: 'active',
      },
    ]);
    const signup = await createSignup(db, owner, workspaceId, {
      title: 'Slot people test',
      settings: { requireEmail: false },
    });
    if (!signup.ok) throw new Error(signup.error.message);
    signupId = signup.value.id;
    const slot = await addSlot(db, owner, signupId, { values: {}, capacity: 10 });
    if (!slot.ok) throw new Error(slot.error.message);
    slotId = slot.value.id;
    const published = await publishSignup(db, owner, signupId);
    if (!published.ok) throw new Error(published.error.message);

    await signUp('Pat Example', 'pat');
    await signUp('Robin Example', 'robin');
    await signUp('Sam Example', null);
    // Taken off by the organizer, so deleting the slot takes nothing from them.
    const removed = await removeCommitment(db, owner, ids['Robin Example']!, signupId);
    if (!removed.ok) throw new Error(removed.error.message);
  });

  afterAll(async () => {
    await db.delete(workspaces).where(inArray(workspaces.id, [workspaceId, otherWorkspaceId]));
    await db.delete(organizers).where(inArray(organizers.id, [ownerId, viewerId, outsiderId]));
  });

  it('names who holds the slot, in the order they signed up, with their emails', async () => {
    const { status, body } = await get(owner, slotId);
    expect(status).toBe(200);
    expect(body.data).toEqual({
      people: [
        { id: ids['Pat Example'], name: 'Pat Example', email: `pat-${wsSlug}@example.test` },
        { id: ids['Sam Example'], name: 'Sam Example', email: null },
      ],
      total: 2,
    });
  });

  it('gives the first `limit` of them, and how many there are in all', async () => {
    const { body } = await get(owner, slotId, '?limit=1');
    expect(body.data.people.map((p) => p.name)).toEqual(['Pat Example']);
    expect(body.data.total).toBe(2);
  });

  it('shows a viewer the names the Responses tab shows them', async () => {
    const { status, body } = await get(viewer, slotId);
    expect(status).toBe(200);
    expect(body.data.total).toBe(2);
  });

  it('refuses an organizer from another workspace, and anyone signed out', async () => {
    expect((await get(outsider, slotId)).status).toBe(403);
    expect((await get({ kind: 'anonymous' }, slotId)).status).toBe(401);
  });

  it('does not find a slot that does not exist', async () => {
    expect((await get(owner, makeId('slot'))).status).toBe(404);
  });

  it('does not find a slot once its signup is deleted', async () => {
    const deleted = await deleteSignup(db, owner, signupId);
    expect(deleted.ok).toBe(true);
    expect((await get(owner, slotId)).status).toBe(404);
  });
});

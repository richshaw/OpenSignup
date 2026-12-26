import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { getDb, type Db } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot } from '@/services/commitments';
import { addSlot } from '@/services/slots';
import { createSignup, publishSignup, updateSignup } from '@/services/signups';
import { GET as GET_BUILD } from './build/route';
import { GET, PATCH } from './route';

// The route reads the organizer from the session cookie. Tests hand it one
// directly instead of going through Auth.js.
const session = vi.hoisted(() => ({ actor: { kind: 'anonymous' } as Actor }));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return { getOrganizerSession: async () => sessionOf(session.actor) };
});

function patch(signupId: string, body: unknown) {
  const req = new NextRequest(`http://localhost/api/signups/${signupId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return PATCH(req, { params: Promise.resolve({ id: signupId }) });
}

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  actor: Actor;
}

async function setupFixture(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `sp-${workspaceId.slice(-8).toLowerCase()}`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email: `${slug}@example.test` });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Signup PATCH Route Test',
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

  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  session.actor = actor;
  return { db, workspaceId, organizerId, actor };
}

/** A signup on the default template, so it has a `what` text field and a `date` field. */
async function newSignup(fx: Fixture, title: string) {
  const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
    title,
    description: '',
    tags: [],
    visibility: 'unlisted' as const,
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  return created.value.id;
}

async function settingsOf(fx: Fixture, signupId: string) {
  const [row] = await fx.db
    .select({ settings: signups.settings })
    .from(signups)
    .where(eq(signups.id, signupId));
  return row?.settings as Record<string, unknown>;
}

describe('PATCH /api/signups/[id] settings (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupFixture();
  });

  afterAll(async () => {
    if (!fx) return; // setup failed: let its own error show
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  it('a "Group slots by" save leaves reminders as an assistant set them after the page opened (#314)', async () => {
    const id = await newSignup(fx, 'Group by after assistant');
    // What update_signup does when an assistant turns reminders off.
    const off = await updateSignup(fx.db, fx.actor, id, { settings: { sendReminders: false } });
    if (!off.ok) throw new Error(off.error.message);
    const before = await settingsOf(fx, id);

    // The Build tab, opened before that, sends only the key it changed.
    const res = await patch(id, { settings: { groupByFieldRefs: ['what'] } });
    expect(res.status).toBe(200);

    expect(await settingsOf(fx, id)).toEqual({ ...before, groupByFieldRefs: ['what'] });
    // The Build tab shows these, so its controls catch up with the assistant's change.
    const body = (await res.json()) as { data: { settings: unknown } };
    expect(body.data.settings).toEqual({ ...before, groupByFieldRefs: ['what'] });
  });

  it('a reminder field save leaves the grouping set in another tab', async () => {
    const id = await newSignup(fx, 'Reminder after other tab');
    const grouped = await patch(id, { settings: { groupByFieldRefs: ['what'] } });
    expect(grouped.status).toBe(200);
    const off = await patch(id, { settings: { sendReminders: false } });
    expect(off.status).toBe(200);
    const before = await settingsOf(fx, id);
    expect(before).toMatchObject({
      groupByFieldRefs: ['what'],
      sendReminders: false,
      reminderFromFieldRef: 'date',
    });

    const on = await patch(id, { settings: { sendReminders: true, reminderFromFieldRef: 'date' } });
    expect(on.status).toBe(200);

    expect(await settingsOf(fx, id)).toEqual({ ...before, sendReminders: true });
  });
});

describe('GET /api/signups/[id] signed out (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupFixture();
  });

  afterAll(async () => {
    if (!fx) return; // setup failed: let its own error show
    session.actor = fx.actor;
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  function get(signupId: string) {
    const req = new NextRequest(`http://localhost/api/signups/${signupId}`);
    return GET(req, { params: Promise.resolve({ id: signupId }) });
  }

  it('answers a real id and an unknown one alike, so a stranger learns neither exists', async () => {
    const real = await newSignup(fx, 'Signed out probe');
    session.actor = { kind: 'anonymous' };

    for (const id of [real, makeId('sig')]) {
      const res = await get(id);
      expect(res.status).toBe(401);
      expect((await res.json()).error).toEqual({
        code: 'unauthorized',
        message: 'sign in required',
      });
    }
  });
});

describe('GET /api/signups/[id]/build (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupFixture();
  });

  afterAll(async () => {
    if (!fx) return; // setup failed: let its own error show
    session.actor = fx.actor;
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  function get(signupId: string) {
    const req = new NextRequest(`http://localhost/api/signups/${signupId}/build`);
    return GET_BUILD(req, { params: Promise.resolve({ id: signupId }) });
  }

  it('gives what the Build tab shows now, with settings left at their default filled in', async () => {
    const id = await newSignup(fx, 'Read again');
    const slot = await addSlot(fx.db, fx.actor, id, { values: { what: 'Juice' }, capacity: 3 });
    if (!slot.ok) throw new Error(slot.error.message);
    const published = await publishSignup(fx.db, fx.actor, id);
    if (!published.ok) throw new Error(published.error.message);
    const signedUp = await commitToSlot(fx.db, slot.value.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
      quantity: 2,
    });
    if (!signedUp.ok) throw new Error(signedUp.error.message);
    // A row from before the setting was added.
    await fx.db
      .update(signups)
      .set({ settings: { groupByFieldRefs: ['what'] } })
      .where(eq(signups.id, id));

    const res = await get(id);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      title: 'Read again',
      settings: { groupByFieldRefs: ['what'], sendReminders: true },
      taken: { [slot.value.id]: 2 },
      held: {},
    });
    expect(data.fields.map((f: { ref: string }) => f.ref)).toContain('what');
    expect(data.slots).toContainEqual({
      id: slot.value.id,
      capacity: 3,
      sortOrder: slot.value.sortOrder,
      values: { what: 'Juice' },
    });
  });

  it('refuses an organizer of another workspace, and a visitor', async () => {
    const id = await newSignup(fx, 'Someone else');
    session.actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'robin@example.com',
      workspaceIds: [],
      workspaceRoles: {},
    };
    expect((await get(id)).status).toBe(403);
    session.actor = { kind: 'anonymous' };
    expect((await get(id)).status).toBe(401);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { getDb, SESSION_SETTINGS, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { slots, type Slot } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEnv } from '@/lib/env';
import type { ServiceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import type { Result } from '@/lib/result';
import { commitToSlot } from '@/services/commitments';
import { createSignup, deleteSignup, publishSignup, updateSignup } from '@/services/signups';
import { deleteField, listFieldsForSignup } from '@/services/slot-fields';
import {
  addSlot,
  addSlotsBulk,
  deleteSlot,
  listSlots,
  listSlotsForSignup,
  reorderSlots,
  updateSlot,
  updateSlotsBulk,
} from '@/services/slots';
import { writeOrder } from '@/services/reorder-ids';
import { settle, untilServiceBlockedOn, whileSigningUp } from '@/services/testing/locks';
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

async function makeOpenSignupWithSlot(fx: Fixture, title: string, capacity: number) {
  const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
    title,
    description: '',
    tags: [],
    visibility: 'unlisted' as const,
    settings: {},
  });
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);

  const slot = await addSlot(fx.db, fx.actor, created.value.id, {
    values: {},
    capacity,
  });
  if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);

  const pub = await publishSignup(fx.db, fx.actor, created.value.id);
  if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);

  return { signupId: created.value.id, slotId: slot.value.id };
}

const what = (row: { values: unknown }) => (row.values as { what?: string }).what;

/** A signup whose slots are named a, b, c… and carry the given sortOrders. */
async function makeSignup(fx: Fixture, title: string, sortOrders: number[]) {
  const names = sortOrders.map((_, i) => String.fromCharCode(97 + i));
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    { title },
    {
      template: {
        id: 'order-test',
        fields: [
          {
            ref: 'what',
            label: 'What',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: sortOrders.map((sortOrder, i) => ({
          capacity: 1,
          values: { what: names[i] },
          sortOrder,
        })),
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  const rows = await listSlotsForSignup(fx.db, await signupRef(fx.db, created.value.id));
  const idOf = (name: string) => rows.find((r) => what(r) === name)!.id;
  return { signupId: created.value.id, idOf };
}

async function shown(fx: Fixture, signupId: string) {
  const rows = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
  return {
    names: rows.map(what),
    sortOrders: rows.map((r) => r.sortOrder),
  };
}

describe('listSlots (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('lists a signup slots in display order', async () => {
    const { signupId } = await makeSignup(fx, 'List slots', [2, 0, 1]);
    const r = await listSlots(fx.db, fx.actor, signupId);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.map(what)).toEqual(['b', 'c', 'a']);
  });

  it('returns not_found for a deleted signup', async () => {
    const { signupId } = await makeSignup(fx, 'List slots gone', [0]);
    const gone = await deleteSignup(fx.db, fx.actor, signupId);
    if (!gone.ok) throw new Error(gone.error.message);
    const r = await listSlots(fx.db, fx.actor, signupId);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  it('refuses an organizer who is not in the workspace', async () => {
    const { signupId } = await makeSignup(fx, 'List slots private', [0]);
    const stranger: Actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'stranger@example.test',
      workspaceIds: [],
      workspaceRoles: {},
    };
    await expect(listSlots(fx.db, stranger, signupId)).rejects.toMatchObject({
      serviceError: { code: 'forbidden' },
    });
  });
});

describe('updateSlot capacity validation (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('rejects lowering capacity below total committed quantity', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Capacity quantity test', 5);

    // One commitment with quantity=3 → total quantity in use is 3.
    const committed = await commitToSlot(fx.db, slotId, {
      name: 'Alice',
      email: 'alice-qty@example.test',
      quantity: 3,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);

    // Lowering to 2 should be rejected because sum(quantity)=3 > 2.
    const result = await updateSlot(fx.db, fx.actor, slotId, { capacity: 2 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toStrictEqual({
      code: 'conflict',
      message: 'capacity (2) is less than active quantity (3)',
      field: 'capacity',
      received: 2,
      suggestion: 'cancel some commitments before lowering capacity',
      details: { reason: 'capacity_below_taken', taken: 3 },
    });
  });

  it('allows lowering capacity to exactly the total committed quantity', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Capacity exact match test', 5);

    const committed = await commitToSlot(fx.db, slotId, {
      name: 'Bob',
      email: 'bob-qty@example.test',
      quantity: 3,
    });
    if (!committed.ok) throw new Error(`commitToSlot failed: ${committed.error.message}`);

    // Lowering to exactly 3 should succeed (3 is not > 3).
    const result = await updateSlot(fx.db, fx.actor, slotId, { capacity: 3 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.capacity).toBe(3);
  });
});

describe('the largest capacity (db)', () => {
  // The top of a Postgres 4-byte integer, the type of slots.capacity.
  const TOP = 2147483647;
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  // The writes tested below, each with the field its refusal names.
  const writes: [
    by: string,
    field: string,
    write: (
      at: { signupId: string; slotId: string },
      capacity: number,
    ) => Promise<Result<Slot | Slot[], ServiceError>>,
  ][] = [
    [
      'addSlot',
      'capacity',
      ({ signupId }, capacity) => addSlot(fx.db, fx.actor, signupId, { capacity }),
    ],
    [
      'addSlotsBulk',
      'rows.0.capacity',
      ({ signupId }, capacity) => addSlotsBulk(fx.db, fx.actor, signupId, { rows: [{ capacity }] }),
    ],
    [
      'addSlotsBulk, second to a good row,',
      'rows.1.capacity',
      ({ signupId }, capacity) =>
        addSlotsBulk(fx.db, fx.actor, signupId, { rows: [{ capacity: 8 }, { capacity }] }),
    ],
    [
      'updateSlot',
      'capacity',
      ({ slotId }, capacity) => updateSlot(fx.db, fx.actor, slotId, { capacity }),
    ],
    [
      'updateSlotsBulk',
      'slots.0.capacity',
      ({ signupId, slotId }, capacity) =>
        updateSlotsBulk(fx.db, fx.actor, signupId, { slots: [{ slotId, capacity }] }),
    ],
  ];

  const stored = async (signupId: string) =>
    listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));

  it.each(writes)(
    '%s refuses one more, naming %s, and writes nothing',
    async (_by, field, write) => {
      const at = await makeOpenSignupWithSlot(fx, 'One past the top', 5);
      const before = await stored(at.signupId);

      expect(await write(at, TOP + 1)).toMatchObject({
        ok: false,
        error: { code: 'invalid_input', field },
      });
      expect(await stored(at.signupId)).toEqual(before);
    },
  );

  it.each(writes)('%s saves it, and answers with it', async (_by, _field, write) => {
    const at = await makeOpenSignupWithSlot(fx, 'At the top', 5);
    const result = await write(at, TOP);
    if (!result.ok) throw new Error(result.error.message);

    const full = (await stored(at.signupId)).filter((s) => s.capacity === TOP);
    expect(full).toHaveLength(1);
    // One slot, or a list of them from the bulk writes.
    expect([result.value].flat()).toContainEqual(full[0]);
  });
});

describe('an update with nothing in it (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  /** What a save would leave a mark on: the slot's row and the signup's activity. */
  async function traces(signupId: string, slotId: string) {
    const [slot] = await fx.db.select().from(slots).where(eq(slots.id, slotId));
    if (!slot) throw new Error('slot not found');
    const entries = await fx.db
      .select()
      .from(activity)
      .where(eq(activity.signupId, signupId))
      .orderBy(activity.id);
    return { slot, entries };
  }

  it.each([
    ['no keys', {}],
    ['a key that is undefined', { status: undefined }],
    ['values that name no field', { values: {} }],
  ])('is refused when it has %s, and leaves no trace', async (_what, update) => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Nothing to save', 2);
    const before = await traces(signupId, slotId);

    const result = await updateSlot(fx.db, fx.actor, slotId, update);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toStrictEqual({
      code: 'invalid_input',
      message: 'nothing to update',
      suggestion: 'pass values, capacity or status',
    });
    const after = await traces(signupId, slotId);
    expect(after.slot.updatedAt).toEqual(before.slot.updatedAt);
    expect(after.entries).toEqual(before.entries);
  });

  it('does not get in the way of an update that sets one thing only', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Close it', 2);
    const before = await traces(signupId, slotId);

    const result = await updateSlot(fx.db, fx.actor, slotId, { status: 'closed' });

    if (!result.ok) throw new Error(result.error.message);
    const after = await traces(signupId, slotId);
    expect(after.slot).toMatchObject({ status: 'closed', capacity: 2 });
    expect(result.value).toEqual(after.slot);
    expect(after.entries).toHaveLength(before.entries.length + 1);
  });
});

describe('addSlot order (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('appends one past the highest order when none is given', async () => {
    const { signupId } = await makeSignup(fx, 'Append order', [0, 1, 2]);
    for (const name of ['d', 'e']) {
      const r = await addSlot(fx.db, fx.actor, signupId, { values: { what: name } });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await shown(fx, signupId)).toEqual({
      names: ['a', 'b', 'c', 'd', 'e'],
      sortOrders: [0, 1, 2, 3, 4],
    });
  });

  it('keeps slots in the order they were added, whatever dates they are given', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Same-second adds');
    // Added within the same second. With epoch seconds for an order the two
    // tied, and the later, earlier-dated slot sorted first on slot_at.
    const first = await addSlot(fx.db, fx.actor, signupId, { values: { day: '2026-05-02' } });
    const second = await addSlot(fx.db, fx.actor, signupId, { values: { day: '2026-05-01' } });
    if (!first.ok || !second.ok) throw new Error('slot setup failed');
    // Exact orders, so a time-based default fails this whether or not the two
    // adds fall in the same second.
    expect([first.value.sortOrder, second.value.sortOrder]).toEqual([0, 1]);
    const rows = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(rows.map((r) => r.id)).toEqual([first.value.id, second.value.id]);
  });

  it('an add queued behind another reads the order it left', async () => {
    const { signupId } = await makeSignup(fx, 'Concurrent appends', [0]);
    let second: ReturnType<typeof addSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const first = await addSlot(tx as unknown as Db, fx.actor, signupId, {
        values: { what: 'b' },
      });
      expect(first.ok, JSON.stringify(first)).toBe(true);
      // Cannot see `b`, since the first add has not committed.
      second = addSlot(fx.db, fx.actor, signupId, { values: { what: 'c' } });
      await untilServiceBlockedOn(fx.db, tx, second);
    });
    await held.finally(() => settle(second));
    const r = await second!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'b', 'c'], sortOrders: [0, 1, 2] });
  });

  it('does not tie with a drag reorder saved one slot at a time', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Add during drag', [0, 1, 2]);
    // A client renumbering one slot at a time (as the builder's drag did
    // before #326) moves c to the top, with an add landing after the first
    // of them.
    const move = (name: string, sortOrder: number) =>
      updateSlot(fx.db, fx.actor, idOf(name), { sortOrder });
    expect((await move('c', 0)).ok).toBe(true);
    const added = await addSlot(fx.db, fx.actor, signupId, { values: { what: 'new' } });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect((await move('a', 1)).ok).toBe(true);
    expect((await move('b', 2)).ok).toBe(true);
    // max + 1 read a:0, b:1, c:0 and gave the new slot 2, which b then took.
    expect(await shown(fx, signupId)).toEqual({
      names: ['c', 'a', 'b', 'new'],
      sortOrders: [0, 1, 2, 3],
    });
  });

  it('a slot at the top of the order column does not stop the next add', async () => {
    const { signupId } = await makeSignup(fx, 'Order at the top', [0]);
    const top = 2_147_483_647;
    const pinned = await addSlot(fx.db, fx.actor, signupId, {
      values: { what: 'last' },
      sortOrder: top,
    });
    expect(pinned.ok, JSON.stringify(pinned)).toBe(true);
    // One past it is out of range for the column; the add ties there instead.
    const r = await addSlot(fx.db, fx.actor, signupId, { values: { what: 'after' } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok) expect(r.value.sortOrder).toBe(top);
    const bulk = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'bulk 1' } }, { values: { what: 'bulk 2' } }],
    });
    expect(bulk.ok, JSON.stringify(bulk)).toBe(true);
  });

  it('records one slot.created row that names only the slot', async () => {
    const { signupId } = await makeSignup(fx, 'Single add activity', [0]);
    const r = await addSlot(fx.db, fx.actor, signupId, { values: { what: 'b' } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
    const created = acts.filter((a) => a.eventType === 'slot.created');
    expect(created.map((a) => a.payload)).toEqual([{ slotId: r.value.id }]);
  });

  it('refuses a sortOrder past the top of the order column as invalid_input', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Order out of range', [0]);
    const added = await addSlot(fx.db, fx.actor, signupId, {
      values: { what: 'far' },
      sortOrder: 3_000_000_000,
    });
    const updated = await updateSlot(fx.db, fx.actor, idOf('a'), { sortOrder: 3_000_000_000 });
    for (const r of [added, updated]) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid_input');
        expect(r.error.field).toBe('sortOrder');
      }
    }
  });
});

describe('addSlotsBulk beforeSlotId (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('puts a slot in front of the first one', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Before first', [0, 1, 2]);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'new' } }],
      beforeSlotId: idOf('a'),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((s) => s.sortOrder)).toEqual([0]);
    expect(await shown(fx, signupId)).toEqual({
      names: ['new', 'a', 'b', 'c'],
      sortOrders: [0, 1, 2, 3],
    });
  });

  it('puts several slots in front of a middle one, in the order given', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Before middle', [0, 1, 2]);
    const untouched = (await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId)))[0]!;
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'x' } }, { values: { what: 'y' } }, { values: { what: 'z' } }],
      beforeSlotId: idOf('b'),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    // The returned rows carry the order they ended up with, not the one they
    // were inserted under.
    expect(r.value.map((s) => [what(s), s.sortOrder])).toEqual([
      ['x', 1],
      ['y', 2],
      ['z', 3],
    ]);
    expect(await shown(fx, signupId)).toEqual({
      names: ['a', 'x', 'y', 'z', 'b', 'c'],
      sortOrders: [0, 1, 2, 3, 4, 5],
    });
    // Slot a kept its order, so the renumbering left its row alone.
    const after = (await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId)))[0]!;
    expect(after.id).toBe(untouched.id);
    expect(after.updatedAt.getTime()).toBe(untouched.updatedAt.getTime());
  });

  it('lands first when every existing slot is tied at 0', async () => {
    // The bug in #250: a new slot sent with sortOrder 0 tied with the first
    // slot, lost the createdAt tiebreak and showed second.
    const { signupId, idOf } = await makeSignup(fx, 'Tied', [0, 0, 0]);
    const before = await shown(fx, signupId);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'new' } }],
      beforeSlotId: idOf(String(before.names[0])),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({
      names: ['new', ...before.names],
      sortOrders: [0, 1, 2, 3],
    });
  });

  it('closes the gaps when existing orders are sparse', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Sparse', [10, 1_700_000_000, 1_700_000_050]);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'new' } }],
      beforeSlotId: idOf('c'),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({
      names: ['a', 'b', 'new', 'c'],
      sortOrders: [0, 1, 2, 3],
    });
  });

  it('refuses an id that is not a slot of this signup, and writes nothing', async () => {
    const { signupId } = await makeSignup(fx, 'Unknown target', [0, 1]);
    const other = await makeSignup(fx, 'Someone else', [0]);
    for (const beforeSlotId of ['slot_nope', other.idOf('a')]) {
      const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { what: 'new' } }],
        beforeSlotId,
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'invalid_input', field: 'beforeSlotId' });
      expect(r.error.suggestion).toContain('get_signup');
    }
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'b'], sortOrders: [0, 1] });
    expect(await shown(fx, other.signupId)).toEqual({ names: ['a'], sortOrders: [0] });
    const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
    expect(acts.filter((a) => a.eventType === 'slot.created')).toHaveLength(0);
  });

  it('refuses beforeSlotId together with a row sortOrder', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Both', [0, 1]);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'new' } }, { values: { what: 'newer' }, sortOrder: 0 }],
      beforeSlotId: idOf('a'),
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ code: 'invalid_input', field: 'rows.1.sortOrder' });
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'b'], sortOrders: [0, 1] });
  });

  it('still appends at the end without beforeSlotId', async () => {
    const { signupId } = await makeSignup(fx, 'Append', [0, 0, 7]);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'x' } }, { values: { what: 'y' } }],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((s) => s.sortOrder)).toEqual([8, 9]);
    // Nothing that was already there moved.
    expect((await shown(fx, signupId)).sortOrders).toEqual([0, 0, 7, 8, 9]);
  });

  it('an append and an insert-before running at once leave no tied orders', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Race', [0, 1, 2]);
    const [a, b] = await Promise.all([
      addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { what: 'end1' } }, { values: { what: 'end2' } }],
      }),
      addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { what: 'top1' } }, { values: { what: 'top2' } }],
        beforeSlotId: idOf('a'),
      }),
    ]);
    expect(a.ok, JSON.stringify(a)).toBe(true);
    expect(b.ok, JSON.stringify(b)).toBe(true);
    // Whichever took the signup lock first, the result is the same.
    expect(await shown(fx, signupId)).toEqual({
      names: ['top1', 'top2', 'a', 'b', 'c', 'end1', 'end2'],
      sortOrders: [0, 1, 2, 3, 4, 5, 6],
    });
  });

  it('a slot deleted or added without the lock leaves a gap or lands last, not a tie', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Stale list', [0, 1, 2]);
    // A list gone stale before the renumbering. Only `deleteSlot` can still get
    // in ahead of one, since `addSlot` queues on the signup lock now; the add
    // stays to pin what the renumbering does with a row it was not given.
    const stale = [idOf('c'), idOf('b'), idOf('a')];
    expect((await deleteSlot(fx.db, fx.actor, idOf('b'), { force: true })).ok).toBe(true);
    expect((await addSlot(fx.db, fx.actor, signupId, { values: { what: 'late' } })).ok).toBe(true);

    await fx.db.transaction((tx) => writeOrder(tx, slots, signupId, stale));

    const after = await shown(fx, signupId);
    expect(after.names).toEqual(['c', 'a', 'late']);
    expect(after.sortOrders.slice(0, 2)).toEqual([0, 2]);
    expect(new Set(after.sortOrders).size).toBe(3);
  });

  it('waits for a delete in flight, and refuses if the target is the slot that went', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Delete race', [0, 1, 2]);
    let adding: ReturnType<typeof addSlotsBulk> | undefined;
    await fx.db.transaction(async (tx) => {
      // What `deleteSlot` does, held open: it takes the slot row, not the signup.
      await tx.delete(slots).where(eq(slots.id, idOf('b')));
      adding = addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { what: 'x' } }],
        beforeSlotId: idOf('b'),
      });
      adding.catch(() => undefined);
      // Long enough for the add to read the slots. Reading without locking the
      // rows would still see `b` and carry on as if it were there.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const r = await adding!;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'invalid_input', field: 'beforeSlotId' });
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'c'], sortOrders: [0, 2] });
  });

  it('does not deadlock with someone signing up for a slot that has to move', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Commit race', [0, 1]);
    const at = { signupId, workspaceId: fx.workspaceId, slotId: idOf('a') };
    const r = await whileSigningUp(fx.db, at, () =>
      addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { what: 'top' } }],
        beforeSlotId: idOf('a'),
      }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await shown(fx, signupId)).names).toEqual(['top', 'a', 'b']);
  });

  it('records one slot.created row that names the slot it went in front of', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Activity', [0, 1]);
    const target = idOf('b');
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { what: 'x' } }, { values: { what: 'y' } }],
      beforeSlotId: target,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
    const createdEvents = acts.filter((a) => a.eventType === 'slot.created');
    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]!.payload).toMatchObject({
      count: 2,
      bulk: true,
      slotIds: r.value.map((s) => s.id),
      beforeSlotId: target,
    });
  });
});

describe('reorderSlots (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  async function reorderEvents(signupId: string) {
    const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
    return acts.filter((a) => a.eventType === 'slot.reordered');
  }

  it('numbers the slots 0..n-1 in the order given, and the listing follows', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reverse', [0, 1, 2]);
    const r = await reorderSlots(fx.db, fx.actor, signupId, {
      slotIds: [idOf('c'), idOf('b'), idOf('a')],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    // The result is the new order, with the numbers the slots ended up with.
    expect(r.value.map((s) => [what(s), s.sortOrder])).toEqual([
      ['c', 0],
      ['b', 1],
      ['a', 2],
    ]);
    expect(await shown(fx, signupId)).toEqual({
      names: ['c', 'b', 'a'],
      sortOrders: [0, 1, 2],
    });
  });

  it('works when every slot starts tied at 0', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder tied', [0, 0, 0]);
    const r = await reorderSlots(fx.db, fx.actor, signupId, {
      slotIds: [idOf('c'), idOf('a'), idOf('b')],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({
      names: ['c', 'a', 'b'],
      sortOrders: [0, 1, 2],
    });
  });

  it('closes the gaps when the starting orders are sparse', async () => {
    const { signupId, idOf } = await makeSignup(
      fx,
      'Reorder sparse',
      [10, 1_700_000_000, 1_700_000_050],
    );
    const r = await reorderSlots(fx.db, fx.actor, signupId, {
      slotIds: [idOf('b'), idOf('c'), idOf('a')],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({
      names: ['b', 'c', 'a'],
      sortOrders: [0, 1, 2],
    });
  });

  it('succeeds when the order already matches', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder same', [0, 1, 2]);
    const r = await reorderSlots(fx.db, fx.actor, signupId, {
      slotIds: [idOf('a'), idOf('b'), idOf('c')],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await shown(fx, signupId)).toEqual({
      names: ['a', 'b', 'c'],
      sortOrders: [0, 1, 2],
    });
  });

  it('refuses a list that is not exactly the slots of the signup, and writes nothing', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder refused', [0, 5, 5]);
    const other = await makeSignup(fx, 'Reorder neighbour', [0]);
    const before = await shown(fx, signupId);
    const [a, b, c] = [idOf('a'), idOf('b'), idOf('c')];
    const foreign = other.idOf('a');
    const cases: { slotIds: string[]; details: Record<string, string[]> }[] = [
      { slotIds: [c, a], details: { missing: [b] } },
      { slotIds: [c, b, a, c], details: { duplicates: [c] } },
      { slotIds: [c, b, a, 'slot_nope'], details: { unknown: ['slot_nope'] } },
      { slotIds: [c, b, a, foreign], details: { unknown: [foreign] } },
      // Swapping one of its own for someone else's is both at once.
      { slotIds: [c, b, foreign], details: { missing: [a], unknown: [foreign] } },
    ];
    for (const { slotIds, details } of cases) {
      const r = await reorderSlots(fx.db, fx.actor, signupId, { slotIds });
      expect(r.ok, JSON.stringify(slotIds)).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'invalid_input', field: 'slotIds' });
      expect(r.error.details).toEqual({ reason: 'slot_ids_mismatch', ...details });
      expect(r.error.suggestion).toContain('get_signup');
    }
    expect(await shown(fx, signupId)).toEqual(before);
    expect(await shown(fx, other.signupId)).toEqual({ names: ['a'], sortOrders: [0] });
    expect(await reorderEvents(signupId)).toHaveLength(0);
    expect(await reorderEvents(other.signupId)).toHaveLength(0);
  });

  it('refuses an empty list and a signup that does not exist', async () => {
    const { signupId } = await makeSignup(fx, 'Reorder empty', [0]);
    const empty = await reorderSlots(fx.db, fx.actor, signupId, { slotIds: [] });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatchObject({ code: 'invalid_input', field: 'slotIds' });
    const gone = await reorderSlots(fx.db, fx.actor, 'sig_nope', { slotIds: ['slot_1'] });
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.error.code).toBe('not_found');
  });

  it('refuses a viewer', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder viewer', [0, 1]);
    // requireWorkspaceWrite reads actor.workspaceRoles, so no member row is needed.
    const viewer: Actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'viewer@example.test',
      workspaceIds: [fx.workspaceId],
      workspaceRoles: { [fx.workspaceId]: 'viewer' },
    };
    await expect(
      reorderSlots(fx.db, viewer, signupId, { slotIds: [idOf('b'), idOf('a')] }),
    ).rejects.toMatchObject({ serviceError: { code: 'forbidden' } });
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'b'], sortOrders: [0, 1] });
    expect(await reorderEvents(signupId)).toHaveLength(0);
  });

  it('does not deadlock with someone signing up for a slot that has to move', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder commit race', [0, 1]);
    const at = { signupId, workspaceId: fx.workspaceId, slotId: idOf('a') };
    const r = await whileSigningUp(fx.db, at, () =>
      reorderSlots(fx.db, fx.actor, signupId, { slotIds: [idOf('b'), idOf('a')] }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await shown(fx, signupId)).names).toEqual(['b', 'a']);
  });

  it('waits for a delete in flight, then refuses the list that still names the slot', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder delete race', [0, 1, 2]);
    const wanted = [idOf('c'), idOf('b'), idOf('a')];
    let moving: ReturnType<typeof reorderSlots> | undefined;
    await fx.db.transaction(async (tx) => {
      // What `deleteSlot` does, held open: it takes the slot row, not the signup.
      await tx.delete(slots).where(eq(slots.id, idOf('b')));
      moving = reorderSlots(fx.db, fx.actor, signupId, { slotIds: wanted });
      moving.catch(() => undefined);
      // Long enough for the reorder to read the slots. Reading without locking
      // the rows would still see `b`, accept the list, and record an order
      // that names a slot which no longer exists.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const r = await moving!;
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatchObject({
        code: 'invalid_input',
        field: 'slotIds',
        details: { unknown: [idOf('b')] },
      });
    }
    expect(await shown(fx, signupId)).toEqual({ names: ['a', 'c'], sortOrders: [0, 2] });
    const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
    expect(acts.filter((a) => a.eventType === 'slot.reordered')).toHaveLength(0);
  });

  it('records one slot.reordered row that carries the new order', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder activity', [0, 1, 2]);
    const slotIds = [idOf('b'), idOf('a'), idOf('c')];
    const r = await reorderSlots(fx.db, fx.actor, signupId, { slotIds });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const events = await reorderEvents(signupId);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ slotIds });
    expect(events[0]!.actorId).toBe(fx.organizerId);
  });

  it('a reorder and an append running at once leave no tied orders', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Reorder race', [0, 1, 2]);
    const [reordered, appended] = await Promise.all([
      reorderSlots(fx.db, fx.actor, signupId, { slotIds: [idOf('c'), idOf('b'), idOf('a')] }),
      addSlotsBulk(fx.db, fx.actor, signupId, { rows: [{ values: { what: 'end' } }] }),
    ]);
    // The append has nothing to be refused for, whoever takes the lock first.
    expect(appended.ok, JSON.stringify(appended)).toBe(true);
    if (!appended.ok) return;
    if (reordered.ok) {
      // The reorder went first, and the append landed after the new numbers.
      expect(await shown(fx, signupId)).toEqual({
        names: ['c', 'b', 'a', 'end'],
        sortOrders: [0, 1, 2, 3],
      });
    } else {
      // The append went first, so the reorder's list was one slot short.
      expect(reordered.error).toMatchObject({ code: 'invalid_input', field: 'slotIds' });
      expect(reordered.error.details).toEqual({
        reason: 'slot_ids_mismatch',
        missing: [appended.value[0]!.id],
      });
      expect(await shown(fx, signupId)).toEqual({
        names: ['a', 'b', 'c', 'end'],
        sortOrders: [0, 1, 2, 3],
      });
      expect(await reorderEvents(signupId)).toHaveLength(0);
    }
  });
});

const DATE = { fieldType: 'date' } as const;

/** A signup with two date fields, anchored on `day`, and a text field. */
async function makeDatedSignup(fx: Fixture, title: string) {
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    { title },
    {
      template: {
        id: 'lock-test',
        fields: [
          { ref: 'day', label: 'Day', fieldType: 'date', sortOrder: 0, config: DATE },
          { ref: 'day2', label: 'Day 2', fieldType: 'date', sortOrder: 1, config: DATE },
          {
            ref: 'note',
            label: 'Note',
            fieldType: 'text',
            sortOrder: 2,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: [],
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  const signupId = created.value.id;
  expect(created.value.settings).toMatchObject({ reminderFromFieldRef: 'day' });
  const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, signupId));
  const fieldId = (ref: string) => fields.find((f) => f.ref === ref)!.id;
  return { signupId, fieldId };
}

// The field and settings services hold the signup `for no key update`, which
// does not wait for a slot insert in flight the way `for update` did (the
// insert's signup_id foreign key only key-shares the row). So the services that
// insert or edit slots queue on the signup lock themselves, and read the fields
// and the anchor under it. The holder below is the real service, run inside a
// transaction held open: its own transaction becomes a savepoint, and its locks
// and writes stay uncommitted until the outer one ends. It runs as a second
// organizer, because `recordActivity` touches the actor's organizers row and
// two services run by one person would meet there, lock or no lock.
describe('slot writes and the signup lock (db)', () => {
  let fx: Fixture;
  let colleague: Extract<Actor, { kind: 'organizer' }>;

  beforeAll(async () => {
    fx = await setupWorkspace();
    const id = makeId('org');
    const email = `colleague-${id.slice(-8).toLowerCase()}@example.test`;
    await fx.db.insert(organizers).values({ id, email, name: 'Colleague' });
    await fx.db.insert(workspaceMembers).values({
      id: makeId('mem'),
      workspaceId: fx.workspaceId,
      organizerId: id,
      role: 'editor',
      status: 'active',
    });
    colleague = {
      kind: 'organizer',
      id,
      email,
      workspaceIds: [fx.workspaceId],
      workspaceRoles: { [fx.workspaceId]: 'editor' },
    };
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
    await fx.db.delete(organizers).where(eq(organizers.id, colleague.id));
  });

  it('addSlot waits for a field delete in flight, and refuses a value for that field', async () => {
    const { signupId, fieldId } = await makeDatedSignup(fx, 'Add during field delete');
    let adding: ReturnType<typeof addSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const gone = await deleteField(tx as unknown as Db, colleague, fieldId('note'));
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      // Still sees `note`, since the delete has not committed.
      adding = addSlot(fx.db, fx.actor, signupId, {
        values: { day: '2026-05-10', note: 'bring a torch' },
      });
      await untilServiceBlockedOn(fx.db, tx, adding);
    });
    await held.finally(() => settle(adding));
    const r = await adding!;
    // Validated against the fields as the delete left them. Had the insert gone
    // ahead, the delete's strip of `note` from every slot would have missed it.
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'invalid_input', field: 'note' });
    expect(await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).toEqual([]);
  });

  it('addSlot waits for an anchor move in flight, and takes slot_at from the new one', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Add during anchor move');
    let adding: ReturnType<typeof addSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const moved = await updateSignup(tx as unknown as Db, colleague, signupId, {
        settings: { reminderFromFieldRef: 'day2' },
      });
      expect(moved.ok, JSON.stringify(moved)).toBe(true);
      // Its rebuild of slot_at has run, and cannot see a row inserted from here.
      adding = addSlot(fx.db, fx.actor, signupId, {
        values: { day: '2026-05-10', day2: '2026-07-04' },
      });
      await untilServiceBlockedOn(fx.db, tx, adding);
    });
    await held.finally(() => settle(adding));
    const r = await adding!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [row] = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(row?.slotAt?.toISOString()).toBe('2026-07-04T12:00:00.000Z');
  });

  it('addSlotsBulk takes slot_at from the anchor an update in flight moves to', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Bulk add during anchor move');
    let adding: ReturnType<typeof addSlotsBulk> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const moved = await updateSignup(tx as unknown as Db, colleague, signupId, {
        settings: { reminderFromFieldRef: 'day2' },
      });
      expect(moved.ok, JSON.stringify(moved)).toBe(true);
      adding = addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [
          { values: { day: '2026-05-10', day2: '2026-07-04' } },
          { values: { day: '2026-05-11', day2: '2026-07-05' } },
        ],
      });
      await untilServiceBlockedOn(fx.db, tx, adding);
    });
    await held.finally(() => settle(adding));
    const r = await adding!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const rows = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(rows.map((s) => s.slotAt?.toISOString())).toEqual([
      '2026-07-04T12:00:00.000Z',
      '2026-07-05T12:00:00.000Z',
    ]);
  });

  it('addSlotsBulk refuses a value for a field that a delete in flight removes', async () => {
    const { signupId, fieldId } = await makeDatedSignup(fx, 'Bulk add during field delete');
    let adding: ReturnType<typeof addSlotsBulk> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const gone = await deleteField(tx as unknown as Db, colleague, fieldId('note'));
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      adding = addSlotsBulk(fx.db, fx.actor, signupId, {
        rows: [{ values: { day: '2026-05-10', note: 'bring a torch' } }],
      });
      await untilServiceBlockedOn(fx.db, tx, adding);
    });
    await held.finally(() => settle(adding));
    const r = await adding!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'invalid_input', field: 'note' });
    expect(await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).toEqual([]);
  });

  it('addSlot queued behind a signup delete is not_found, and inserts nothing', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Add during signup delete');
    let adding: ReturnType<typeof addSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      // The soft delete's update holds the signup row the way the lock does.
      const gone = await deleteSignup(tx as unknown as Db, colleague, signupId);
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      // Still sees a live signup, since the delete has not committed.
      adding = addSlot(fx.db, fx.actor, signupId, { values: { day: '2026-05-10' } });
      await untilServiceBlockedOn(fx.db, tx, adding);
    });
    await held.finally(() => settle(adding));
    const r = await adding!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'not_found' });
    expect(await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId))).toEqual([]);
  });

  it('updateSlot waits for a field delete in flight, and refuses a value for that field', async () => {
    const { signupId, fieldId } = await makeDatedSignup(fx, 'Edit during field delete');
    const slot = await addSlot(fx.db, fx.actor, signupId, {
      values: { day: '2026-05-10', note: 'bring a torch' },
    });
    if (!slot.ok) throw new Error('slot setup failed');
    let editing: ReturnType<typeof updateSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const gone = await deleteField(tx as unknown as Db, colleague, fieldId('note'));
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      // Still sees `note`, since the delete has not committed.
      editing = updateSlot(fx.db, fx.actor, slot.value.id, {
        values: { day: '2026-05-11', note: 'bring two torches' },
      });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));
    const r = await editing!;
    // Checked against the fields as the delete left them. Written anyway, the
    // edit put back the value the delete had just stripped from every slot.
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'invalid_input', field: 'note' });
    const [row] = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(row?.values).toEqual({ day: '2026-05-10' });
  });

  it('updateSlot waits for an anchor move in flight, and takes slot_at from the new one', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Edit during anchor move');
    const slot = await addSlot(fx.db, fx.actor, signupId, {
      values: { day: '2026-05-10', day2: '2026-07-04' },
    });
    if (!slot.ok) throw new Error('slot setup failed');
    let editing: ReturnType<typeof updateSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const moved = await updateSignup(tx as unknown as Db, colleague, signupId, {
        settings: { reminderFromFieldRef: 'day2' },
      });
      expect(moved.ok, JSON.stringify(moved)).toBe(true);
      editing = updateSlot(fx.db, fx.actor, slot.value.id, {
        values: { day: '2026-05-11', day2: '2026-07-05' },
      });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));
    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    // From `day2`, the anchor the move left. The rebuild the move ran had
    // already passed this slot, so nothing else would have fixed it.
    const [row] = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(row?.slotAt?.toISOString()).toBe('2026-07-05T12:00:00.000Z');
  });

  it('updateSlot waits for someone signing up, and counts their place', async () => {
    const { slotId } = await makeOpenSignupWithSlot(fx, 'Lower capacity during sign-up', 5);
    let editing: ReturnType<typeof updateSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const committed = await commitToSlot(tx as unknown as Db, slotId, {
        name: 'Pat Example',
        email: 'pat-capacity@example.test',
        quantity: 3,
      });
      expect(committed.ok, JSON.stringify(committed)).toBe(true);
      // Counts no one yet, since the sign-up has not committed.
      editing = updateSlot(fx.db, fx.actor, slotId, { capacity: 2 });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));
    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('conflict');
      expect(r.error.message).toContain('active quantity (3)');
    }
    const [row] = await fx.db.select().from(slots).where(eq(slots.id, slotId));
    expect(row?.capacity).toBe(5);
  });

  it('updateSlot queued behind a slot delete is not_found', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Edit during slot delete');
    const slot = await addSlot(fx.db, fx.actor, signupId, { values: { day: '2026-05-10' } });
    if (!slot.ok) throw new Error('slot setup failed');
    let editing: ReturnType<typeof updateSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const gone = await deleteSlot(tx as unknown as Db, colleague, slot.value.id, { force: true });
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      editing = updateSlot(fx.db, fx.actor, slot.value.id, { capacity: 4 });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));
    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'not_found' });
  });

  it('updateSlot queued behind a signup delete is not_found, and writes nothing', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Edit during signup delete');
    const slot = await addSlot(fx.db, fx.actor, signupId, { values: { day: '2026-05-10' } });
    if (!slot.ok) throw new Error('slot setup failed');
    let editing: ReturnType<typeof updateSlot> | undefined;
    const held = fx.db.transaction(async (tx) => {
      const gone = await deleteSignup(tx as unknown as Db, colleague, signupId);
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      editing = updateSlot(fx.db, fx.actor, slot.value.id, { values: { day: '2026-05-11' } });
      await untilServiceBlockedOn(fx.db, tx, editing);
    });
    await held.finally(() => settle(editing));
    const r = await editing!;
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'not_found' });
    const [row] = await listSlotsForSignup(fx.db, await signupRef(fx.db, signupId));
    expect(row?.values).toEqual({ day: '2026-05-10' });
  });

  it('updateSlot does not deadlock with someone signing up for the same slot', async () => {
    const { signupId, slotId } = await makeOpenSignupWithSlot(fx, 'Edit during sign-up', 5);
    const r = await whileSigningUp(fx.db, { signupId, workspaceId: fx.workspaceId, slotId }, () =>
      updateSlot(fx.db, fx.actor, slotId, { capacity: 4 }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (r.ok) expect(r.value.capacity).toBe(4);
  });
});

describe('adding slots in one insert (db)', () => {
  let fx: Fixture;
  // A client of its own with a debug hook, as in src/app/query-budget.db.test.ts,
  // so the count is every statement the service sends, BEGIN and COMMIT
  // included. The array-type lookup postgres.js runs once per connection is
  // left out, so the count doesn't depend on how warm the pool is.
  let statements = 0;
  const countingClient = postgres(getEnv().DATABASE_URL, {
    max: 1,
    prepare: false,
    connection: SESSION_SETTINGS,
    debug: (_connection, query) => {
      if (!query.includes('pg_catalog.pg_type')) statements += 1;
    },
  });
  const countingDb: Db = drizzle(countingClient, { schema, casing: 'snake_case' });

  async function countStatements(run: () => Promise<unknown>): Promise<number> {
    statements = 0;
    await run();
    return statements;
  }

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await countingClient.end();
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  it('addSlotsBulk sends as many statements for 500 rows as for 1', async () => {
    const { signupId } = await makeSignup(fx, 'Bulk statement count', [0]);
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ values: { what: `row ${i}` } }));

    let one: Awaited<ReturnType<typeof addSlotsBulk>> | undefined;
    const forOne = await countStatements(async () => {
      one = await addSlotsBulk(countingDb, fx.actor, signupId, { rows: rows(1) });
    });
    let many: Awaited<ReturnType<typeof addSlotsBulk>> | undefined;
    const forMany = await countStatements(async () => {
      many = await addSlotsBulk(countingDb, fx.actor, signupId, { rows: rows(500) });
    });
    expect(one?.ok, JSON.stringify(one)).toBe(true);
    expect(many?.ok).toBe(true);
    if (many?.ok) expect(many.value).toHaveLength(500);
    expect(forMany).toBe(forOne);
  });

  it('gives rows with the same values different refs, in one add and the next', async () => {
    const { signupId } = await makeSignup(fx, 'Clashing refs', []);
    const bulk = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [
        { values: { what: 'Snacks' } },
        { values: { what: 'Snacks' } },
        { values: { what: 'Snacks' } },
      ],
    });
    if (!bulk.ok) throw new Error(JSON.stringify(bulk));
    expect(bulk.value.map((s) => s.ref)).toEqual(['snacks', 'snacks-2', 'snacks-3']);

    const single = await addSlot(fx.db, fx.actor, signupId, { values: { what: 'Snacks' } });
    if (!single.ok) throw new Error(JSON.stringify(single));
    expect(single.value.ref).toBe('snacks-4');
  });

  it('returns the bulk rows in the order given, and splices them in front of beforeSlotId', async () => {
    const { signupId, idOf } = await makeSignup(fx, 'Bulk splice', [0, 1]);
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      beforeSlotId: idOf('b'),
      rows: ['x', 'y', 'z'].map((name) => ({ values: { what: name } })),
    });
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.value.map(what)).toEqual(['x', 'y', 'z']);
    expect((await shown(fx, signupId)).names).toEqual(['a', 'x', 'y', 'z', 'b']);
  });

  it('createSignup with a 200-slot template creates every slot, in template order', async () => {
    const created = await createSignup(
      fx.db,
      fx.actor,
      fx.workspaceId,
      { title: 'Big template' },
      {
        template: {
          id: 'big-template',
          fields: [
            {
              ref: 'what',
              label: 'What',
              fieldType: 'text',
              sortOrder: 0,
              config: { fieldType: 'text', maxLength: 200 },
            },
          ],
          // Every other slot has the same name, so half the refs clash.
          slots: Array.from({ length: 200 }, (_, i) => ({
            capacity: 1,
            values: { what: i % 2 === 0 ? 'Same' : `Slot ${i}` },
          })),
        },
      },
    );
    if (!created.ok) throw new Error(JSON.stringify(created));
    const rows = await listSlotsForSignup(fx.db, await signupRef(fx.db, created.value.id));
    expect(rows).toHaveLength(200);
    expect(rows.map((r) => r.sortOrder)).toEqual(Array.from({ length: 200 }, (_, i) => i));
    expect(rows.map(what)).toEqual(
      Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 'Same' : `Slot ${i}`)),
    );
    expect(new Set(rows.map((r) => r.ref)).size).toBe(200);
  });
});

describe('an update merges the values it names (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  const START = { note: '22', day: '2026-05-01', day2: '2026-05-02' };

  /** A dated signup with a slot for each of `values`, reminders on `day`. */
  async function withSlots(title: string, ...values: Record<string, unknown>[]) {
    const { signupId } = await makeDatedSignup(fx, title);
    const added = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: values.map((v) => ({ values: v })),
    });
    if (!added.ok) throw new Error(added.error.message);
    return { signupId, slotIds: added.value.map((s) => s.id) };
  }

  const stored = async (slotId: string) => {
    const [row] = await fx.db.select().from(slots).where(eq(slots.id, slotId));
    return row!;
  };

  it('updateSlot leaves the values it does not name alone, and the slot where it was', async () => {
    const { slotIds } = await withSlots('Merge one', START);
    const slotAt = (await stored(slotIds[0]!)).slotAt;
    const r = await updateSlot(fx.db, fx.actor, slotIds[0]!, { values: { note: '100' } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const row = await stored(slotIds[0]!);
    expect(row.values).toEqual({ ...START, note: '100' });
    expect(slotAt).not.toBeNull();
    expect(row.slotAt).toEqual(slotAt);
  });

  it('updateSlot clears a value given as null or as empty text, and only that one', async () => {
    for (const blank of [null, '']) {
      const { slotIds } = await withSlots('Merge clear', START);
      const r = await updateSlot(fx.db, fx.actor, slotIds[0]!, { values: { day: blank } });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const row = await stored(slotIds[0]!);
      expect(row.values).toEqual({ note: '22', day2: '2026-05-02' });
      expect(row.slotAt).toBeNull();
    }
  });

  it('two updates of different values at once both land', async () => {
    const { slotIds } = await withSlots('Merge race', START);
    const results = await Promise.all([
      updateSlot(fx.db, fx.actor, slotIds[0]!, { values: { note: '100' } }),
      updateSlot(fx.db, fx.actor, slotIds[0]!, { values: { day2: '2026-05-09' } }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await stored(slotIds[0]!)).values).toEqual({
      note: '100',
      day: '2026-05-01',
      day2: '2026-05-09',
    });
  });

  it('updateSlotsBulk merges each row into its own slot', async () => {
    const { signupId, slotIds } = await withSlots('Merge bulk', START, START);
    const r = await updateSlotsBulk(fx.db, fx.actor, signupId, {
      slots: [
        { slotId: slotIds[0], values: { note: '100' } },
        { slotId: slotIds[1], values: { day2: null } },
      ],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await stored(slotIds[0]!)).values).toEqual({ ...START, note: '100' });
    expect((await stored(slotIds[1]!)).values).toEqual({ note: '22', day: '2026-05-01' });
  });

  it('updateSlotsBulk refuses a row whose values name no field, and writes nothing', async () => {
    const { signupId, slotIds } = await withSlots('Merge nothing', START, START);
    const r = await updateSlotsBulk(fx.db, fx.actor, signupId, {
      slots: [
        { slotId: slotIds[0], values: { note: '100' } },
        { slotId: slotIds[1], values: {} },
      ],
    });
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid_input', field: 'slots.1' } });
    expect((await stored(slotIds[0]!)).values).toEqual(START);
  });
});

describe('slot values of only spaces (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  const stored = async (slotId: string) => {
    const [row] = await fx.db.select().from(slots).where(eq(slots.id, slotId));
    return row!;
  };

  it('addSlot stores no value for a field given only spaces', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Blank add');
    const r = await addSlot(fx.db, fx.actor, signupId, {
      values: { note: '   ', day: ' \t ', day2: '2026-05-02' },
    });
    if (!r.ok) throw new Error(r.error.message);
    const row = await stored(r.value.id);
    expect(row.values).toEqual({ day2: '2026-05-02' });
    // The anchor date was blank, so the slot has no instant.
    expect(row.slotAt).toBeNull();
  });

  it('updateSlot stores no value for a field given only spaces, and keeps other spaces', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Blank update');
    const added = await addSlot(fx.db, fx.actor, signupId, {
      values: { note: 'Snacks', day: '2026-05-01' },
    });
    if (!added.ok) throw new Error(added.error.message);
    const r = await updateSlot(fx.db, fx.actor, added.value.id, {
      values: { note: '  ', day: '2026-05-01', day2: '   ' },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect((await stored(added.value.id)).values).toEqual({ day: '2026-05-01' });

    const kept = await updateSlot(fx.db, fx.actor, added.value.id, {
      values: { note: ' Snacks ', day: '2026-05-01' },
    });
    if (!kept.ok) throw new Error(kept.error.message);
    expect((await stored(added.value.id)).values).toEqual({ note: ' Snacks ', day: '2026-05-01' });
  });

  it('addSlotsBulk stores no value for a field given only spaces', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Blank bulk');
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { note: '   ' } }, { values: { note: 'Cups' } }],
    });
    if (!r.ok) throw new Error(r.error.message);
    const rows = await Promise.all(r.value.map((s) => stored(s.id)));
    expect(rows.map((row) => row.values)).toEqual([{}, { note: 'Cups' }]);
  });

  it('still refuses an unknown field ref, even with a blank value', async () => {
    const { signupId } = await makeDatedSignup(fx, 'Blank unknown');
    const r = await addSlot(fx.db, fx.actor, signupId, { values: { nope: '  ' } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid_input');
  });
});

// Postgres can't store a NUL in jsonb, so without the check the write failed
// and the caller got a 500.
describe('slot values holding a NUL character (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  const nul = { error: expect.objectContaining({ code: 'invalid_input', field: 'note' }) };

  it('addSlot refuses one as invalid_input', async () => {
    const { signupId } = await makeDatedSignup(fx, 'NUL add');
    const r = await addSlot(fx.db, fx.actor, signupId, { values: { note: 'Snacks\u0000' } });
    expect(r).toMatchObject({ ok: false, ...nul });
  });

  it('updateSlot refuses one as invalid_input and keeps the stored value', async () => {
    const { signupId } = await makeDatedSignup(fx, 'NUL update');
    const added = await addSlot(fx.db, fx.actor, signupId, { values: { note: 'Snacks' } });
    if (!added.ok) throw new Error(added.error.message);
    const r = await updateSlot(fx.db, fx.actor, added.value.id, {
      values: { note: 'Snacks\u0000' },
    });
    expect(r).toMatchObject({ ok: false, ...nul });
    const [row] = await fx.db.select().from(slots).where(eq(slots.id, added.value.id));
    expect(row?.values).toEqual({ note: 'Snacks' });
  });

  it('addSlotsBulk refuses one as invalid_input', async () => {
    const { signupId } = await makeDatedSignup(fx, 'NUL bulk');
    const r = await addSlotsBulk(fx.db, fx.actor, signupId, {
      rows: [{ values: { note: 'Cups' } }, { values: { note: '\u0000' } }],
    });
    expect(r).toMatchObject({
      ok: false,
      error: expect.objectContaining({ code: 'invalid_input' }),
    });
  });
});

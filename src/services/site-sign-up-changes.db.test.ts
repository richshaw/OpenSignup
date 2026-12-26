import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { getDb, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { participants } from '@/db/schema/participants';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { recordActivity } from '@/lib/activity';
import { ServiceException, type ServiceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import type { Result } from '@/lib/result';
import type { NewSignUpRule, SignUpChange, SignUpChanges, SiteAnswer } from '@/services/site-rules';
import {
  cancelOwnCommitment,
  commitToSlot,
  removeCommitment,
  updateOwnCommitment,
} from '@/services/commitments';
import { confirmHeldCommitment } from '@/services/held-commitments';
import { createSignup, deleteSignup, publishSignup } from '@/services/signups';
import { addSlot, deleteSlot } from '@/services/slots';
import { settle, untilServiceBlockedOn } from '@/services/testing/locks';

// The site's answers, which each test sets, in place of vitest.db.setup.ts's nulls.
const site = vi.hoisted(() => ({
  changes: null as SignUpChanges | null,
  newSignUp: null as NewSignUpRule | null,
}));
vi.mock('@/site/sign-up-changes', () => ({
  get signUpChanges() {
    return site.changes;
  },
}));
vi.mock('@/site/new-sign-up', () => ({
  get newSignUp() {
    return site.newSignUp;
  },
}));

// The activity row is the last thing each change writes, so a test that has it
// fail sees the change fail after the site's part of it.
const failing = vi.hoisted(() => ({ eventType: null as string | null }));
vi.mock('@/lib/activity', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/activity')>();
  return {
    ...real,
    recordActivity: async (...args: Parameters<typeof real.recordActivity>) => {
      await real.recordActivity(...args);
      if (args[1].eventType === failing.eventType) throw new Error('the change failed');
    },
  };
});

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const slug = `site-changes-${workspaceId.slice(-8).toLowerCase()}`;
const actor = {
  kind: 'organizer',
  id: organizerId,
  email: `${slug}@example.com`,
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
} satisfies Actor;
const viewer: Actor = { ...actor, workspaceRoles: { [workspaceId]: 'viewer' } };

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: actor.email, name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug,
    name: 'Site changes test',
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
  site.changes = null;
  site.newSignUp = null;
  failing.eventType = null;
});

const REFUSAL = {
  kind: 'refuse',
  reason: 'site.room_booked',
  message: 'the room is booked for this sign-up',
  values: { room: 'Hall B' },
} satisfies SiteAnswer;

const REFUSED = {
  ok: false,
  error: {
    code: 'conflict',
    message: 'the room is booked for this sign-up',
    details: { reason: 'site.room_booked', values: { room: 'Hall B' } },
  },
};

const go = async (): Promise<SiteAnswer> => ({ kind: 'confirm' });

/** A published signup with two open slots of 5 spots, and Sam's sign-up for 2 in the first. */
async function samSignedUp(settings: Record<string, unknown> = {}) {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings,
  });
  if (!created.ok) throw new Error(created.error.message);
  const signupId = created.value.id;
  const a = await addSlot(db, actor, signupId, { values: {}, capacity: 5 });
  const b = await addSlot(db, actor, signupId, { values: {}, capacity: 5 });
  if (!a.ok || !b.ok) throw new Error('addSlot failed');
  const published = await publishSignup(db, actor, signupId);
  if (!published.ok) throw new Error(published.error.message);
  const signedUp = await commitToSlot(db, a.value.id, {
    name: 'Sam Example',
    email: 'sam@example.com',
    quantity: 2,
  });
  if (!signedUp.ok) throw new Error(signedUp.error.message);
  const { commitment, editToken } = signedUp.value;
  return { signupId, slotA: a.value.id, slotB: b.value.id, id: commitment.id, editToken };
}

type Sam = Awaited<ReturnType<typeof samSignedUp>>;

/**
 * Every kind of change: how it is made, what the site is told, the rows it
 * holds locked while `within` runs (the README's table), and the activity row
 * it writes last.
 */
const CHANGES: Record<
  SignUpChange['kind'],
  {
    make: (handle: Db, sam: Sam) => Promise<Result<unknown, ServiceError>>;
    told: (sam: Sam) => Record<string, unknown>;
    locked: (keyof ReturnType<typeof lockable>)[];
    lastRow: string;
  }
> = {
  cancel: {
    make: (handle, sam) => cancelOwnCommitment(handle, sam.id, sam.editToken),
    told: () => ({}),
    locked: ['commitment'],
    lastRow: 'commitment.cancelled',
  },
  remove: {
    make: (handle, sam) => removeCommitment(handle, actor, sam.id, sam.signupId),
    told: () => ({ organizer: actor }),
    locked: ['commitment'],
    lastRow: 'commitment.removed',
  },
  quantity: {
    make: (handle, sam) => updateOwnCommitment(handle, sam.id, sam.editToken, { quantity: 3 }),
    told: () => ({ quantity: 3 }),
    locked: ['slotA', 'commitment'],
    lastRow: 'commitment.updated',
  },
  move: {
    make: (handle, sam) =>
      updateOwnCommitment(handle, sam.id, sam.editToken, { swapToSlotId: sam.slotB }),
    told: (sam) => ({ toSlotId: sam.slotB, quantity: 2 }),
    locked: ['slotB', 'commitment'],
    lastRow: 'commitment.swapped',
  },
  delete_slot: {
    make: (handle, sam) => deleteSlot(handle, actor, sam.slotA, { force: true }),
    told: (sam) => ({ slotId: sam.slotA, signupId: sam.signupId, organizer: actor }),
    locked: ['slotA'],
    lastRow: 'slot.deleted',
  },
  delete_signup: {
    make: (handle, sam) => deleteSignup(handle, actor, sam.signupId),
    told: (sam) => ({ signupId: sam.signupId, organizer: actor }),
    locked: ['signup', 'slotA', 'slotB'],
    lastRow: 'signup.deleted',
  },
};
const KINDS = Object.keys(CHANGES) as SignUpChange['kind'][];

/** A try at each row a change can lock, from another connection, without waiting. */
const lockable = (sam: Sam) => ({
  signup: () =>
    db
      .select()
      .from(signups)
      .where(eq(signups.id, sam.signupId))
      .for('no key update', { noWait: true }),
  slotA: () =>
    db.select().from(slots).where(eq(slots.id, sam.slotA)).for('no key update', { noWait: true }),
  slotB: () =>
    db.select().from(slots).where(eq(slots.id, sam.slotB)).for('no key update', { noWait: true }),
  commitment: () =>
    db
      .select()
      .from(commitments)
      .where(eq(commitments.id, sam.id))
      .for('no key update', { noWait: true }),
});

/** The rows some other transaction holds locked. */
async function lockedNow(sam: Sam) {
  const held: string[] = [];
  for (const [row, tryToLock] of Object.entries(lockable(sam))) {
    // 55P03 is Postgres's lock_not_available.
    await tryToLock().catch((e: { cause?: { code?: string } }) => {
      if (e.cause?.code !== '55P03') throw e;
      held.push(row);
    });
  }
  return held;
}

/** Everything stored about the signup, to see that a change left it alone. */
async function stored({ signupId }: Sam) {
  return {
    signup: await db.select().from(signups).where(eq(signups.id, signupId)),
    slots: await db.select().from(slots).where(eq(slots.signupId, signupId)).orderBy(asc(slots.id)),
    commitments: await db
      .select()
      .from(commitments)
      .where(eq(commitments.signupId, signupId))
      .orderBy(asc(commitments.id)),
    participants: await db.select().from(participants).where(eq(participants.signupId, signupId)),
    activity: await db
      .select()
      .from(activity)
      .where(eq(activity.signupId, signupId))
      .orderBy(asc(activity.id)),
  };
}

const eventsOf = async (sam: Sam) => (await stored(sam)).activity.map((row) => row.eventType);

/** A row of the site's own, written in the change's transaction. */
const siteRow = (signupId: string) => ({
  signupId,
  workspaceId,
  actor: { actorId: null, actorType: 'system' as const },
  eventType: 'site.room_freed' as const,
});

const signupIdOf = (change: SignUpChange) =>
  'commitment' in change ? change.commitment.signupId : change.signupId;

/** A `within` that writes a row of the site's own, then gives `answer`. */
const writing =
  (answer: SiteAnswer): NonNullable<SignUpChanges['within']> =>
  async (tx, change) => {
    await recordActivity(tx, siteRow(signupIdOf(change)));
    return answer;
  };

describe('what a site does before a sign-up changes (db)', () => {
  describe.each(KINDS)('%s', (kind) => {
    const { make, told, locked, lastRow } = CHANGES[kind];

    it('asks before, then within, once each, and then makes the change', async () => {
      const sam = await samSignedUp();
      const asItWas = await stored(sam);
      const [asItStood] = asItWas.commitments;
      const asked: [string, SignUpChange][] = [];
      site.changes = {
        before: async (_db, change) => {
          asked.push(['before', change]);
          return { kind: 'confirm' };
        },
        within: async (tx, change) => {
          asked.push(['within', change]);
          return writing({ kind: 'confirm' })(tx, change);
        },
      };

      const result = await make(db, sam);

      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(asked.map(([part]) => part)).toEqual(['before', 'within']);
      for (const [, change] of asked) {
        expect(change).toMatchObject({ kind, ...told(sam) });
        if ('commitment' in change) {
          const { id, slotId, participantId, status, quantity } = asItStood!;
          expect(change.commitment).toMatchObject({ id, slotId, participantId, status, quantity });
          // Nothing that lets its reader act as the person.
          expect(change.commitment).not.toHaveProperty('editTokenHash');
        }
      }
      // The first run's writes were undone, so each row is there once.
      const written = (await eventsOf(sam)).slice(asItWas.activity.length);
      expect(written.filter((e) => e === 'site.room_freed' || e === lastRow).sort()).toEqual(
        [lastRow, 'site.room_freed'].sort(),
      );
    });

    it.each(['before', 'within'] as const)(
      'leaves everything as it was when %s refuses',
      async (part) => {
        const sam = await samSignedUp();
        const asItWas = await stored(sam);
        site.changes =
          part === 'before' ? { before: async () => REFUSAL } : { within: writing(REFUSAL) };

        expect(await make(db, sam)).toEqual(REFUSED);

        expect(await stored(sam)).toEqual(asItWas);
      },
    );

    it("undoes the site's row when the change then fails", async () => {
      const sam = await samSignedUp();
      const asItWas = await stored(sam);
      site.changes = { within: writing({ kind: 'confirm' }) };
      failing.eventType = lastRow;

      await expect(make(db, sam)).rejects.toThrow('the change failed');

      expect(await stored(sam)).toEqual(asItWas);
    });

    it('asks before with nothing locked, and within under the locks the README names', async () => {
      const sam = await samSignedUp();
      const held: Record<string, string[]> = {};
      site.changes = {
        before: async () => {
          held.before = await lockedNow(sam);
          return { kind: 'confirm' };
        },
        within: async () => {
          held.within = await lockedNow(sam);
          return { kind: 'confirm' };
        },
      };

      expect((await make(db, sam)).ok).toBe(true);

      expect(held).toEqual({ before: [], within: locked });
    });

    it('throws when a refusal has no reason a screen could look up', async () => {
      const sam = await samSignedUp();
      const asItWas = await stored(sam);
      for (const part of ['before', 'within'] as const) {
        site.changes = { [part]: async () => ({ ...REFUSAL, reason: 'site.room.booked' }) };
        await expect(make(db, sam)).rejects.toThrow('site.members_only');
      }
      expect(await stored(sam)).toEqual(asItWas);
    });
  });
});

describe('the statements a change sends (db)', () => {
  /** What `make` sends, on a connection whose statements Drizzle logs. */
  async function sentBy(make: (handle: Db, sam: Sam) => Promise<Result<unknown, ServiceError>>) {
    const sam = await samSignedUp();
    const sent: string[] = [];
    const logged = drizzle(globalThis.__signup_pg__!, {
      schema,
      casing: 'snake_case',
      logger: { logQuery: (query) => sent.push(query) },
    });
    expect(await make(logged, sam)).toMatchObject({ ok: true });
    return sent;
  }

  const locks = (sent: string[]) => sent.filter((query) => / for (no key )?update$/.test(query));

  it('are the same with a rule as without one, but for the locks deleting a signup takes', async () => {
    for (const kind of KINDS) {
      site.changes = null;
      const without = await sentBy(CHANGES[kind].make);
      site.changes = { within: go };
      const withRule = await sentBy(CHANGES[kind].make);

      if (kind === 'delete_signup') {
        expect(locks(without)).toEqual([]);
        const [signup, itsSlots] = locks(withRule);
        expect(signup).toContain('from "signups"');
        expect(itsSlots).toContain('from "slots"');
        expect(withRule.filter((query) => query !== signup && query !== itsSlots)).toEqual(without);
      } else {
        expect(withRule, kind).toEqual(without);
      }
    }
  });
});

describe('what a site is not asked about (db)', () => {
  /** Both parts, which let everything through, and what they were asked. */
  function listening() {
    const before = vi.fn<NonNullable<SignUpChanges['before']>>(go);
    const within = vi.fn<NonNullable<SignUpChanges['within']>>(go);
    site.changes = { before, within };
    return () => [...before.mock.calls, ...within.mock.calls].map(([, change]) => change.kind);
  }

  it('a sign-up already cancelled', async () => {
    const sam = await samSignedUp();
    expect((await CHANGES.cancel.make(db, sam)).ok).toBe(true);
    const asked = listening();

    expect((await CHANGES.cancel.make(db, sam)).ok).toBe(true);
    expect((await CHANGES.remove.make(db, sam)).ok).toBe(true);
    expect(await CHANGES.quantity.make(db, sam)).toMatchObject({ error: { code: 'conflict' } });
    expect(await CHANGES.move.make(db, sam)).toMatchObject({ error: { code: 'conflict' } });

    expect(asked()).toEqual([]);
  });

  it('a signup already deleted', async () => {
    const sam = await samSignedUp();
    expect((await CHANGES.delete_signup.make(db, sam)).ok).toBe(true);
    const asked = listening();

    expect((await CHANGES.delete_signup.make(db, sam)).ok).toBe(true);
    for (const kind of ['cancel', 'remove', 'quantity', 'move', 'delete_slot'] as const) {
      expect(await CHANGES[kind].make(db, sam), kind).toMatchObject({
        error: { code: 'not_found' },
      });
    }

    expect(asked()).toEqual([]);
  });

  it('a change to only the name or notes, or to the quantity it already has', async () => {
    const sam = await samSignedUp();
    const asked = listening();
    const change = (input: Record<string, unknown>) =>
      updateOwnCommitment(db, sam.id, sam.editToken, input);

    expect(await change({ name: 'Sam E.', notes: 'Nut free', quantity: 2 })).toMatchObject({
      ok: true,
      value: { notes: 'Nut free', quantity: 2 },
    });
    // A move to the slot it's on is no move.
    expect((await change({ swapToSlotId: sam.slotA })).ok).toBe(true);

    expect(asked()).toEqual([]);
  });

  it('a slot with sign-ups, until the organizer says to delete those too', async () => {
    const sam = await samSignedUp();
    const asked = listening();

    expect(await deleteSlot(db, actor, sam.slotA, { force: false })).toMatchObject({
      error: { details: { reason: 'slot_has_signups', filled: 2 } },
    });
    expect(asked()).toEqual([]);

    expect((await deleteSlot(db, actor, sam.slotB, { force: false })).ok).toBe(true);
    expect(asked()).toEqual(['delete_slot', 'delete_slot']);
  });

  it('a change we refuse, whose attempt is recorded once', async () => {
    const sam = await samSignedUp({ maxSpotsPerParticipant: 3 });
    const asked = listening();
    const change = (input: Record<string, unknown>) =>
      updateOwnCommitment(db, sam.id, sam.editToken, input);

    expect(await change({ quantity: 6 })).toMatchObject({ error: { code: 'capacity_full' } });
    expect(await change({ quantity: 4 })).toMatchObject({
      error: { details: { reason: 'spots_per_participant' } },
    });
    await expect(change({ swapToSlotId: sam.slotB, quantity: 6 })).rejects.toMatchObject({
      serviceError: { code: 'capacity_full' },
    });
    site.newSignUp = async () => REFUSAL;
    await expect(change({ swapToSlotId: sam.slotB })).rejects.toMatchObject({
      serviceError: { details: { reason: 'site.room_booked' } },
    });

    expect(asked()).toEqual([]);
    expect((await eventsOf(sam)).filter((e) => e === 'commitment.attempt_failed')).toHaveLength(4);
  });

  it('someone without the edit token, or an organizer who may only look', async () => {
    const sam = await samSignedUp();
    const asked = listening();

    expect(await cancelOwnCommitment(db, sam.id, 'not-the-token')).toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(await updateOwnCommitment(db, sam.id, 'not-the-token', { quantity: 3 })).toMatchObject({
      error: { code: 'forbidden' },
    });
    const refused = { serviceError: { code: 'forbidden' } };
    await expect(removeCommitment(db, viewer, sam.id, sam.signupId)).rejects.toMatchObject(refused);
    await expect(deleteSlot(db, viewer, sam.slotA, { force: true })).rejects.toMatchObject(refused);
    await expect(deleteSignup(db, viewer, sam.signupId)).rejects.toMatchObject(refused);

    expect(asked()).toEqual([]);
  });

  it("a held sign-up's quantity or move, which has to wait, but its cancel yes", async () => {
    site.newSignUp = async () => ({ kind: 'hold' });
    const sam = await samSignedUp();
    site.newSignUp = null;
    const asked = listening();

    for (const kind of ['quantity', 'move'] as const) {
      expect(await CHANGES[kind].make(db, sam)).toMatchObject({
        error: { details: { reason: 'held' } },
      });
    }
    expect(asked()).toEqual([]);

    const within = vi.fn<NonNullable<SignUpChanges['within']>>(go);
    site.changes = { within };
    expect((await CHANGES.cancel.make(db, sam)).ok).toBe(true);
    expect(within.mock.calls.map(([, change]) => change)).toMatchObject([
      { kind: 'cancel', commitment: { id: sam.id, status: 'tentative' } },
    ]);
  });
});

describe('a change that happens while the site is being asked (db)', () => {
  it('goes by how things stand once before has answered', async () => {
    const sam = await samSignedUp();
    const within = vi.fn<NonNullable<SignUpChanges['within']>>(go);
    site.changes = {
      before: async () => {
        // An organizer removes them meanwhile, in another tab.
        site.changes = null;
        expect((await CHANGES.remove.make(db, sam)).ok).toBe(true);
        return { kind: 'confirm' };
      },
      within,
    };

    expect((await CHANGES.cancel.make(db, sam)).ok).toBe(true);

    expect(within).not.toHaveBeenCalled();
    const events = await eventsOf(sam);
    expect(events).toContain('commitment.removed');
    expect(events).not.toContain('commitment.cancelled');
  });

  it('tells within the spots the sign-up takes by then, when before was told fewer', async () => {
    const sam = await samSignedUp();
    const told: Record<string, unknown> = {};
    const spots = (change: SignUpChange) =>
      change.kind === 'move' && { from: change.commitment.quantity, to: change.quantity };
    site.changes = {
      before: async (_db, change) => {
        told.before = spots(change);
        // Sam asks for more in another tab meanwhile.
        site.changes = null;
        const more = await updateOwnCommitment(db, sam.id, sam.editToken, { quantity: 5 });
        expect(more.ok).toBe(true);
        return { kind: 'confirm' };
      },
      within: async (_tx, change) => {
        told.within = spots(change);
        return { kind: 'confirm' };
      },
    };

    expect(await CHANGES.move.make(db, sam)).toMatchObject({
      ok: true,
      value: { slotId: sam.slotB, quantity: 5 },
    });

    expect(told).toEqual({ before: { from: 2, to: 2 }, within: { from: 5, to: 5 } });
  });

  it('lets within refuse what before let through, once a hold is final', async () => {
    site.newSignUp = async () => ({ kind: 'hold' });
    const sam = await samSignedUp();
    site.newSignUp = null;
    const onlyWhileHeld = (change: SignUpChange): SiteAnswer =>
      change.kind === 'cancel' && change.commitment.status === 'tentative'
        ? { kind: 'confirm' }
        : REFUSAL;
    const before = vi.fn(async (_db: Db, change: SignUpChange) => {
      const answer = onlyWhileHeld(change);
      expect((await confirmHeldCommitment(db, sam.id)).ok).toBe(true);
      return answer;
    });
    site.changes = { before, within: async (_tx, change) => onlyWhileHeld(change) };

    expect(await CHANGES.cancel.make(db, sam)).toEqual(REFUSED);

    await expect(before.mock.results[0]?.value).resolves.toEqual({ kind: 'confirm' });
    expect(before).toHaveBeenCalledOnce();
    expect((await stored(sam)).commitments).toMatchObject([{ status: 'confirmed' }]);
  });

  it('refuses a sign-up that starts while deleting the signup is being asked about', async () => {
    const sam = await samSignedUp();
    let robin: ReturnType<typeof commitToSlot> | undefined;
    site.changes = {
      within: async (tx) => {
        robin = commitToSlot(db, sam.slotB, {
          name: 'Robin Example',
          email: 'robin@example.com',
          quantity: 1,
        });
        await untilServiceBlockedOn(db, tx, robin);
        return { kind: 'confirm' };
      },
    };

    const deleted = await deleteSignup(db, actor, sam.signupId).finally(() => settle(robin));

    expect(deleted.ok).toBe(true);
    expect(await robin).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect((await stored(sam)).commitments).toHaveLength(1);
  });

  it('tells the rule about a sign-up that got in before deleting the signup', async () => {
    const sam = await samSignedUp();
    let seen: string[] = [];
    site.changes = {
      within: async (tx) => {
        const rows = await tx
          .select({ id: commitments.id })
          .from(commitments)
          .where(eq(commitments.signupId, sam.signupId));
        seen = rows.map((row) => row.id);
        return { kind: 'confirm' };
      },
    };

    let deleting: ReturnType<typeof deleteSignup> | undefined;
    const robin = await db
      .transaction(async (tx) => {
        const made = await commitToSlot(tx, sam.slotB, {
          name: 'Robin Example',
          email: 'robin@example.com',
          quantity: 1,
        });
        deleting = deleteSignup(db, actor, sam.signupId);
        await untilServiceBlockedOn(db, tx, deleting);
        return made;
      })
      .finally(() => settle(deleting));

    if (!robin.ok) throw new Error(robin.error.message);
    expect(await deleting).toMatchObject({ ok: true });
    expect(seen.sort()).toEqual([sam.id, robin.value.commitment.id].sort());
  });

  it('succeeds when another delete of the signup got in first', async () => {
    const sam = await samSignedUp();
    const within = vi.fn<NonNullable<SignUpChanges['within']>>(go);
    site.changes = {
      before: async () => {
        site.changes = null;
        expect((await deleteSignup(db, actor, sam.signupId)).ok).toBe(true);
        return { kind: 'confirm' };
      },
      within,
    };

    expect(await deleteSignup(db, actor, sam.signupId)).toMatchObject({ ok: true });

    expect(within).not.toHaveBeenCalled();
    expect((await eventsOf(sam)).filter((e) => e === 'signup.deleted')).toHaveLength(1);
  });
});

describe("removing someone in a transaction of the site's own (db)", () => {
  it('asks only within, and stands or falls with that transaction', async () => {
    const sam = await samSignedUp();
    const asItWas = await stored(sam);
    const before = vi.fn(go);
    site.changes = { before, within: writing({ kind: 'confirm' }) };
    const remove = (then?: Error) =>
      db.transaction(async (tx) => {
        await recordActivity(tx, siteRow(sam.signupId));
        const removed = await removeCommitment(tx, actor, sam.id, sam.signupId);
        if (then) throw then;
        return removed;
      });

    await expect(remove(new Error('the site changed its mind'))).rejects.toThrow(
      'changed its mind',
    );
    expect(await stored(sam)).toEqual(asItWas);

    expect(await remove()).toEqual({ ok: true, value: { cancelled: true } });
    expect((await stored(sam)).commitments).toMatchObject([{ status: 'cancelled' }]);
    expect((await eventsOf(sam)).filter((e) => e === 'site.room_freed')).toHaveLength(2);
    expect(before).not.toHaveBeenCalled();
  });

  it('undoes only the removal when within refuses, and leaves the rest to the caller', async () => {
    const sam = await samSignedUp();
    site.changes = { within: writing(REFUSAL) };

    const removed = await db.transaction(async (tx) => {
      await recordActivity(tx, siteRow(sam.signupId));
      return removeCommitment(tx, actor, sam.id, sam.signupId);
    });

    expect(removed).toEqual(REFUSED);
    expect((await stored(sam)).commitments).toMatchObject([{ status: 'confirmed' }]);
    // The caller's own row, and not the one `within` wrote.
    expect((await eventsOf(sam)).filter((e) => e === 'site.room_freed')).toHaveLength(1);

    // Thrown instead, the refusal undoes the caller's row too.
    const asItWas = await stored(sam);
    await expect(
      db.transaction(async (tx) => {
        await recordActivity(tx, siteRow(sam.signupId));
        const again = await removeCommitment(tx, actor, sam.id, sam.signupId);
        if (!again.ok) throw new ServiceException(again.error);
      }),
    ).rejects.toMatchObject({ serviceError: REFUSED.error });
    expect(await stored(sam)).toEqual(asItWas);
  });
});

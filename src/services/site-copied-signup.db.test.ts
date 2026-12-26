import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb, type Db, type Tx } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { recordActivity } from '@/lib/activity';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { copySignup } from '@/services/copy-signup';
import type { CopiedSignup, CopiedSignupWriter } from '@/services/site-rules';
import { createSignup } from '@/services/signups';
import { listFieldsForSignup } from '@/services/slot-fields';
import { addSlot, listSlotsForSignup } from '@/services/slots';

// The site's writer, which each test sets, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({ write: null as CopiedSignupWriter | null }));
vi.mock('@/site/copied-signup', () => ({
  get copiedSignup() {
    return site.write;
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

/** The site's own row about a signup, here an activity row, as a site has no table in this repo. */
const SITE_ROW = 'site.members_only';

function writeSiteRow(on: Db | Tx, signupId: string, payload: Record<string, unknown>) {
  return recordActivity(on, {
    signupId,
    workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType: SITE_ROW,
    payload,
  });
}

async function siteRows(on: Db | Tx, signupId: string) {
  const rows = await on
    .select({ payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, SITE_ROW)));
  return rows.map((row) => row.payload);
}

const signupIds = async () =>
  (
    await db.select({ id: signups.id }).from(signups).where(eq(signups.workspaceId, workspaceId))
  ).map((row) => row.id);

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: 'pat@example.com', name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `site-copy-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Site copy test',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
});

afterAll(async () => {
  await db.delete(rateLimits).where(eq(rateLimits.subject, organizerId));
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});

beforeEach(() => {
  site.write = null;
});

/** A signup with one slot, and the site's own row about it. */
async function makeOriginal(): Promise<string> {
  const created = await createSignup(db, actor, workspaceId, { title: 'Snack duty' });
  if (!created.ok) throw new Error(created.error.message);
  const slot = await addSlot(db, actor, created.value.id, { values: {}, capacity: 5 });
  if (!slot.ok) throw new Error(slot.error.message);
  await writeSiteRow(db, created.value.id, { club: 'chess' });
  return created.value.id;
}

describe("a site's own rows for a copied signup (db)", () => {
  it('are written with the copy, from the original’s', async () => {
    const originalId = await makeOriginal();
    const told: CopiedSignup[] = [];
    site.write = async (tx, copied) => {
      told.push(copied);
      const [kept] = await siteRows(tx, copied.originalId);
      await writeSiteRow(tx, copied.copyId, kept as Record<string, unknown>);
    };

    const copy = await copySignup(db, actor, originalId, {});
    if (!copy.ok) throw new Error(copy.error.message);

    expect(told).toEqual([{ originalId, copyId: copy.value.id, workspaceId }]);
    expect(await siteRows(db, copy.value.id)).toEqual([{ club: 'chess' }]);
    expect(await siteRows(db, originalId)).toEqual([{ club: 'chess' }]);
  });

  it('can be written from the copy’s own fields and slots, which are in by then', async () => {
    const originalId = await makeOriginal();
    const seen = { fields: [] as string[], slots: 0 };
    site.write = async (tx, { copyId }) => {
      const copy = { id: copyId, workspaceId };
      seen.fields = (await listFieldsForSignup(tx, copy)).map((field) => field.ref);
      seen.slots = (await listSlotsForSignup(tx, copy)).length;
    };

    const copy = await copySignup(db, actor, originalId, {});
    if (!copy.ok) throw new Error(copy.error.message);

    // The same refs as the original's, so a setting that names one still fits.
    const original = await listFieldsForSignup(db, { id: originalId, workspaceId });
    expect(seen.fields).toEqual(original.map((field) => field.ref));
    expect(seen.fields).not.toEqual([]);
    expect(seen.slots).toBe((await listSlotsForSignup(db, { id: originalId, workspaceId })).length);
  });

  it('leave no copy behind when writing them throws', async () => {
    const originalId = await makeOriginal();
    const before = await signupIds();
    let copyId = '';
    site.write = async (tx, copied) => {
      copyId = copied.copyId;
      await writeSiteRow(tx, copyId, { club: 'chess' });
      throw new Error('the site broke');
    };

    await expect(copySignup(db, actor, originalId, {})).rejects.toThrow('the site broke');

    expect(copyId).not.toBe('');
    expect(await signupIds()).toEqual(before);
    expect(await siteRows(db, copyId)).toEqual([]);
  });

  it('aren’t asked for when a signup is made any other way', async () => {
    const write = vi.fn(async () => {});
    site.write = write;
    await makeOriginal();
    expect(write).not.toHaveBeenCalled();
  });

  it('aren’t there when the site writes none', async () => {
    const originalId = await makeOriginal();
    const copy = await copySignup(db, actor, originalId, {});
    if (!copy.ok) throw new Error(copy.error.message);
    expect(await siteRows(db, copy.value.id)).toEqual([]);
  });
});

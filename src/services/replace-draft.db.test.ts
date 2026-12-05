import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { activityActor, recordActivity } from '@/lib/activity';
import { ServiceException } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import type { SignupTemplate } from '@/lib/signup-templates';
import { recordSignupLinkEvent } from './signup-link-events';
import { createSignup, deleteSignup, publishSignup, replaceDraft, updateSignup } from './signups';
import { addField } from './slot-fields';
import { deleteSlot, listSlotsForSignup, updateSlot } from './slots';

interface Fixture {
  db: Db;
  workspaceId: string;
  /** The organizer who drafts again, an owner. */
  actor: Actor;
  /** Another member who can write, with drafts of their own. */
  colleague: Actor;
  viewer: Actor;
  organizerIds: string[];
}

async function setup(): Promise<Fixture> {
  const db = getDb();
  const workspaceId = makeId('ws');
  const ids = { owner: makeId('org'), editor: makeId('org'), viewer: makeId('org') };
  const slug = `rd-${workspaceId.slice(-8).toLowerCase()}`;
  await db.transaction(async (tx) => {
    await tx
      .insert(organizers)
      .values(
        Object.entries(ids).map(([role, id]) => ({ id, email: `${role}-${slug}@example.test` })),
      );
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Replace Draft Test',
      type: 'team',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values(
      (['owner', 'editor', 'viewer'] as const).map((role) => ({
        id: makeId('mem'),
        workspaceId,
        organizerId: ids[role],
        role,
        status: 'active' as const,
      })),
    );
  });
  const organizer = (id: string, role: 'owner' | 'editor' | 'viewer'): Actor => ({
    kind: 'organizer',
    id,
    email: `${id}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: role },
  });
  return {
    db,
    workspaceId,
    actor: organizer(ids.owner, 'owner'),
    colleague: organizer(ids.editor, 'editor'),
    viewer: organizer(ids.viewer, 'viewer'),
    organizerIds: Object.values(ids),
  };
}

/** A draft as Magic Compose makes one: two fields, two slots. */
const MAGIC: SignupTemplate = {
  id: 'magic-compose',
  fields: [
    { ref: 'date', label: 'Date', fieldType: 'date', config: { fieldType: 'date' } },
    {
      ref: 'job',
      label: 'Job',
      fieldType: 'text',
      config: { fieldType: 'text', maxLength: 200 },
    },
  ],
  slots: [
    { values: { date: '2030-04-25', job: 'Snacks' }, capacity: 2 },
    { values: { date: '2030-05-02', job: 'Drinks' }, capacity: 2 },
  ],
};

let fx: Fixture;

beforeAll(async () => {
  fx = await setup();
});

afterAll(async () => {
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  for (const id of fx.organizerIds) await fx.db.delete(organizers).where(eq(organizers.id, id));
});

/** A draft by `by`, from `template`, or from the default template, as by hand, with null. */
async function draft(by: Actor = fx.actor, template: SignupTemplate | null = MAGIC) {
  const made = await createSignup(
    fx.db,
    by,
    fx.workspaceId,
    { title: 'U9 snack duty' },
    template ? { template } : {},
  );
  if (!made.ok) throw new Error(made.error.message);
  return made.value.id;
}

/** A draft to replace, and the new one that replaces it. */
async function pair(by: Actor = fx.actor, template?: SignupTemplate) {
  const replaced = await draft(by, template ?? MAGIC);
  const replacedBy = await draft(fx.actor);
  return { replaced, replacedBy };
}

async function row(id: string) {
  const [found] = await fx.db.select().from(signups).where(eq(signups.id, id));
  return found!;
}

async function rows(id: string) {
  return fx.db.select().from(activity).where(eq(activity.signupId, id));
}

async function deletedRows(id: string) {
  return fx.db
    .select({ payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, id), eq(activity.eventType, 'signup.deleted')));
}

describe('replaceDraft (db)', () => {
  it('deletes an unchanged Magic Compose draft, naming the draft that replaced it', async () => {
    const { replaced, replacedBy } = await pair();
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'deleted' });
    expect((await row(replaced)).deletedAt).toBeInstanceOf(Date);
    expect((await row(replacedBy)).deletedAt).toBeNull();
    expect(await deletedRows(replaced)).toEqual([{ payload: { status: 'draft', replacedBy } }]);
  });

  it('counts looking at it, previewing it and copying or sharing its link as no change', async () => {
    const { replaced, replacedBy } = await pair();
    for (const eventType of [
      'signup.editor_opened',
      'signup.previewed',
      'signup.viewed',
      'signup.publish_refused',
    ] as const) {
      await recordActivity(fx.db, {
        signupId: replaced,
        workspaceId: fx.workspaceId,
        actor: activityActor(fx.actor),
        eventType,
        payload: {},
      });
    }
    for (const event of [
      { event: 'copied', surface: 'header' },
      { event: 'shared', surface: 'share_menu' },
    ]) {
      const recorded = await recordSignupLinkEvent(fx.db, fx.actor, replaced, event);
      expect(recorded.ok, JSON.stringify(event)).toBe(true);
    }
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'deleted' });
  });

  it.each([
    [
      'an edited slot',
      async (id: string) => {
        const [slot] = await listSlotsForSignup(fx.db, id);
        return updateSlot(fx.db, fx.actor, slot!.id, { capacity: 5 });
      },
    ],
    [
      'an added field',
      (id: string) =>
        addField(fx.db, fx.actor, id, {
          ref: 'where',
          label: 'Where',
          fieldType: 'text',
          config: { fieldType: 'text', maxLength: 50 },
        }),
    ],
    ['a renamed title', (id: string) => updateSignup(fx.db, fx.actor, id, { title: 'Renamed' })],
    [
      'a deleted slot',
      async (id: string) => {
        const [slot] = await listSlotsForSignup(fx.db, id);
        return deleteSlot(fx.db, fx.actor, slot!.id, { force: true });
      },
    ],
  ])('keeps a draft with %s, as changed', async (_change, change) => {
    const { replaced, replacedBy } = await pair();
    const changed = await change(replaced);
    expect(changed.ok).toBe(true);
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'kept_changed' });
    expect((await row(replaced)).deletedAt).toBeNull();
    expect(await deletedRows(replaced)).toEqual([]);
  });

  it('keeps a published signup', async () => {
    const { replaced, replacedBy } = await pair();
    expect((await publishSignup(fx.db, fx.actor, replaced)).ok).toBe(true);
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'kept' });
    expect((await row(replaced)).deletedAt).toBeNull();
  });

  it('keeps a draft made by hand', async () => {
    const replaced = await draft(fx.actor, null);
    const replacedBy = await draft();
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'kept' });
    expect((await row(replaced)).deletedAt).toBeNull();
  });

  it('keeps another member’s draft in a shared workspace', async () => {
    const { replaced, replacedBy } = await pair(fx.colleague);
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'kept' });
    expect((await row(replaced)).deletedAt).toBeNull();
  });

  it('keeps it when the draft named to replace it is someone else’s', async () => {
    const replaced = await draft();
    const replacedBy = await draft(fx.colleague);
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result).toEqual({ ok: true, value: 'kept' });
    expect((await row(replaced)).deletedAt).toBeNull();
  });

  it('finds no draft already deleted, and writes nothing', async () => {
    const { replaced, replacedBy } = await pair();
    expect((await deleteSignup(fx.db, fx.actor, replaced)).ok).toBe(true);
    const before = await rows(replaced);
    const result = await replaceDraft(fx.db, fx.actor, { replaced, replacedBy });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
    expect(await rows(replaced)).toEqual(before);
  });

  it('refuses a viewer, and changes nothing', async () => {
    const { replaced, replacedBy } = await pair();
    const before = { signup: await row(replaced), activity: await rows(replaced) };
    await expect(replaceDraft(fx.db, fx.viewer, { replaced, replacedBy })).rejects.toBeInstanceOf(
      ServiceException,
    );
    expect({ signup: await row(replaced), activity: await rows(replaced) }).toEqual(before);
  });
});

describe('createSignup’s redraftOf (db)', () => {
  async function createdPayload(id: string) {
    const [created] = await fx.db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, id), eq(activity.eventType, 'signup.created')));
    return created!.payload as Record<string, unknown>;
  }

  async function redraft(redraftOf: string) {
    const made = await createSignup(
      fx.db,
      fx.actor,
      fx.workspaceId,
      { title: 'Again' },
      { template: MAGIC, redraftOf },
    );
    if (!made.ok) throw new Error(made.error.message);
    return createdPayload(made.value.id);
  }

  it('records the draft it replaces when this organizer made it here', async () => {
    const first = await draft();
    expect(await redraft(first)).toMatchObject({ templateId: 'magic-compose', redraftOf: first });
  });

  it('records no id that isn’t one of this organizer’s live signups in this workspace', async () => {
    const colleagues = await draft(fx.colleague);
    const deleted = await draft();
    expect((await deleteSignup(fx.db, fx.actor, deleted)).ok).toBe(true);
    for (const id of [colleagues, deleted, makeId('sig')]) {
      expect(await redraft(id), id).not.toHaveProperty('redraftOf');
    }
  });
});

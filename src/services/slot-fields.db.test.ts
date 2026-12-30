import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { getDb, SESSION_SETTINGS, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slotFields } from '@/db/schema/slot-fields';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEnv } from '@/lib/env';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import type { SlotFieldConfig } from '@/schemas/slot-fields';
import {
  addField,
  deleteField,
  listFields,
  listFieldsForSignup,
  rebuildSlotAt,
  reorderFields,
  updateField,
} from '@/services/slot-fields';
import { lockSignupForWrite, lockSlotsForSignup } from '@/services/locks';
import { addSlot, updateSlot } from '@/services/slots';
import { createSignup, updateSignup } from '@/services/signups';
import {
  settle,
  untilBlockedOn,
  untilServiceBlockedOn,
  whileSigningUp,
} from '@/services/testing/locks';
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
  const slug = `slot-fields-${workspaceId.slice(-8).toLowerCase()}`;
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

  return {
    db,
    workspaceId,
    organizerId,
    actor: {
      kind: 'organizer',
      id: organizerId,
      email,
      workspaceIds: [workspaceId],
      workspaceRoles: { [workspaceId]: 'owner' },
    },
  };
}

async function teardown(fx: Fixture): Promise<void> {
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
}

async function createTestSignup(fx: Fixture, title = 'Field Test'): Promise<string> {
  const r = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    {
      title,
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    },
    { template: { id: 'empty', fields: [], slots: [] } },
  );
  if (!r.ok) throw new Error('signup setup failed');
  return r.value.id;
}

/** The row's xmin: any UPDATE changes it, one that writes the same values included. */
async function rowVersion(slotId: string): Promise<string | undefined> {
  const [row] = await getDb().execute<{ xmin: string }>(
    sql`select xmin::text as xmin from slots where id = ${slotId}`,
  );
  return row?.xmin;
}

/** `rowVersion` for a field row. */
async function fieldVersion(fieldId: string): Promise<string | undefined> {
  const [row] = await getDb().execute<{ xmin: string }>(
    sql`select xmin::text as xmin from slot_fields where id = ${fieldId}`,
  );
  return row?.xmin;
}

describe('slot-fields service (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  describe('addField', () => {
    it('creates a field and records field.created activity', async () => {
      const sigId = await createTestSignup(fx, 'Add field happy');
      const r = await addField(fx.db, fx.actor, sigId, {
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.ref).toBe('date');
      expect(r.value.fieldType).toBe('date');

      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      expect(acts.some((a) => a.eventType === 'field.created')).toBe(true);
    });

    it('rejects duplicate ref within a signup', async () => {
      const sigId = await createTestSignup(fx, 'Dup ref');
      await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      const second = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher 2',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      expect(second.ok).toBe(false);
      if (second.ok) return;
      expect(second.error.code).toBe('conflict');
    });

    it('a second add of the same ref waits for the first, and is a conflict', async () => {
      const sigId = await createTestSignup(fx, 'Dup ref in flight');
      const input = {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      } as const;
      let second: ReturnType<typeof addField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const first = await addField(tx as unknown as Db, fx.actor, sigId, input);
        expect(first.ok, JSON.stringify(first)).toBe(true);
        // A double click, or an MCP retry: the first has not committed, so
        // nothing named `teacher` is there to see yet.
        second = addField(fx.db, fx.actor, sigId, input);
        await untilServiceBlockedOn(fx.db, tx, second);
      });
      await held.finally(() => settle(second));
      // Checked before the lock, this was the unique index's error, a 500.
      const r = await second!;
      expect(r.ok, JSON.stringify(r)).toBe(false);
      if (!r.ok) expect(r.error).toMatchObject({ code: 'conflict', field: 'ref' });
      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      expect(fields.map((f) => f.ref)).toEqual(['teacher']);
    });

    it('an add waiting behind the delete of a field with the same ref goes ahead', async () => {
      const sigId = await createTestSignup(fx, 'Re-add a deleted ref');
      const old = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!old.ok) throw new Error('setup failed');
      let adding: ReturnType<typeof addField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const gone = await deleteField(tx as unknown as Db, fx.actor, old.value.id);
        expect(gone.ok, JSON.stringify(gone)).toBe(true);
        // Still sees the old `teacher`, since the delete has not committed.
        adding = addField(fx.db, fx.actor, sigId, {
          ref: 'teacher',
          label: 'Teacher (new)',
          fieldType: 'text',
          config: { fieldType: 'text' },
        });
        await untilServiceBlockedOn(fx.db, tx, adding);
      });
      await held.finally(() => settle(adding));
      // Checked before the lock, the old field was still there: a conflict.
      const r = await adding!;
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      expect(fields.map((f) => f.label)).toEqual(['Teacher (new)']);
    });

    it('rejects invalid input via Zod', async () => {
      const sigId = await createTestSignup(fx, 'Bad input');
      const r = await addField(fx.db, fx.actor, sigId, {
        ref: 'NotKebab',
        label: 'X',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
    });

    it('rejects creation in a signup the actor cannot access', async () => {
      const otherFx = await setupWorkspace();
      try {
        const sigId = await createTestSignup(otherFx, 'Other org');
        await expect(
          addField(fx.db, fx.actor, sigId, {
            ref: 'x',
            label: 'X',
            fieldType: 'text',
            config: { fieldType: 'text' },
          }),
        ).rejects.toThrow(/not a member/);
      } finally {
        await teardown(otherFx);
      }
    });

    it('appends when sortOrder is omitted', async () => {
      // Regression: the build page adds fields without a sortOrder. While the
      // input schema defaulted that to 0, the new field sorted ahead of
      // the template's date column (the default template pins it at 1) and
      // reappeared mid-grid after a reload. This signup starts empty, so the
      // first field is placed explicitly and the second must land after it.
      const sigId = await createTestSignup(fx, 'Append not prepend');
      const first = await addField(fx.db, fx.actor, sigId, {
        ref: 'first',
        label: 'First',
        fieldType: 'text',
        config: { fieldType: 'text' },
        sortOrder: 1,
      });
      if (!first.ok) throw new Error('first field setup failed');

      // No sortOrder, exactly as useBuildState.addField sends it.
      const added = await addField(fx.db, fx.actor, sigId, {
        ref: 'added',
        label: 'Added',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      expect(added.ok).toBe(true);
      if (!added.ok) return;
      expect(added.value.sortOrder).toBeGreaterThan(first.value.sortOrder);

      const listed = await listFields(fx.db, fx.actor, sigId);
      if (!listed.ok) throw new Error('list failed');
      expect(listed.value.map((f) => f.ref)).toEqual(['first', 'added']);
    });

    it('a field at the top of the order column does not stop the next add', async () => {
      const sigId = await createTestSignup(fx, 'Field order at the top');
      const top = 2_147_483_647;
      const pinned = await addField(fx.db, fx.actor, sigId, {
        ref: 'last',
        label: 'Last',
        fieldType: 'text',
        config: { fieldType: 'text' },
        sortOrder: top,
      });
      expect(pinned.ok, JSON.stringify(pinned)).toBe(true);
      // One past it is out of range for the column; the add ties there instead.
      const r = await addField(fx.db, fx.actor, sigId, {
        ref: 'after',
        label: 'After',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (r.ok) expect(r.value.sortOrder).toBe(top);
    });

    it('refuses a sortOrder past the top of the order column as invalid_input', async () => {
      const sigId = await createTestSignup(fx, 'Field order out of range');
      const r = await addField(fx.db, fx.actor, sigId, {
        ref: 'far',
        label: 'Far',
        fieldType: 'text',
        config: { fieldType: 'text' },
        sortOrder: 3_000_000_000,
      });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('invalid_input');
        expect(r.error.field).toBe('sortOrder');
      }
    });

    it('adds a text, number or enum field without waiting for someone part-way through signing up', async () => {
      const sigId = await createTestSignup(fx, 'Add while committing');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!day.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { day: '2026-05-10' } });
      if (!slot.ok) throw new Error('slot setup failed');

      const adds = [
        { ref: 'task', label: 'Task', fieldType: 'text', config: { fieldType: 'text' } },
        { ref: 'hours', label: 'Hours', fieldType: 'number', config: { fieldType: 'number' } },
        {
          ref: 'room',
          label: 'Room',
          fieldType: 'enum',
          config: { fieldType: 'enum', choices: ['Gym', 'Hall'] },
        },
      ];
      const outcomes: string[] = [];
      const pending: Promise<unknown>[] = [];
      const held = fx.db.transaction(async (tx) => {
        // What `commitToSlot` does, held open: lock the slot row.
        await tx.select().from(slots).where(eq(slots.id, slot.value.id)).for('update');
        for (const input of adds) {
          const adding = addField(fx.db, fx.actor, sigId, input);
          pending.push(adding.catch(() => undefined));
          // Only a date or time field can move the anchor or slot_at, so none
          // of these has any business with the slot rows, and each must finish
          // while this one is still held.
          outcomes.push(
            await Promise.race([
              adding.then((r) => (r.ok ? 'added' : JSON.stringify(r))),
              untilBlockedOn(fx.db, tx, 5_000).then(
                () => 'blocked behind the slot row',
                () => 'neither finished nor blocked',
              ),
            ]),
          );
        }
      });
      // Let a blocked add finish before the next test or the teardown runs,
      // even when something above threw.
      await held.finally(() => Promise.all(pending));
      expect(outcomes).toEqual(['added', 'added', 'added']);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');
    });

    it('does not deadlock with someone signing up for a slot whose slot_at changes', async () => {
      const sigId = await createTestSignup(fx, 'Add commit race');
      for (const [ref, fieldType] of [
        ['doors', 'time'],
        ['day', 'date'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { doors: '18:30', day: '2026-05-10' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T18:30:00.000Z');

      // A time field after the date pairs with it in place of `doors`, and the
      // slot has no value for it, so the add rewrites the slot row.
      const at = { signupId: sigId, workspaceId: fx.workspaceId, slotId: slot.value.id };
      const r = await whileSigningUp(fx.db, at, () =>
        addField(fx.db, fx.actor, sigId, {
          ref: 'start',
          label: 'Start',
          fieldType: 'time',
          config: { fieldType: 'time' },
        }),
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');
    });

    it('rebuilds slot_at from the date a slot edit in flight ends up saving', async () => {
      const sigId = await createTestSignup(fx, 'Add slot-edit race');
      for (const [ref, fieldType] of [
        ['doors', 'time'],
        ['day', 'date'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { doors: '18:30', day: '2026-05-10' },
      });
      if (!slot.ok) throw new Error('slot setup failed');

      let adding: ReturnType<typeof addField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // What `updateSlot` does, held open: lock the signup, then the slot,
        // and move the slot to July.
        await tx.select().from(signups).where(eq(signups.id, sigId)).for('no key update');
        await tx.select().from(slots).where(eq(slots.id, slot.value.id)).for('update');
        await tx
          .update(slots)
          .set({
            values: { doors: '18:30', day: '2026-07-04' },
            slotAt: new Date('2026-07-04T18:30:00.000Z'),
          })
          .where(eq(slots.id, slot.value.id));
        // `start` pairs with the date in place of `doors`, so the rebuild has
        // a new instant to write for this slot whichever date it read.
        adding = addField(fx.db, fx.actor, sigId, {
          ref: 'start',
          label: 'Start',
          fieldType: 'time',
          config: { fieldType: 'time' },
        });
        await untilServiceBlockedOn(fx.db, tx, adding);
      });
      await held.finally(() => settle(adding));
      const r = await adding!;
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect((after?.values as { day?: string }).day).toBe('2026-07-04');
      expect(after?.slotAt?.toISOString()).toBe('2026-07-04T12:00:00.000Z');
    });

    it('with a sortOrder, waits for a settings save in flight and keeps what it saved', async () => {
      const sigId = await createTestSignup(fx, 'Add settings race');
      let adding: ReturnType<typeof addField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // What `updateSignup` does, held open: lock the signup, save a setting.
        await tx.select().from(signups).where(eq(signups.id, sigId)).for('no key update');
        await tx
          .update(signups)
          .set({ settings: { sendReminders: false } })
          .where(eq(signups.id, sigId));
        // The signup's first date field, so the add re-anchors and writes
        // settings too. The explicit sortOrder is the path that took no lock.
        adding = addField(fx.db, fx.actor, sigId, {
          ref: 'day',
          label: 'Day',
          fieldType: 'date',
          sortOrder: 3,
          config: { fieldType: 'date' },
        });
        await untilServiceBlockedOn(fx.db, tx, adding);
      });
      await held.finally(() => settle(adding));
      const r = await adding!;
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      expect(after?.settings).toMatchObject({ sendReminders: false, reminderFromFieldRef: 'day' });
    });

    it('returns not_found when the signup row is gone by the time it has the lock', async () => {
      const sigId = await createTestSignup(fx, 'Add hard-delete race');
      let adding: ReturnType<typeof addField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // No service removes the row; this is the lock coming back empty.
        await tx.delete(signups).where(eq(signups.id, sigId));
        adding = addField(fx.db, fx.actor, sigId, {
          ref: 'day',
          label: 'Day',
          fieldType: 'date',
          config: { fieldType: 'date' },
        });
        await untilServiceBlockedOn(fx.db, tx, adding);
      });
      await held.finally(() => settle(adding));
      const r = await adding!;
      expect(r.ok, JSON.stringify(r)).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');
    });
  });

  describe('the lock helpers', () => {
    it('return rows for their own workspace and nothing for any other', async () => {
      const sigId = await createTestSignup(fx, 'Lock workspace scope');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: {} });
      if (!slot.ok) throw new Error('slot setup failed');
      await fx.db.transaction(async (tx) => {
        expect((await lockSignupForWrite(tx, sigId, fx.workspaceId))?.id).toBe(sigId);
        expect(await lockSignupForWrite(tx, sigId, makeId('ws'))).toBeUndefined();
        expect(await lockSignupForWrite(tx, sigId, null)).toBeUndefined();

        const locked = await lockSlotsForSignup(tx, sigId, fx.workspaceId);
        expect(locked.map((s) => s.id)).toEqual([slot.value.id]);
        expect(await lockSlotsForSignup(tx, sigId, makeId('ws'))).toEqual([]);
        expect(await lockSlotsForSignup(tx, sigId, null)).toEqual([]);
      });
    });
  });

  describe('updateField', () => {
    it('updates label and records activity', async () => {
      const sigId = await createTestSignup(fx, 'Label update');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'note',
        label: 'Note',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');
      const r = await updateField(fx.db, fx.actor, created.value.id, { label: 'Updated' });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.label).toBe('Updated');
    });

    it('renames a field without waiting for someone part-way through signing up', async () => {
      const sigId = await createTestSignup(fx, 'Rename while committing');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!day.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { day: '2026-05-10' } });
      if (!slot.ok) throw new Error('slot setup failed');

      let renaming: ReturnType<typeof updateField> | undefined;
      let outcome: string | undefined;
      await fx.db.transaction(async (tx) => {
        // What `commitToSlot` does, held open: lock the slot row.
        await tx.select().from(slots).where(eq(slots.id, slot.value.id)).for('update');
        renaming = updateField(fx.db, fx.actor, day.value.id, { label: 'Date' });
        renaming.catch(() => undefined);
        // A label cannot move slot_at, so the rename has no business with the
        // slot rows and must finish while this one is still held.
        outcome = await Promise.race([
          renaming.then((r) => (r.ok ? 'renamed' : JSON.stringify(r))),
          untilBlockedOn(fx.db, tx, 5_000).then(
            () => 'blocked behind the slot row',
            () => 'neither finished nor blocked',
          ),
        ]);
      });
      // Let a blocked rename finish before the next test or the teardown runs.
      await renaming;
      expect(outcome).toBe('renamed');
    });

    it('renames a date or time field from the builder without waiting for someone part-way through signing up', async () => {
      const sigId = await createTestSignup(fx, 'Builder rename while committing');
      for (const [ref, fieldType] of [
        ['day', 'date'],
        ['start', 'time'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { day: '2026-05-10', start: '09:30' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T09:30:00.000Z');

      // What the builder's Fields dialog sends for a rename: the new label,
      // with the type and config just as the server listed them.
      const listed = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      const saves = listed.map((f) => ({
        id: f.id,
        body: { label: `${f.label} (renamed)`, fieldType: f.config.fieldType, config: f.config },
      }));
      const outcomes: string[] = [];
      const pending: Promise<unknown>[] = [];
      const held = fx.db.transaction(async (tx) => {
        // What `commitToSlot` does, held open: lock the slot row.
        await tx.select().from(slots).where(eq(slots.id, slot.value.id)).for('update');
        for (const save of saves) {
          const renaming = updateField(fx.db, fx.actor, save.id, save.body);
          pending.push(renaming.catch(() => undefined));
          // The type and config are the ones the field has, so neither the
          // anchor nor slot_at can move, and the rename must finish while this
          // one is still held.
          outcomes.push(
            await Promise.race([
              renaming.then((r) => (r.ok ? 'renamed' : JSON.stringify(r))),
              untilBlockedOn(fx.db, tx, 5_000).then(
                () => 'blocked behind the slot row',
                () => 'neither finished nor blocked',
              ),
            ]),
          );
        }
      });
      // Let a blocked rename finish before the next test or the teardown runs,
      // even when something above threw.
      await held.finally(() => Promise.all(pending));
      expect(outcomes).toEqual(['renamed', 'renamed']);

      const after = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      expect(after.map((f) => [f.label, f.fieldType])).toEqual([
        ['day (renamed)', 'date'],
        ['start (renamed)', 'time'],
      ]);
      // The log says what changed, not what the dialog happened to send.
      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      const logged = acts.filter((a) => a.eventType === 'field.updated').map((a) => a.payload);
      expect(logged).toHaveLength(listed.length);
      expect(logged).toEqual(
        expect.arrayContaining(
          listed.map((f) => ({
            fieldId: f.id,
            ref: f.ref,
            changes: { label: `${f.label} (renamed)` },
          })),
        ),
      );
    });

    it('writes and logs nothing for a save of what the field already has', async () => {
      const sigId = await createTestSignup(fx, 'Save without a change');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!day.ok) throw new Error('setup failed');
      const before = await fieldVersion(day.value.id);
      expect(before).toBeDefined();

      // What the builder's Fields dialog sends when it is opened and saved
      // without an edit: the label, type and config as the server listed them.
      const [listed] = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      if (!listed) throw new Error('field not listed');
      const asListed = {
        label: listed.label,
        fieldType: listed.config.fieldType,
        config: listed.config,
      };
      for (const save of [asListed, { ...asListed, sortOrder: listed.sortOrder }]) {
        const r = await updateField(fx.db, fx.actor, day.value.id, save);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (r.ok) expect(r.value).toEqual(day.value);
      }
      // No UPDATE ran: one writing the same values would still change xmin.
      expect(await fieldVersion(day.value.id)).toBe(before);
      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      expect(acts.some((a) => a.eventType === 'field.updated')).toBe(false);
    });

    it('refuses an update with nothing in it', async () => {
      const sigId = await createTestSignup(fx, 'Empty save');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!day.ok) throw new Error('setup failed');
      const before = await fieldVersion(day.value.id);

      // What the PATCH route passes on for a body that is not JSON, and what
      // an MCP update_field call with only the field id comes down to.
      const r = await updateField(fx.db, fx.actor, day.value.id, {});
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('invalid_input');
      expect(await fieldVersion(day.value.id)).toBe(before);
    });

    it('writes a config that only differs by a default the row was saved without', async () => {
      const sigId = await createTestSignup(fx, 'Default filled in');
      const note = await addField(fx.db, fx.actor, sigId, {
        ref: 'note',
        label: 'Note',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!note.ok) throw new Error('setup failed');
      // As an older write could have left it: no maxLength, so no limit.
      await fx.db
        .update(slotFields)
        .set({ config: { fieldType: 'text' } })
        .where(eq(slotFields.id, note.value.id));

      // Parsing fills in maxLength: 200, which is a limit the row did not
      // have, so this is a change and is saved, not skipped as a resend.
      const r = await updateField(fx.db, fx.actor, note.value.id, {
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const [after] = await fx.db
        .select()
        .from(slotFields)
        .where(eq(slotFields.id, note.value.id))
        .limit(1);
      expect(after?.config).toEqual({ fieldType: 'text', maxLength: 200 });
    });

    it('does not deadlock with someone signing up for a slot whose slot_at changes', async () => {
      const sigId = await createTestSignup(fx, 'Reorder commit race');
      const ids: Record<string, string> = {};
      for (const [ref, fieldType] of [
        ['doors', 'time'],
        ['day', 'date'],
        ['start', 'time'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
        ids[ref] = f.value.id;
      }
      // `start` sorts after the date, so it is the time that pairs with it,
      // and this slot leaves it blank.
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { doors: '18:30', day: '2026-05-10' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');

      // Moved ahead of the date, no time is left after it and the first one,
      // `doors`, pairs instead: the reorder rewrites the slot row.
      const at = { signupId: sigId, workspaceId: fx.workspaceId, slotId: slot.value.id };
      const r = await whileSigningUp(fx.db, at, () =>
        updateField(fx.db, fx.actor, ids['start']!, { sortOrder: 0 }),
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-05-10T18:30:00.000Z');
    });

    it('waits for a settings save in flight and keeps what it saved', async () => {
      const sigId = await createTestSignup(fx, 'Retype settings race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');

      let retyping: ReturnType<typeof updateField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // What `updateSignup` does, held open: lock the signup, save a setting.
        await tx.select().from(signups).where(eq(signups.id, sigId)).for('no key update');
        await tx
          .update(signups)
          .set({ settings: { sendReminders: false } })
          .where(eq(signups.id, sigId));
        // Retyping to the signup's first date field re-anchors, which writes
        // settings too.
        retyping = updateField(fx.db, fx.actor, created.value.id, {
          fieldType: 'date',
          config: { fieldType: 'date' },
        });
        await untilServiceBlockedOn(fx.db, tx, retyping);
      });
      await held.finally(() => settle(retyping));
      const r = await retyping!;
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      expect(after?.settings).toMatchObject({ sendReminders: false, reminderFromFieldRef: 'day' });
    });

    it('returns not_found when the field is deleted while it waits for the lock', async () => {
      const sigId = await createTestSignup(fx, 'Update delete race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'note',
        label: 'Note',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');

      let renaming: ReturnType<typeof updateField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // What `deleteField` does, held open: lock the signup, delete the field.
        await tx.select().from(signups).where(eq(signups.id, sigId)).for('no key update');
        await tx.delete(slotFields).where(eq(slotFields.id, created.value.id));
        // Still sees the field, since the delete has not committed.
        renaming = updateField(fx.db, fx.actor, created.value.id, { label: 'Notes' });
        await untilServiceBlockedOn(fx.db, tx, renaming);
      });
      await held.finally(() => settle(renaming));
      const r = await renaming!;
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('checks a config against the type a retype in flight leaves the field with', async () => {
      const sigId = await createTestSignup(fx, 'Update retype race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'note',
        label: 'Note',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');

      let configuring: ReturnType<typeof updateField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        // What another `updateField` does, held open: lock the signup, retype.
        await tx.select().from(signups).where(eq(signups.id, sigId)).for('no key update');
        await tx
          .update(slotFields)
          .set({ fieldType: 'number', config: { fieldType: 'number' } })
          .where(eq(slotFields.id, created.value.id));
        // Fine for the text field this call can still see.
        configuring = updateField(fx.db, fx.actor, created.value.id, {
          config: { fieldType: 'text', maxLength: 50 },
        });
        await untilServiceBlockedOn(fx.db, tx, configuring);
      });
      await held.finally(() => settle(configuring));
      const r = await configuring!;
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');

      const [after] = await fx.db
        .select()
        .from(slotFields)
        .where(eq(slotFields.id, created.value.id))
        .limit(1);
      expect(after?.config).toEqual({ fieldType: 'number' });
    });

    it('rejects ref rename (extra key in update payload)', async () => {
      const sigId = await createTestSignup(fx, 'No rename');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!created.ok) throw new Error('setup failed');
      const r = await updateField(fx.db, fx.actor, created.value.id, {
        ref: 'newref',
      } as unknown as Record<string, unknown>);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
    });

    it('stores padded List choices trimmed, so a slot can be set to one', async () => {
      const sigId = await createTestSignup(fx, 'Padded choices');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'shift',
        label: 'Shift',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: [' PM ', 'AM'] },
      });
      if (!created.ok) throw new Error(`setup failed: ${JSON.stringify(created)}`);
      expect(created.value.config).toEqual({ fieldType: 'enum', choices: ['PM', 'AM'] });

      const updated = await updateField(fx.db, fx.actor, created.value.id, {
        config: { fieldType: 'enum', choices: ['AM', '  Evening', 'PM  '] },
      });
      if (!updated.ok) throw new Error(`update failed: ${JSON.stringify(updated)}`);
      const [row] = await fx.db
        .select({ config: slotFields.config })
        .from(slotFields)
        .where(eq(slotFields.id, created.value.id));
      expect(row?.config).toEqual({ fieldType: 'enum', choices: ['AM', 'Evening', 'PM'] });

      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { shift: 'PM' } });
      expect(slot.ok, JSON.stringify(slot)).toBe(true);
      if (!slot.ok) return;
      const edited = await updateSlot(fx.db, fx.actor, slot.value.id, {
        values: { shift: 'Evening' },
      });
      expect(edited.ok, JSON.stringify(edited)).toBe(true);
    });

    it('refuses a blank or repeated List choice, adding or changing a field', async () => {
      const sigId = await createTestSignup(fx, 'Blank and repeated choices');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'shift',
        label: 'Shift',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['AM', 'PM'] },
      });
      if (!created.ok) throw new Error('setup failed');
      for (const choices of [
        [' ', 'AM'],
        ['AM', 'AM'],
      ]) {
        const added = await addField(fx.db, fx.actor, sigId, {
          ref: 'other',
          label: 'Other',
          fieldType: 'enum',
          config: { fieldType: 'enum', choices },
        });
        expect(added.ok ? null : added.error.code).toBe('invalid_input');
        const updated = await updateField(fx.db, fx.actor, created.value.id, {
          config: { fieldType: 'enum', choices },
        });
        expect(updated.ok ? null : updated.error.code).toBe('invalid_input');
      }
      const [row] = await fx.db
        .select({ config: slotFields.config })
        .from(slotFields)
        .where(eq(slotFields.id, created.value.id));
      expect(row?.config).toEqual({ fieldType: 'enum', choices: ['AM', 'PM'] });
    });

    it('rejects tightening enum choices that drops an in-use value', async () => {
      const sigId = await createTestSignup(fx, 'Tighten enum');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'subject',
        label: 'Subject',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Math', 'Science'] },
      });
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, sigId, {
        values: { subject: 'Science' },
      });
      if (!slotR.ok) throw new Error('slot setup failed');

      const r = await updateField(fx.db, fx.actor, created.value.id, {
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Math'] },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('conflict');
    });

    /** A signup with a Number field `qty` and one slot per value given. */
    async function numberFieldWithSlots(
      title: string,
      values: unknown[],
    ): Promise<{ fieldId: string; slotIds: string[] }> {
      const sigId = await createTestSignup(fx, title);
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'qty',
        label: 'Quantity',
        fieldType: 'number',
        config: { fieldType: 'number' },
      });
      if (!created.ok) throw new Error('setup failed');
      const slotIds: string[] = [];
      for (const qty of values) {
        const slot = await addSlot(fx.db, fx.actor, sigId, { values: { qty } });
        if (!slot.ok) throw new Error(`slot setup failed: ${JSON.stringify(slot)}`);
        slotIds.push(slot.value.id);
      }
      return { fieldId: created.value.id, slotIds };
    }

    async function storedQty(slotIds: string[]): Promise<unknown[]> {
      const out: unknown[] = [];
      for (const id of slotIds) {
        const [row] = await fx.db
          .select({ values: slots.values })
          .from(slots)
          .where(eq(slots.id, id));
        out.push(row?.values.qty);
      }
      return out;
    }

    it('turns stored numbers into text when a Number field becomes Text', async () => {
      const { fieldId, slotIds } = await numberFieldWithSlots('Number to text', [2, 3.5, null]);

      const r = await updateField(fx.db, fx.actor, fieldId, {
        fieldType: 'text',
        config: { fieldType: 'text', maxLength: 200 },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await storedQty(slotIds)).toEqual(['2', '3.5', null]);

      const [logged] = await fx.db
        .select({ payload: activity.payload })
        .from(activity)
        .where(and(eq(activity.eventType, 'field.updated'), sql`payload->>'fieldId' = ${fieldId}`));
      expect(logged?.payload).toMatchObject({ convertedSlotValues: 2 });
    });

    it('turns stored numbers into choices when a Number field becomes a List', async () => {
      const { fieldId, slotIds } = await numberFieldWithSlots('Number to list', [2, 3.5]);

      const r = await updateField(fx.db, fx.actor, fieldId, {
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['2', '3.5'] },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await storedQty(slotIds)).toEqual(['2', '3.5']);
    });

    it('keeps amounts when a Money field changes currency or type, and refuses one that no longer fits', async () => {
      const { fieldId, slotIds } = await numberFieldWithSlots('Number to money', [22, 7.5, null]);
      const retype = (config: SlotFieldConfig) =>
        updateField(fx.db, fx.actor, fieldId, { fieldType: config.fieldType, config });

      expect((await retype({ fieldType: 'money', currency: 'USD' })).ok).toBe(true);
      expect((await retype({ fieldType: 'money', currency: 'EUR' })).ok).toBe(true);
      expect(await storedQty(slotIds)).toEqual([22, 7.5, null]);

      // Yen have no decimals, so 7.5 of them can't be written.
      const yen = await retype({ fieldType: 'money', currency: 'JPY' });
      expect(yen).toMatchObject({
        ok: false,
        error: {
          code: 'conflict',
          details: { reason: 'invalidates_slot_values', slotIds: [slotIds[1]], count: 1 },
        },
      });

      expect((await retype({ fieldType: 'text', maxLength: 200 })).ok).toBe(true);
      expect(await storedQty(slotIds)).toEqual(['22', '7.5', null]);
    });

    it('sends as many statements converting 50 numbers to text as converting 5', async () => {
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
      const convert = async (n: number) => {
        const values = Array.from({ length: n }, (_, i) => i + 0.5);
        const { fieldId, slotIds } = await numberFieldWithSlots(`Convert ${n}`, values);
        statements = 0;
        const r = await updateField(countingDb, fx.actor, fieldId, {
          fieldType: 'text',
          config: { fieldType: 'text', maxLength: 200 },
        });
        expect(r.ok, JSON.stringify(r)).toBe(true);
        expect(await storedQty(slotIds)).toEqual(values.map(String));
        return statements;
      };
      try {
        const few = await convert(5);
        const many = await convert(50);
        expect(many).toBe(few);
      } finally {
        await countingClient.end();
      }
    });

    it('refuses a Number field becoming a List without every stored number, and changes nothing', async () => {
      const { fieldId, slotIds } = await numberFieldWithSlots('Number to short list', [2, 3.5]);

      const r = await updateField(fx.db, fx.actor, fieldId, {
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['2'] },
      });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toMatchObject({
          code: 'conflict',
          details: { reason: 'invalidates_slot_values', slotIds: [slotIds[1]], count: 1 },
        });
      }
      expect(await storedQty(slotIds)).toEqual([2, 3.5]);
      const [field] = await fx.db.select().from(slotFields).where(eq(slotFields.id, fieldId));
      expect(field?.fieldType).toBe('number');
    });

    it('refuses a Number field becoming Text too short for a stored number', async () => {
      const { fieldId, slotIds } = await numberFieldWithSlots('Number to short text', [12345]);

      const r = await updateField(fx.db, fx.actor, fieldId, {
        fieldType: 'text',
        config: { fieldType: 'text', maxLength: 3 },
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('conflict');
      expect(await storedQty(slotIds)).toEqual([12345]);
    });

    it('still refuses a Text field with words in it becoming a Number', async () => {
      const sigId = await createTestSignup(fx, 'Text to number');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'qty',
        label: 'Quantity',
        fieldType: 'text',
        config: { fieldType: 'text', maxLength: 200 },
      });
      if (!created.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { qty: '2 dozen' } });
      if (!slot.ok) throw new Error('slot setup failed');

      const r = await updateField(fx.db, fx.actor, created.value.id, {
        fieldType: 'number',
        config: { fieldType: 'number' },
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('conflict');
    });

    it('checks stored values against a slot add in flight', async () => {
      const sigId = await createTestSignup(fx, 'Tighten enum during add');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'subject',
        label: 'Subject',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Math', 'Science'] },
      });
      if (!created.ok) throw new Error('setup failed');

      let tightening: ReturnType<typeof updateField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const added = await addSlot(tx as unknown as Db, fx.actor, sigId, {
          values: { subject: 'Science' },
        });
        expect(added.ok, JSON.stringify(added)).toBe(true);
        // Cannot see the new slot, since the add has not committed.
        tightening = updateField(fx.db, fx.actor, created.value.id, {
          fieldType: 'enum',
          config: { fieldType: 'enum', choices: ['Math'] },
        });
        await untilServiceBlockedOn(fx.db, tx, tightening);
      });
      await held.finally(() => settle(tightening));
      const r = await tightening!;
      expect(r.ok, JSON.stringify(r)).toBe(false);
      if (!r.ok) expect(r.error).toMatchObject({ code: 'conflict', details: { count: 1 } });
      const [field] = await fx.db
        .select()
        .from(slotFields)
        .where(eq(slotFields.id, created.value.id));
      expect(field?.config).toEqual({ fieldType: 'enum', choices: ['Math', 'Science'] });
    });

    it('checks stored values against a slot edit in flight', async () => {
      const sigId = await createTestSignup(fx, 'Retype during edit');
      const when = await addField(fx.db, fx.actor, sigId, {
        ref: 'when',
        label: 'When',
        fieldType: 'text',
        config: { fieldType: 'text', maxLength: 200 },
      });
      if (!when.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { when: '2026-05-10' } });
      if (!slot.ok) throw new Error('slot setup failed');

      let retyping: ReturnType<typeof updateField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const edited = await updateSlot(tx as unknown as Db, fx.actor, slot.value.id, {
          values: { when: 'Sat 9am' },
        });
        expect(edited.ok, JSON.stringify(edited)).toBe(true);
        // Still sees a date in every slot, since the edit has not committed.
        retyping = updateField(fx.db, fx.actor, when.value.id, {
          fieldType: 'date',
          config: { fieldType: 'date' },
        });
        await untilServiceBlockedOn(fx.db, tx, retyping);
      });
      await held.finally(() => settle(retyping));
      const r = await retyping!;
      // Let through, the field became the reminder anchor with "Sat 9am" in
      // it: slot_at went null and this slot's reminders stopped, unannounced.
      expect(r.ok, JSON.stringify(r)).toBe(false);
      if (!r.ok) {
        expect(r.error).toMatchObject({ code: 'conflict' });
        expect(r.error.details).toMatchObject({ slotIds: [slot.value.id] });
      }
      const [field] = await fx.db.select().from(slotFields).where(eq(slotFields.id, when.value.id));
      expect(field?.fieldType).toBe('text');
    });

    it('checks stored values without waiting for someone part-way through signing up', async () => {
      const sigId = await createTestSignup(fx, 'Field saves while committing');
      const config = { fieldType: 'enum', choices: ['Math', 'Science'] } as const;
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'subject',
        label: 'Subject',
        fieldType: 'enum',
        config,
      });
      if (!created.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { subject: 'Science' } });
      if (!slot.ok) throw new Error('slot setup failed');

      // What the builder's Fields dialog sends for a rename (the type and
      // config come along unchanged), and a choice added from a slot's cell.
      const saves = [
        { label: 'Class', fieldType: 'enum', config },
        { fieldType: 'enum', config: { ...config, choices: [...config.choices, 'Music'] } },
      ];
      const outcomes: string[] = [];
      const pending: Promise<unknown>[] = [];
      const held = fx.db.transaction(async (tx) => {
        // What `commitToSlot` does, held open: lock the slot row.
        await tx.select().from(slots).where(eq(slots.id, slot.value.id)).for('update');
        for (const save of saves) {
          const saving = updateField(fx.db, fx.actor, created.value.id, save);
          pending.push(saving.catch(() => undefined));
          // Neither can make the stored value invalid, and the check only
          // reads the slot rows, so both finish while this one is still held.
          outcomes.push(
            await Promise.race([
              saving.then((r) => (r.ok ? 'saved' : JSON.stringify(r))),
              untilBlockedOn(fx.db, tx, 5_000).then(
                () => 'blocked behind the slot row',
                () => 'neither finished nor blocked',
              ),
            ]),
          );
        }
      });
      // Let a blocked save finish before the next test or the teardown runs,
      // even when something above threw.
      await held.finally(() => Promise.all(pending));
      expect(outcomes).toEqual(['saved', 'saved']);
    });

    it('does not check stored values for a rename or a reorder', async () => {
      const sigId = await createTestSignup(fx, 'Rename skips the scan');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'subject',
        label: 'Subject',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Math', 'Science'] },
      });
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, sigId, { values: { subject: 'Science' } });
      if (!slotR.ok) throw new Error('slot setup failed');
      // A value the field would refuse today, as an older write could have left
      // it. Only a type or config change has any business tripping over it.
      await fx.db
        .update(slots)
        .set({ values: { subject: 'Art' } })
        .where(eq(slots.id, slotR.value.id));

      const renamed = await updateField(fx.db, fx.actor, created.value.id, { label: 'Class' });
      expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
      const moved = await updateField(fx.db, fx.actor, created.value.id, { sortOrder: 5 });
      expect(moved.ok, JSON.stringify(moved)).toBe(true);

      // A rename from the builder's Fields dialog, which sends the config back
      // as the server listed it: in jsonb's key order, not the schema's. Still
      // the config the field has, so still nothing to check.
      const [asListed] = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      if (!asListed) throw new Error('field not listed');
      expect(Object.keys(asListed.config)).toEqual(['choices', 'fieldType']);
      const builderRename = await updateField(fx.db, fx.actor, created.value.id, {
        label: 'Lesson',
        fieldType: asListed.config.fieldType,
        config: asListed.config,
      });
      expect(builderRename.ok, JSON.stringify(builderRename)).toBe(true);

      const retyped = await updateField(fx.db, fx.actor, created.value.id, {
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['Math', 'Science', 'Music'] },
      });
      expect(retyped.ok).toBe(false);
      if (retyped.ok) return;
      expect(retyped.error.code).toBe('conflict');
    });
  });

  describe('deleteField', () => {
    it('deletes a field with stored slot values and clears those values from all slots', async () => {
      const sigId = await createTestSignup(fx, 'Delete clears values');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, sigId, {
        values: { teacher: 'Ms. J' },
      });
      if (!slotR.ok) throw new Error('slot setup failed');

      const r = await deleteField(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slotR.value.id)).limit(1);
      const values = (after?.values ?? {}) as Record<string, unknown>;
      expect(values['teacher']).toBeUndefined();
    });

    it('deletes a field with no stored values', async () => {
      const sigId = await createTestSignup(fx, 'Delete ok');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'unused',
        label: 'Unused',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');
      const r = await deleteField(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);

      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      expect(acts.some((a) => a.eventType === 'field.deleted')).toBe(true);
    });

    it('clears reminderFromFieldRef in signup settings when the referenced field is deleted', async () => {
      const sigId = await createTestSignup(fx, 'Delete clears reminder');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'deadline',
        label: 'Deadline',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!created.ok) throw new Error('field setup failed');
      const upd = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { reminderFromFieldRef: 'deadline' },
      });
      if (!upd.ok) throw new Error('settings setup failed');

      const r = await deleteField(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);

      const [after] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      const settings = (after?.settings ?? {}) as { reminderFromFieldRef?: string };
      expect(settings.reminderFromFieldRef).toBeUndefined();
    });

    it('removes the deleted field ref from groupByFieldRefs', async () => {
      const sigId = await createTestSignup(fx, 'Delete removes groupBy');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'category',
        label: 'Category',
        fieldType: 'enum',
        config: { fieldType: 'enum', choices: ['A', 'B'] },
      });
      if (!created.ok) throw new Error('field setup failed');
      const upd = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { groupByFieldRefs: ['category'] },
      });
      if (!upd.ok) throw new Error('settings setup failed');

      const r = await deleteField(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);

      const [after] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      const settings = (after?.settings ?? {}) as { groupByFieldRefs?: string[] };
      expect(settings.groupByFieldRefs ?? []).toEqual([]);
    });

    it('ungroups and moves the anchor when the grouped date field is the anchor', async () => {
      const sigId = await createTestSignup(fx, 'Delete the grouped anchor');
      const first = await addField(fx.db, fx.actor, sigId, {
        ref: 'first-day',
        label: 'First day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!first.ok) throw new Error('first-day setup failed');
      const second = await addField(fx.db, fx.actor, sigId, {
        ref: 'second-day',
        label: 'Second day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!second.ok) throw new Error('second-day setup failed');
      const upd = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { reminderFromFieldRef: 'first-day', groupByFieldRefs: ['first-day'] },
      });
      if (!upd.ok) throw new Error('settings setup failed');

      const r = await deleteField(fx.db, fx.actor, first.value.id);
      expect(r.ok).toBe(true);

      const [after] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      const settings = (after?.settings ?? {}) as {
        groupByFieldRefs?: string[];
        reminderFromFieldRef?: string;
      };
      expect(settings.groupByFieldRefs ?? []).toEqual([]);
      expect(settings.reminderFromFieldRef).not.toBe('first-day');
    });

    it('recomputes slot_at on remaining slots after the configured date field is deleted', async () => {
      const sigId = await createTestSignup(fx, 'Delete recomputes slot_at');
      const fldA = await addField(fx.db, fx.actor, sigId, {
        ref: 'field-a',
        label: 'Field A',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!fldA.ok) throw new Error('field-a setup failed');
      const fldB = await addField(fx.db, fx.actor, sigId, {
        ref: 'field-b',
        label: 'Field B',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!fldB.ok) throw new Error('field-b setup failed');
      const upd = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { reminderFromFieldRef: 'field-a' },
      });
      if (!upd.ok) throw new Error('settings setup failed');

      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { 'field-b': '2026-06-15' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt).toBeNull();

      const r = await deleteField(fx.db, fx.actor, fldA.value.id);
      expect(r.ok).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });

    it('does not deadlock with someone signing up for one of the slots', async () => {
      const sigId = await createTestSignup(fx, 'Delete commit race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { teacher: 'Ms. J' } });
      if (!slot.ok) throw new Error('slot setup failed');

      const at = { signupId: sigId, workspaceId: fx.workspaceId, slotId: slot.value.id };
      const r = await whileSigningUp(fx.db, at, () =>
        deleteField(fx.db, fx.actor, created.value.id),
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect((after?.values ?? {}) as Record<string, unknown>).toEqual({});
    });
    it('returns not_found to a second delete of the same field that waited for the lock', async () => {
      const sigId = await createTestSignup(fx, 'Delete delete race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');

      let second: ReturnType<typeof deleteField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const first = await deleteField(tx as unknown as Db, fx.actor, created.value.id);
        expect(first.ok, JSON.stringify(first)).toBe(true);
        // Still sees the field, since the first delete has not committed.
        second = deleteField(fx.db, fx.actor, created.value.id);
        await untilServiceBlockedOn(fx.db, tx, second);
      });
      await held.finally(() => settle(second));
      const r = await second!;
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');

      const deletes = await fx.db
        .select()
        .from(activity)
        .where(and(eq(activity.signupId, sigId), eq(activity.eventType, 'field.deleted')));
      expect(deletes).toHaveLength(1);
    });

    it('leaves alone a field given the same ref while a stale delete waited', async () => {
      const sigId = await createTestSignup(fx, 'Delete re-add race');
      const created = await addField(fx.db, fx.actor, sigId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');

      let slotId: string | undefined;
      let second: ReturnType<typeof deleteField> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const first = await deleteField(tx as unknown as Db, fx.actor, created.value.id);
        expect(first.ok, JSON.stringify(first)).toBe(true);
        const readded = await addField(tx as unknown as Db, fx.actor, sigId, {
          ref: 'teacher',
          label: 'Teacher',
          fieldType: 'text',
          config: { fieldType: 'text' },
        });
        if (!readded.ok) throw new Error('re-add failed');
        const slot = await addSlot(tx as unknown as Db, fx.actor, sigId, {
          values: { teacher: 'Ms. J' },
        });
        if (!slot.ok) throw new Error('slot setup failed');
        slotId = slot.value.id;
        // Started with the old field's id, which it can still see.
        second = deleteField(fx.db, fx.actor, created.value.id);
        await untilServiceBlockedOn(fx.db, tx, second);
      });
      await held.finally(() => settle(second));
      const r = await second!;
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slotId!)).limit(1);
      expect(after?.values).toEqual({ teacher: 'Ms. J' });
    });
  });

  describe('a field reached through another signup', () => {
    // The field routes nest the field under a signup id. Named with a
    // signup in the same workspace that isn't its own, a field is not found.
    async function fieldOfAnotherSignup(): Promise<{ otherId: string; fieldId: string }> {
      const ownId = await createTestSignup(fx, 'Owns the field');
      const otherId = await createTestSignup(fx, 'Named in the URL');
      const created = await addField(fx.db, fx.actor, ownId, {
        ref: 'teacher',
        label: 'Teacher',
        fieldType: 'text',
        config: { fieldType: 'text' },
      });
      if (!created.ok) throw new Error('setup failed');
      return { otherId, fieldId: created.value.id };
    }

    it('updateField answers not_found and leaves the field as it was', async () => {
      const { otherId, fieldId } = await fieldOfAnotherSignup();
      const r = await updateField(fx.db, fx.actor, fieldId, { label: 'Renamed' }, otherId);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');

      const [after] = await fx.db.select().from(slotFields).where(eq(slotFields.id, fieldId));
      expect(after?.label).toBe('Teacher');
    });

    it('deleteField answers not_found and leaves the field in place', async () => {
      const { otherId, fieldId } = await fieldOfAnotherSignup();
      const r = await deleteField(fx.db, fx.actor, fieldId, otherId);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');

      const after = await fx.db.select().from(slotFields).where(eq(slotFields.id, fieldId));
      expect(after).toHaveLength(1);
    });
  });

  describe('rebuildSlotAt', () => {
    it('writes only the slots that move, to a new instant or to none, in one pass', async () => {
      const sigId = await createTestSignup(fx, 'Rebuild in one statement');
      for (const [ref, fieldType] of [
        ['day', 'date'],
        ['day2', 'date'],
        ['start', 'time'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const add = async (values: Record<string, string>) => {
        const r = await addSlot(fx.db, fx.actor, sigId, { values });
        if (!r.ok) throw new Error('slot setup failed');
        return r.value.id;
      };
      const moves = await add({ day: '2026-05-10', day2: '2026-07-04', start: '09:30' });
      const clears = await add({ day: '2026-05-11' });
      const stays = await add({ day: '2026-05-12', day2: '2026-05-12', start: '18:00' });
      const at = async (id: string) =>
        (await fx.db.select().from(slots).where(eq(slots.id, id)))[0]?.slotAt?.toISOString() ??
        null;
      expect(await at(clears)).toBe('2026-05-11T12:00:00.000Z');
      const untouched = await rowVersion(stays);

      const r = await fx.db.transaction(async (tx) => {
        // Move the anchor underneath the rebuild, as updateSignup does.
        const settings = { reminderFromFieldRef: 'day2' };
        await tx.update(signups).set({ settings }).where(eq(signups.id, sigId));
        return rebuildSlotAt(
          tx,
          sigId,
          fx.workspaceId,
          settings,
          await listFieldsForSignup(tx, await signupRef(tx, sigId)),
        );
      });
      expect(r).toEqual({ updated: 2 });
      expect(await at(moves)).toBe('2026-07-04T09:30:00.000Z');
      expect(await at(clears)).toBeNull();
      expect(await at(stays)).toBe('2026-05-12T18:00:00.000Z');
      expect(await rowVersion(stays)).toBe(untouched);
    });

    it('writes nothing when no slot moves, one the driver misreads included', async () => {
      const sigId = await createTestSignup(fx, 'Rebuild with nothing to do');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!day.ok) throw new Error('setup failed');
      const ids: string[] = [];
      for (const date of ['2026-05-10', '1920-06-01']) {
        const slot = await addSlot(fx.db, fx.actor, sigId, { values: { day: date } });
        if (!slot.ok) throw new Error('slot setup failed');
        ids.push(slot.value.id);
      }
      const before = await Promise.all(ids.map(rowVersion));
      const r = await fx.db.transaction(async (tx) => {
        // The app's connections start on UTC, but a session can set another
        // zone. On Amsterdam time Postgres prints the 1920 instant with an
        // offset of +01:19:32, which the driver reads as an Invalid Date, so the
        // check in JS sees that slot move on every rebuild; Postgres sees it
        // has not.
        await tx.execute(sql`set local time zone 'Europe/Amsterdam'`);
        return rebuildSlotAt(
          tx,
          sigId,
          fx.workspaceId,
          { reminderFromFieldRef: 'day' },
          await listFieldsForSignup(tx, await signupRef(tx, sigId)),
        );
      });
      expect(r).toEqual({ updated: 0 });
      expect(await Promise.all(ids.map(rowVersion))).toEqual(before);
    });

    it('gives a stored date before 1900 no instant rather than failing', async () => {
      const sigId = await createTestSignup(fx, 'Rebuild over a year-zero date');
      for (const ref of ['day', 'day2']) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType: 'date',
          config: { fieldType: 'date' },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, { values: { day: '2026-05-10' } });
      if (!slot.ok) throw new Error('slot setup failed');
      // Written straight to the row, as a slot saved before the services
      // refused these years would be. Postgres has no year 0, so turning this
      // into a timestamptz used to fail the whole rebuild.
      await fx.db
        .update(slots)
        .set({ values: { day: '2026-05-10', day2: '0000-01-01' } })
        .where(eq(slots.id, slot.value.id));

      const r = await fx.db.transaction(async (tx) => {
        const settings = { reminderFromFieldRef: 'day2' };
        await tx.update(signups).set({ settings }).where(eq(signups.id, sigId));
        return rebuildSlotAt(
          tx,
          sigId,
          fx.workspaceId,
          settings,
          await listFieldsForSignup(tx, await signupRef(tx, sigId)),
        );
      });
      expect(r).toEqual({ updated: 1 });
      const [row] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id));
      expect(row?.slotAt).toBeNull();
    });
  });

  describe('updateSignup recomputes slot_at', () => {
    it('updates slot_at on existing slots when reminderFromFieldRef changes', async () => {
      const sigId = await createTestSignup(fx, 'Reminder ref change');
      const fldA = await addField(fx.db, fx.actor, sigId, {
        ref: 'field-a',
        label: 'Field A',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!fldA.ok) throw new Error('field-a setup failed');
      const fldB = await addField(fx.db, fx.actor, sigId, {
        ref: 'field-b',
        label: 'Field B',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!fldB.ok) throw new Error('field-b setup failed');

      const settingsA = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { reminderFromFieldRef: 'field-a' },
      });
      if (!settingsA.ok) throw new Error('settings setup failed');

      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { 'field-a': '2026-05-10', 'field-b': '2026-06-15' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');

      const settingsB = await updateSignup(fx.db, fx.actor, sigId, {
        settings: { reminderFromFieldRef: 'field-b' },
      });
      expect(settingsB.ok).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });

    it('does not deadlock with someone signing up for a slot whose slot_at changes', async () => {
      const sigId = await createTestSignup(fx, 'Settings commit race');
      for (const ref of ['field-a', 'field-b']) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType: 'date',
          config: { fieldType: 'date' },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { 'field-a': '2026-05-10', 'field-b': '2026-06-15' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');

      const at = { signupId: sigId, workspaceId: fx.workspaceId, slotId: slot.value.id };
      const r = await whileSigningUp(fx.db, at, () =>
        updateSignup(fx.db, fx.actor, sigId, { settings: { reminderFromFieldRef: 'field-b' } }),
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });
  });

  describe('reminder anchor maintenance', () => {
    async function anchorOf(sigId: string): Promise<string | undefined> {
      const [row] = await fx.db.select().from(signups).where(eq(signups.id, sigId)).limit(1);
      return ((row?.settings ?? {}) as { reminderFromFieldRef?: string }).reminderFromFieldRef;
    }

    it('anchors a signup on the first date field it gains', async () => {
      const sigId = await createTestSignup(fx, 'First date anchors');
      expect(await anchorOf(sigId)).toBeUndefined();

      const slot = await addSlot(fx.db, fx.actor, sigId, { values: {} });
      if (!slot.ok) throw new Error('slot setup failed');

      const when = await addField(fx.db, fx.actor, sigId, {
        ref: 'when',
        label: 'When',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      expect(when.ok).toBe(true);
      expect(await anchorOf(sigId)).toBe('when');

      // The anchor is live: a value written to the new column becomes slot_at.
      const edited = await updateSlot(fx.db, fx.actor, slot.value.id, {
        values: { when: '2026-06-15' },
      });
      expect(edited.ok).toBe(true);
      expect(edited.ok && edited.value.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });

    it('leaves the anchor alone when a second date field is added', async () => {
      const sigId = await createTestSignup(fx, 'Second date is inert');
      const first = await addField(fx.db, fx.actor, sigId, {
        ref: 'first',
        label: 'First',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!first.ok) throw new Error('first setup failed');
      const second = await addField(fx.db, fx.actor, sigId, {
        ref: 'second',
        label: 'Second',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      expect(second.ok).toBe(true);
      expect(await anchorOf(sigId)).toBe('first');
    });

    it('moves the anchor to the next date field when its own is retyped', async () => {
      const sigId = await createTestSignup(fx, 'Retype moves anchor');
      const a = await addField(fx.db, fx.actor, sigId, {
        ref: 'a',
        label: 'A',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      const b = await addField(fx.db, fx.actor, sigId, {
        ref: 'b',
        label: 'B',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      if (!a.ok || !b.ok) throw new Error('field setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { a: '2026-05-10', b: '2026-06-15' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-05-10T12:00:00.000Z');

      const retyped = await updateField(fx.db, fx.actor, a.value.id, {
        fieldType: 'text',
        config: { fieldType: 'text', maxLength: 200 },
      });
      expect(retyped.ok).toBe(true);
      expect(await anchorOf(sigId)).toBe('b');

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });

    it('rebuilds slot_at when a time field is deleted, not only the date field', async () => {
      const sigId = await createTestSignup(fx, 'Time delete rebuilds');
      const day = await addField(fx.db, fx.actor, sigId, {
        ref: 'day',
        label: 'Day',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      const at = await addField(fx.db, fx.actor, sigId, {
        ref: 'at',
        label: 'At',
        fieldType: 'time',
        config: { fieldType: 'time' },
      });
      if (!day.ok || !at.ok) throw new Error('field setup failed');
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { day: '2026-06-15', at: '09:30' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      expect(slot.value.slotAt?.toISOString()).toBe('2026-06-15T09:30:00.000Z');

      const r = await deleteField(fx.db, fx.actor, at.value.id);
      expect(r.ok).toBe(true);
      expect(await anchorOf(sigId)).toBe('day');

      const [after] = await fx.db.select().from(slots).where(eq(slots.id, slot.value.id)).limit(1);
      expect(after?.slotAt?.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    });

    it('keeps the template anchor a signup was created with', async () => {
      // No template given, so the default one, whose date field is `date`.
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        title: 'Template anchor',
        description: '',
        tags: [],
        visibility: 'unlisted',
        settings: {},
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(await anchorOf(r.value.id)).toBe('date');
    });
  });

  describe('listFields', () => {
    it('returns fields ordered by sortOrder', async () => {
      const sigId = await createTestSignup(fx, 'List ordered');
      await addField(fx.db, fx.actor, sigId, {
        ref: 'b',
        label: 'B',
        fieldType: 'text',
        config: { fieldType: 'text' },
        sortOrder: 5,
      });
      await addField(fx.db, fx.actor, sigId, {
        ref: 'a',
        label: 'A',
        fieldType: 'text',
        config: { fieldType: 'text' },
        sortOrder: 1,
      });
      const r = await listFields(fx.db, fx.actor, sigId);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.map((f) => f.ref)).toEqual(['a', 'b']);
    });

    it('breaks a tie on sortOrder and createdAt by id, so every read agrees', async () => {
      const sigId = await createTestSignup(fx, 'List tie');
      // createSignup writes all its fields in one transaction, so they share a
      // createdAt; two of them on one sortOrder had no fixed order.
      const createdAt = new Date('2026-01-01T00:00:00Z');
      const ids = [makeId('fld'), makeId('fld')].sort();
      await fx.db.insert(slotFields).values(
        [ids[1]!, ids[0]!].map((id, i) => ({
          id,
          signupId: sigId,
          workspaceId: fx.workspaceId,
          ref: `tied-${i}`,
          label: `Tied ${i}`,
          fieldType: 'text' as const,
          sortOrder: 0,
          config: { fieldType: 'text' },
          createdAt,
        })),
      );
      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      expect(fields.map((f) => f.id)).toEqual(ids);
    });
  });

  describe('field order', () => {
    const textField = (ref: string) =>
      ({ ref, label: ref, fieldType: 'text', config: { fieldType: 'text' } }) as const;

    async function signupWith(
      title: string,
      refs: string[],
    ): Promise<{ sigId: string; ids: string[] }> {
      const sigId = await createTestSignup(fx, title);
      const ids: string[] = [];
      for (const ref of refs) {
        const r = await addField(fx.db, fx.actor, sigId, textField(ref));
        if (!r.ok) throw new Error(`${ref} setup failed`);
        ids.push(r.value.id);
      }
      return { sigId, ids };
    }

    const order = async (sigId: string) =>
      (await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId))).map((f) => [
        f.ref,
        f.sortOrder,
      ]);

    it('addField with beforeFieldId goes in front of that field and renumbers the rest', async () => {
      const { sigId, ids } = await signupWith('Add before', ['what', 'who']);
      const r = await addField(fx.db, fx.actor, sigId, {
        ...textField('first'),
        beforeFieldId: ids[0],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (r.ok) expect(r.value.sortOrder).toBe(0);
      expect(await order(sigId)).toEqual([
        ['first', 0],
        ['what', 1],
        ['who', 2],
      ]);

      const mid = await addField(fx.db, fx.actor, sigId, {
        ...textField('mid'),
        beforeFieldId: ids[1],
      });
      expect(mid.ok, JSON.stringify(mid)).toBe(true);
      expect(await order(sigId)).toEqual([
        ['first', 0],
        ['what', 1],
        ['mid', 2],
        ['who', 3],
      ]);
      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      expect(
        acts.find(
          (a) => a.eventType === 'field.created' && (a.payload as { ref: string }).ref === 'mid',
        )?.payload,
      ).toMatchObject({ beforeFieldId: ids[1] });
    });

    it('an append partway through a one-field-at-a-time renumbering does not tie', async () => {
      // A REST caller can renumber fields 0..n-1 by PATCHing sortOrder one
      // field at a time, as `nextSortOrder` explains for slots. An add landing
      // between two of those PATCHes must stay clear of 0..n-1.
      const sigId = await createTestSignup(fx, 'Append during renumber');
      const ids: Record<string, string> = {};
      for (const ref of ['a', 'b', 'c']) {
        const r = await addField(fx.db, fx.actor, sigId, { ...textField(ref), sortOrder: 0 });
        if (!r.ok) throw new Error(`${ref} setup failed`);
        ids[ref] = r.value.id;
      }
      expect((await updateField(fx.db, fx.actor, ids['b']!, { sortOrder: 1 })).ok).toBe(true);
      const d = await addField(fx.db, fx.actor, sigId, textField('d'));
      expect(d.ok, JSON.stringify(d)).toBe(true);
      expect((await updateField(fx.db, fx.actor, ids['c']!, { sortOrder: 2 })).ok).toBe(true);

      expect(await order(sigId)).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
        ['d', 3],
      ]);
    });

    it('addField with beforeFieldId unties fields that shared a sortOrder', async () => {
      const { sigId } = await signupWith('Add before a tie', ['what', 'who']);
      await fx.db.update(slotFields).set({ sortOrder: 0 }).where(eq(slotFields.signupId, sigId));
      const tied = await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId));
      const shown = tied.map((f) => f.ref);
      const r = await addField(fx.db, fx.actor, sigId, {
        ...textField('first'),
        beforeFieldId: tied[0]!.id,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await order(sigId)).toEqual([
        ['first', 0],
        [shown[0], 1],
        [shown[1], 2],
      ]);
    });

    it('addField refuses a beforeFieldId from another signup, or with a sortOrder', async () => {
      const { sigId } = await signupWith('Add before refused', ['what']);
      const other = await signupWith('Add before other', ['elsewhere']);
      const foreign = await addField(fx.db, fx.actor, sigId, {
        ...textField('nope'),
        beforeFieldId: other.ids[0],
      });
      expect(foreign.ok).toBe(false);
      if (!foreign.ok)
        expect(foreign.error).toMatchObject({ code: 'invalid_input', field: 'beforeFieldId' });
      const both = await addField(fx.db, fx.actor, sigId, {
        ...textField('nope'),
        beforeFieldId: (await listFieldsForSignup(fx.db, await signupRef(fx.db, sigId)))[0]!.id,
        sortOrder: 0,
      });
      expect(both.ok).toBe(false);
      if (!both.ok) expect(both.error).toMatchObject({ code: 'invalid_input', field: 'sortOrder' });
      expect(await order(sigId)).toEqual([['what', 0]]);
    });

    it('reorderFields numbers the fields 0..n-1 in the order given and logs it', async () => {
      const { sigId, ids } = await signupWith('Reorder fields', ['a', 'b', 'c']);
      const reversed = [...ids].reverse();
      const r = await reorderFields(fx.db, fx.actor, sigId, { fieldIds: reversed });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (r.ok) expect(r.value.map((f) => f.id)).toEqual(reversed);
      for (let i = 0; i < 3; i++) {
        expect(await order(sigId)).toEqual([
          ['c', 0],
          ['b', 1],
          ['a', 2],
        ]);
      }
      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, sigId));
      expect(acts.find((a) => a.eventType === 'field.reordered')?.payload).toEqual({
        fieldIds: reversed,
      });
    });

    it('reorderFields refuses a list that is not every field once, and changes nothing', async () => {
      const { sigId, ids } = await signupWith('Reorder fields refused', ['a', 'b']);
      const other = await signupWith('Reorder fields other', ['x']);
      for (const [fieldIds, details] of [
        [[ids[1]!], { missing: [ids[0]] }],
        [[ids[1]!, ids[0]!, ids[0]!], { duplicates: [ids[0]] }],
        [[ids[1]!, ids[0]!, other.ids[0]!], { unknown: [other.ids[0]] }],
      ] as const) {
        const r = await reorderFields(fx.db, fx.actor, sigId, { fieldIds });
        expect(r.ok).toBe(false);
        if (!r.ok)
          expect(r.error).toMatchObject({ code: 'invalid_input', field: 'fieldIds', details });
      }
      expect(await order(sigId)).toEqual([
        ['a', 0],
        ['b', 1],
      ]);
    });

    it('reorderFields moves slot_at when it changes which time pairs with the date', async () => {
      const sigId = await createTestSignup(fx, 'Reorder re-anchors');
      const ids: Record<string, string> = {};
      for (const [ref, fieldType] of [
        ['day', 'date'],
        ['start', 'time'],
        ['end', 'time'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
        ids[ref] = f.value.id;
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { day: '2026-05-10', start: '09:00', end: '17:00' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      const at = async () =>
        (
          await fx.db.select().from(slots).where(eq(slots.id, slot.value.id))
        )[0]?.slotAt?.toISOString();
      expect(await at()).toBe('2026-05-10T09:00:00.000Z');

      const r = await reorderFields(fx.db, fx.actor, sigId, {
        fieldIds: [ids.day!, ids.end!, ids.start!],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await at()).toBe('2026-05-10T17:00:00.000Z');
    });

    it('addField with beforeFieldId rebuilds slot_at when the renumbering unties two times', async () => {
      const sigId = await createTestSignup(fx, 'Add before re-anchors');
      const ids: Record<string, string> = {};
      for (const [ref, fieldType] of [
        ['day', 'date'],
        ['start', 'time'],
        ['end', 'time'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
        ids[ref] = f.value.id;
      }
      // start and end tied: reminder-fields breaks the tie by ref, so end
      // pairs with the date, while the list (by createdAt) shows start first.
      await fx.db.update(slotFields).set({ sortOrder: 1 }).where(eq(slotFields.id, ids.end!));
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { day: '2026-05-10', start: '09:00', end: '17:00' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      const at = async () =>
        (
          await fx.db.select().from(slots).where(eq(slots.id, slot.value.id))
        )[0]?.slotAt?.toISOString();
      expect(await at()).toBe('2026-05-10T17:00:00.000Z');

      const r = await addField(fx.db, fx.actor, sigId, {
        ...textField('notes'),
        beforeFieldId: ids.day!,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await order(sigId)).toEqual([
        ['notes', 0],
        ['day', 1],
        ['start', 2],
        ['end', 3],
      ]);
      expect(await at()).toBe('2026-05-10T09:00:00.000Z');
    });

    it('reorderFields leaves the slot rows alone when only a text column moves', async () => {
      const sigId = await createTestSignup(fx, 'Reorder text only');
      const ids: string[] = [];
      for (const [ref, fieldType] of [
        ['what', 'text'],
        ['day', 'date'],
      ] as const) {
        const f = await addField(fx.db, fx.actor, sigId, {
          ref,
          label: ref,
          fieldType,
          config: { fieldType },
        });
        if (!f.ok) throw new Error(`${ref} setup failed`);
        ids.push(f.value.id);
      }
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { what: 'Fruit', day: '2026-05-10' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      const before = await rowVersion(slot.value.id);
      const r = await reorderFields(fx.db, fx.actor, sigId, { fieldIds: [ids[1]!, ids[0]!] });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await rowVersion(slot.value.id)).toBe(before);
    });
  });

  describe('addSlot integrates with fields', () => {
    it('rejects values that don’t validate against fields', async () => {
      const sigId = await createTestSignup(fx, 'Slot validation');
      await addField(fx.db, fx.actor, sigId, {
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      const r = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: 'not-a-date' },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
    });

    it('derives slot_at from configured date+time fields', async () => {
      const sigId = await createTestSignup(fx, 'SlotAt deriv');
      await addField(fx.db, fx.actor, sigId, {
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      await addField(fx.db, fx.actor, sigId, {
        ref: 'time',
        label: 'Time',
        fieldType: 'time',
        config: { fieldType: 'time' },
      });
      const r = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: '2026-05-15', time: '09:30' },
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.slotAt?.toISOString()).toBe('2026-05-15T09:30:00.000Z');
    });
  });

  describe('a time with an end', () => {
    /** A signup with a date field and a time field. */
    async function shiftSignup(title: string) {
      const sigId = await createTestSignup(fx, title);
      await addField(fx.db, fx.actor, sigId, {
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        config: { fieldType: 'date' },
      });
      const field = await addField(fx.db, fx.actor, sigId, {
        ref: 'shift',
        label: 'Shift',
        fieldType: 'time',
        config: { fieldType: 'time' },
      });
      if (!field.ok) throw new Error('field setup failed');
      return sigId;
    }

    it('takes a start alone or a start and an end, and times the slot from its start', async () => {
      const sigId = await shiftSignup('Shift range');
      const ranged = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: '2026-05-15', shift: '09:30-12:00' },
      });
      const alone = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: '2026-05-15', shift: '09:30' },
      });
      expect(ranged.ok && alone.ok).toBe(true);
      if (!ranged.ok || !alone.ok) return;
      expect(ranged.value.values).toMatchObject({ shift: '09:30-12:00' });
      expect(ranged.value.slotAt?.toISOString()).toBe('2026-05-15T09:30:00.000Z');
      expect(ranged.value.slotAt).toEqual(alone.value.slotAt);
    });

    it('takes an end before the start, for a shift that runs past midnight', async () => {
      const sigId = await shiftSignup('Night shift');
      const r = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: '2026-05-15', shift: '22:00-02:00' },
      });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.slotAt?.toISOString()).toBe('2026-05-15T22:00:00.000Z');
    });

    it('does not move the slot when only its end changes', async () => {
      const sigId = await shiftSignup('Shift end change');
      const slot = await addSlot(fx.db, fx.actor, sigId, {
        values: { date: '2026-05-15', shift: '09:30-12:00' },
      });
      if (!slot.ok) throw new Error('slot setup failed');
      const r = await updateSlot(fx.db, fx.actor, slot.value.id, {
        values: { date: '2026-05-15', shift: '09:30-13:00' },
      });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.slotAt).toEqual(slot.value.slotAt);
      const moved = await fx.db
        .select()
        .from(activity)
        .where(and(eq(activity.signupId, sigId), eq(activity.eventType, 'slot.rescheduled')));
      expect(moved).toHaveLength(0);
    });

    it('refuses an end that is not a time, and an end with no start', async () => {
      const sigId = await shiftSignup('Shift bad end');
      for (const shift of ['09:30-25:00', '09:30-', '-12:00', '09:30-12:00-13:00']) {
        const r = await addSlot(fx.db, fx.actor, sigId, {
          values: { date: '2026-05-15', shift },
        });
        expect(r.ok, shift).toBe(false);
        if (!r.ok) expect(r.error).toMatchObject({ code: 'invalid_input', field: 'shift' });
      }
    });
  });
});

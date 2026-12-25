import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql, type SQLWrapper } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { getDb, SESSION_SETTINGS, type Db, type Tx } from '@/db/client';
import * as schema from '@/db/schema';
import { getEnv } from '@/lib/env';
import { applyConcurrentIndexes } from '@/db/concurrent-indexes';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { participants } from '@/db/schema/participants';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEmailTransport } from '@/email';
import { log } from '@/lib/log';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot } from '@/services/commitments';
import { confirmHeldCommitment } from '@/services/held-commitments';
import { createSignup, deleteSignup, publishSignup, updateSignup } from '@/services/signups';
import { addField } from '@/services/slot-fields';
import { addSlot, updateSlot, updateSlotsBulk } from '@/services/slots';
import { commitmentFinalAt, joinCommitmentTables, slotMovedSinceToldQuery } from './notify-rules';
import { sendReminderJob } from './reminders';
import { QUEUES } from './queue-names';
import {
  dispatchSlotChanges,
  dueOnSlotsQuery,
  selectDueSlotChanges,
  sendSlotChangeJob,
} from './slot-changes';

// The scan's jobs go to this fake, so a test can read what was queued.
const boss = vi.hoisted(() => ({
  send: vi.fn<(queue: string, data: { commitmentId: string }, options?: object) => Promise<string>>(
    async () => 'job',
  ),
}));
vi.mock('./queue', () => ({ getBoss: async () => boss }));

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
  const slug = `chg-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Change Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Change Workspace',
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

/** A date `days` from today, as a date field stores it. */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 3600_000).toISOString().slice(0, 10);
}

/** The day and time `hours` from now, to the minute, as a date and a time field store them. */
function hoursFromNow(hours: number): { day: string; start: string } {
  const at = new Date(Date.now() + hours * 3600_000).toISOString();
  return { day: at.slice(0, 10), start: at.slice(11, 16) };
}

interface Scenario {
  signupId: string;
  slotId: string;
  commitmentIds: string[];
}

/**
 * An open signup with a date field and a time field, one slot dated 20 days
 * out with no time, and `people` participants holding it, each committed a
 * week ago.
 */
async function makeScenario(
  fx: Fixture,
  title: string,
  opts: { people?: number; settings?: Record<string, unknown> } = {},
): Promise<Scenario> {
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    {
      title,
      description: '',
      tags: [],
      visibility: 'unlisted' as const,
      settings: opts.settings ?? {},
    },
    {
      template: {
        id: 'slot-change-test',
        fields: [
          {
            ref: 'day',
            label: 'Day',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
          {
            ref: 'start',
            label: 'Start',
            fieldType: 'time',
            sortOrder: 1,
            config: { fieldType: 'time' },
          },
        ],
        slots: [],
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  const signupId = created.value.id;

  const slot = await addSlot(fx.db, fx.actor, signupId, {
    values: { day: dayFromNow(20) },
    capacity: 5,
  });
  if (!slot.ok) throw new Error(`addSlot failed: ${slot.error.message}`);
  const pub = await publishSignup(fx.db, fx.actor, signupId);
  if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);

  const commitmentIds: string[] = [];
  for (let i = 0; i < (opts.people ?? 1); i++) {
    const commit = await commitToSlot(fx.db, slot.value.id, {
      name: `Change Tester ${i}`,
      email: `p${i}-${slot.value.id.slice(-10).toLowerCase()}@example.test`,
      quantity: 1,
    });
    if (!commit.ok) throw new Error(`commitToSlot failed: ${commit.error.message}`);
    commitmentIds.push(commit.value.commitment.id);
  }
  await fx.db
    .update(commitments)
    .set({ createdAt: sql`now() - make_interval(days => 7)` })
    .where(eq(commitments.slotId, slot.value.id));

  return { signupId, slotId: slot.value.id, commitmentIds };
}

async function moveSlot(fx: Fixture, slotId: string, to: string | { day: string; start: string }) {
  const values = typeof to === 'string' ? { day: to } : to;
  const moved = await updateSlot(fx.db, fx.actor, slotId, { values });
  if (!moved.ok) throw new Error(`updateSlot failed: ${moved.error.message}`);
  return moved.value;
}

/** Pushes the slot's recorded moves `minutes` into the past, as if time passed. */
async function ageMoves(db: Db, signupId: string, minutes: number) {
  await db
    .update(activity)
    .set({ occurredAt: sql`${activity.occurredAt} - make_interval(mins => ${minutes})` })
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'slot.rescheduled')));
}

async function changeSentRows(db: Db, commitmentId: string) {
  return db
    .select({ payload: activity.payload })
    .from(activity)
    .where(
      and(
        eq(activity.eventType, 'slot.change_sent'),
        sql`(${activity.payload}->>'commitmentId') = ${commitmentId}`,
      ),
    );
}

async function changeRefusedRows(db: Db, commitmentId: string) {
  return db
    .select({ payload: activity.payload })
    .from(activity)
    .where(
      and(
        eq(activity.eventType, 'slot.change_refused'),
        sql`(${activity.payload}->>'commitmentId') = ${commitmentId}`,
      ),
    );
}

describe('slot-change emails (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  async function dueIds(): Promise<string[]> {
    return (await selectDueSlotChanges(fx.db)).map((r) => r.commitmentId);
  }

  /** Runs one job per due commitment of this scenario, as the dispatcher would. */
  async function runDue(scenario: Scenario) {
    const due = (await dueIds()).filter((id) => scenario.commitmentIds.includes(id));
    for (const commitmentId of due) await sendSlotChangeJob({ commitmentId });
    return due;
  }

  it('records where a slot moved from and to, and nothing for other edits', async () => {
    const s = await makeScenario(fx, 'Records moves');
    const before = await fx.db.select().from(slots).where(eq(slots.id, s.slotId));
    const capacityOnly = await updateSlot(fx.db, fx.actor, s.slotId, { capacity: 6 });
    expect(capacityOnly.ok).toBe(true);
    const sameDay = await updateSlot(fx.db, fx.actor, s.slotId, {
      values: { day: dayFromNow(20) },
    });
    expect(sameDay.ok).toBe(true);
    const moved = await moveSlot(fx, s.slotId, dayFromNow(21));

    const rows = await fx.db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, s.signupId), eq(activity.eventType, 'slot.rescheduled')));
    expect(rows.map((r) => r.payload)).toEqual([
      {
        slotId: s.slotId,
        from: before[0]!.slotAt!.toISOString(),
        to: moved.slotAt!.toISOString(),
      },
    ]);
  });

  it('picks the people holding a slot moved by a bulk update, once the move settles', async () => {
    const s = await makeScenario(fx, 'Bulk move');
    const [commitmentId] = s.commitmentIds;
    const moved = await updateSlotsBulk(fx.db, fx.actor, s.signupId, {
      slots: [{ slotId: s.slotId, values: { day: dayFromNow(23) } }],
    });
    if (!moved.ok) throw new Error(`updateSlotsBulk failed: ${moved.error.message}`);

    expect(await dueIds()).not.toContain(commitmentId);
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).toContain(commitmentId);
  });

  it('emails someone who signed up less than a day before the slot, who gets no reminder', async () => {
    // Late sign-ups go without a reminder, since their confirmation is fresh,
    // but a move is news to them all the same.
    const s = await makeScenario(fx, 'Late sign-up, moved');
    const [commitmentId] = s.commitmentIds;
    await fx.db
      .update(slots)
      .set({ slotAt: sql`now() + make_interval(hours => 6)` })
      .where(eq(slots.id, s.slotId));
    await fx.db
      .update(commitments)
      .set({ createdAt: sql`now() - make_interval(mins => 30)` })
      .where(eq(commitments.id, commitmentId!));

    await moveSlot(fx, s.slotId, dayFromNow(3));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).toContain(commitmentId);
  });

  it('emails each participant once, about 10 minutes after the move', async () => {
    const s = await makeScenario(fx, 'One email each', { people: 2 });
    const newDay = dayFromNow(22);
    const moved = await moveSlot(fx, s.slotId, newDay);

    // Still inside the settle time: the organizer may not be done.
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
    await ageMoves(fx.db, s.signupId, 11);
    expect((await dueIds()).filter((id) => s.commitmentIds.includes(id)).sort()).toEqual(
      [...s.commitmentIds].sort(),
    );

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await runDue(s);
      // A second job for the same commitment, as a later scan could queue.
      await sendSlotChangeJob({ commitmentId: s.commitmentIds[0]! });
      expect(send).toHaveBeenCalledTimes(2);
      const mail = send.mock.calls[0]![0];
      expect(mail.subject).toMatch(/^Time changed: One email each · /);
      expect(mail.text).toMatch(/moved your slot to a new\s+date or time/);
      expect(mail.text).toMatch(/Stop reminders\s+and updates for One email each/);
      expect(mail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    } finally {
      send.mockRestore();
    }

    for (const id of s.commitmentIds) {
      const rows = await changeSentRows(fx.db, id);
      expect(rows.map((r) => (r.payload as { slotAt: string }).slotAt)).toEqual([
        moved.slotAt!.toISOString(),
      ]);
    }
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  it('says how many spots each participant took when it is more than one', async () => {
    const s = await makeScenario(fx, 'Spots moved', { people: 2 });
    const [several, one] = s.commitmentIds as [string, string];
    await fx.db.update(commitments).set({ quantity: 3 }).where(eq(commitments.id, several));
    await moveSlot(fx, s.slotId, dayFromNow(22));
    await ageMoves(fx.db, s.signupId, 11);

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendSlotChangeJob({ commitmentId: several });
      await sendSlotChangeJob({ commitmentId: one });
      const [forSeveral, forOne] = send.mock.calls.map(([mail]) => mail);
      expect(forSeveral?.subject).toMatch(/^Time changed: /);
      expect(forSeveral?.text).toContain('Spots: 3');
      expect(forOne?.subject).toMatch(/^Time changed: /);
      expect(forOne?.text).not.toContain('Spots:');
    } finally {
      send.mockRestore();
    }
  });

  it('sends one email for several quick moves, for where the slot ended up', async () => {
    const s = await makeScenario(fx, 'Quick moves');
    await moveSlot(fx, s.slotId, dayFromNow(23));
    await ageMoves(fx.db, s.signupId, 5);
    const final = await moveSlot(fx, s.slotId, dayFromNow(24));
    // The second move restarts the wait.
    await ageMoves(fx.db, s.signupId, 6);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
    await ageMoves(fx.db, s.signupId, 5);

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      expect(await runDue(s)).toEqual(s.commitmentIds);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      send.mockRestore();
    }
    const rows = await changeSentRows(fx.db, s.commitmentIds[0]!);
    expect((rows[0]!.payload as { slotAt: string }).slotAt).toBe(final.slotAt!.toISOString());
  });

  it('sends nothing when the slot is moved back before anyone is told', async () => {
    const s = await makeScenario(fx, 'Moved back');
    await moveSlot(fx, s.slotId, dayFromNow(25));
    await moveSlot(fx, s.slotId, dayFromNow(20));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  it('tells a participant about a second move after the first email', async () => {
    const s = await makeScenario(fx, 'Moved twice');
    await moveSlot(fx, s.slotId, dayFromNow(26));
    await ageMoves(fx.db, s.signupId, 11);
    await runDue(s);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);

    await moveSlot(fx, s.slotId, dayFromNow(27));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).toContain(s.commitmentIds[0]);
  });

  it('sends nothing when a field change re-times a slot that moved lately', async () => {
    const s = await makeScenario(fx, 'Re-timed by a field');
    await moveSlot(fx, s.slotId, dayFromNow(26));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await runDue(s)).toEqual(s.commitmentIds);

    // A second date field, filled in without moving the slot, then made the
    // one reminders count from: the slot's time changes with no move.
    const field = await addField(fx.db, fx.actor, s.signupId, {
      ref: 'other',
      label: 'Other day',
      fieldType: 'date',
      config: { fieldType: 'date' },
    });
    if (!field.ok) throw new Error(`addField failed: ${field.error.message}`);
    await updateSlot(fx.db, fx.actor, s.slotId, {
      values: { day: dayFromNow(26), other: dayFromNow(40) },
    });
    const switched = await updateSignup(fx.db, fx.actor, s.signupId, {
      settings: { reminderFromFieldRef: 'other' },
    });
    if (!switched.ok) throw new Error(`updateSignup failed: ${switched.error.message}`);
    const [slot] = await fx.db.select().from(slots).where(eq(slots.id, s.slotId));
    expect(slot!.slotAt!.toISOString().slice(0, 10)).toBe(dayFromNow(40));

    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  it('does not email someone who signed up after the move', async () => {
    const s = await makeScenario(fx, 'Signed up after', { people: 0 });
    await moveSlot(fx, s.slotId, dayFromNow(28));
    await ageMoves(fx.db, s.signupId, 11);
    const commit = await commitToSlot(fx.db, s.slotId, {
      name: 'Late Tester',
      email: `late-${s.slotId.slice(-10).toLowerCase()}@example.test`,
      quantity: 1,
    });
    if (!commit.ok) throw new Error(commit.error.message);
    expect(await dueIds()).not.toContain(commit.value.commitment.id);
  });

  it('does not email a cancelled commitment', async () => {
    const s = await makeScenario(fx, 'Cancelled');
    await fx.db
      .update(commitments)
      .set({ status: 'cancelled' })
      .where(eq(commitments.id, s.commitmentIds[0]!));
    await moveSlot(fx, s.slotId, dayFromNow(29));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  // A move while it was held is still news once it is final: they signed up
  // for the old time, and nobody has told them the new one.
  it('does not email someone whose sign-up is held, until it is confirmed', async () => {
    const s = await makeScenario(fx, 'Held');
    const [commitmentId] = s.commitmentIds;
    await fx.db
      .update(commitments)
      .set({ status: 'tentative' })
      .where(eq(commitments.id, commitmentId!));
    await moveSlot(fx, s.slotId, dayFromNow(29));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(commitmentId);
    await expectNoSend(commitmentId!, 'commitment not confirmed');

    expect(await confirmHeldCommitment(fx.db, commitmentId!)).toMatchObject({ ok: true });
    expect(await dueIds()).toContain(commitmentId);
  });

  it('does not email anyone about a slot moved into the past', async () => {
    const s = await makeScenario(fx, 'Into the past');
    await moveSlot(fx, s.slotId, dayFromNow(-2));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  it('does not email when the signup has reminders off', async () => {
    const s = await makeScenario(fx, 'Reminders off', { settings: { sendReminders: false } });
    await moveSlot(fx, s.slotId, dayFromNow(30));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  it('does not email a participant who unsubscribed', async () => {
    const s = await makeScenario(fx, 'Unsubscribed');
    await fx.db
      .update(participants)
      .set({ remindersOptedOutAt: new Date() })
      .where(eq(participants.signupId, s.signupId));
    await moveSlot(fx, s.slotId, dayFromNow(31));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).not.toContain(s.commitmentIds[0]);
  });

  // Changed while the job waits in the queue: the job asks the scan's rules
  // again and logs the one that failed.
  async function expectNoSend(commitmentId: string, reason: string) {
    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendSlotChangeJob({ commitmentId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { commitmentId, reasons: [reason] },
        'slot-change email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    expect(await changeSentRows(fx.db, commitmentId)).toEqual([]);
  }

  async function dueScenario(title: string) {
    const s = await makeScenario(fx, title);
    await moveSlot(fx, s.slotId, dayFromNow(32));
    await ageMoves(fx.db, s.signupId, 11);
    expect(await dueIds()).toContain(s.commitmentIds[0]);
    return s;
  }

  it('skips the send when reminders were turned off after being enqueued', async () => {
    const s = await dueScenario('Reminders off mid-flight');
    const off = await updateSignup(fx.db, fx.actor, s.signupId, {
      settings: { sendReminders: false },
    });
    expect(off.ok).toBe(true);
    await expectNoSend(s.commitmentIds[0]!, 'reminders off');
  });

  it('skips the send when the participant unsubscribed after being enqueued', async () => {
    const s = await dueScenario('Unsubscribed mid-flight');
    await fx.db
      .update(participants)
      .set({ remindersOptedOutAt: new Date() })
      .where(eq(participants.signupId, s.signupId));
    await expectNoSend(s.commitmentIds[0]!, 'participant opted out');
  });

  it('skips the send when the signup was deleted after being enqueued', async () => {
    const s = await dueScenario('Deleted mid-flight');
    const deleted = await deleteSignup(fx.db, fx.actor, s.signupId);
    expect(deleted.ok).toBe(true);
    await expectNoSend(s.commitmentIds[0]!, 'signup deleted');
  });

  it('skips the send when the slot moved again after being enqueued', async () => {
    const s = await dueScenario('Moved mid-flight');
    await moveSlot(fx, s.slotId, dayFromNow(33));
    await expectNoSend(s.commitmentIds[0]!, 'slot still moving');
  });

  describe('when the mail server refuses the address', () => {
    /** A nodemailer-style refusal at RCPT TO, with the server's whole reply. */
    const refusal = (response: string) =>
      Object.assign(new Error(`Can't send mail - all recipients were rejected: ${response}`), {
        code: 'EENVELOPE',
        response,
        responseCode: Number(response.slice(0, 3)),
        command: 'RCPT TO',
      });
    const unknownUser = refusal('550 5.1.1 <pat@example.com>: Recipient address rejected');

    it('records a permanent refusal and stops trying for that time', async () => {
      const s = await dueScenario('Change refused for good');
      const commitmentId = s.commitmentIds[0]!;
      const [slot] = await fx.db.select().from(slots).where(eq(slots.id, s.slotId));
      const send = vi.spyOn(getEmailTransport(), 'send').mockRejectedValue(unknownUser);
      try {
        await expect(sendSlotChangeJob({ commitmentId })).resolves.toBeUndefined();
        expect(await dueIds()).not.toContain(commitmentId);
        await sendSlotChangeJob({ commitmentId });
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        send.mockRestore();
      }
      expect(await changeRefusedRows(fx.db, commitmentId)).toEqual([
        {
          payload: expect.objectContaining({
            commitmentId,
            channel: 'email',
            slotAt: slot!.slotAt!.toISOString(),
          }),
        },
      ]);
      expect(await changeSentRows(fx.db, commitmentId)).toEqual([]);

      // Moved again, to a time the refusal wasn't for: worth one more try.
      await moveSlot(fx, s.slotId, dayFromNow(34));
      await ageMoves(fx.db, s.signupId, 11);
      expect(await dueIds()).toContain(commitmentId);
    });

    it('rethrows a temporary refusal, so the job retries and the email stays due', async () => {
      const s = await dueScenario('Change refused for now');
      const commitmentId = s.commitmentIds[0]!;
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('421 4.7.0 Try again later'));
      try {
        await expect(sendSlotChangeJob({ commitmentId })).rejects.toThrow();
      } finally {
        send.mockRestore();
      }
      expect(await changeRefusedRows(fx.db, commitmentId)).toEqual([]);
      expect(await dueIds()).toContain(commitmentId);
    });
  });

  describe('the reminder that follows', () => {
    /** Brings the slot, and the times recorded for it, 20 hours from now. */
    async function bringWithinReminderLead(s: Scenario) {
      const [slot] = await fx.db.select().from(slots).where(eq(slots.id, s.slotId));
      const shift = slot!.slotAt!.getTime() - (Date.now() + 20 * 3600_000);
      await fx.db
        .update(slots)
        .set({ slotAt: new Date(slot!.slotAt!.getTime() - shift) })
        .where(eq(slots.id, s.slotId));
      await fx.db
        .update(activity)
        .set({
          payload: sql`jsonb_set(${activity.payload}, '{slotAt}', to_jsonb(
            ((${activity.payload}->>'slotAt')::timestamptz - make_interval(secs => ${shift / 1000}))
          ))`,
        })
        .where(
          and(
            eq(activity.signupId, s.signupId),
            inArray(activity.eventType, ['slot.change_sent', 'slot.change_refused']),
          ),
        );
      // And the move that put it there, so the slot is still where it was moved to.
      await fx.db
        .update(activity)
        .set({
          payload: sql`jsonb_set(${activity.payload}, '{to}', to_jsonb(
            ((${activity.payload}->>'to')::timestamptz - make_interval(secs => ${shift / 1000}))
          ))`,
        })
        .where(and(eq(activity.signupId, s.signupId), eq(activity.eventType, 'slot.rescheduled')));
    }

    it('reads as a normal reminder once the participant was told the new time', async () => {
      const s = await dueScenario('Told, then reminded');
      await runDue(s);
      await bringWithinReminderLead(s);
      const send = vi.spyOn(getEmailTransport(), 'send');
      try {
        await sendReminderJob({ commitmentId: s.commitmentIds[0]! });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0]![0].subject).toMatch(/^Reminder: /);
      } finally {
        send.mockRestore();
      }
      // And the reminder, being for the time they were told, sends no change email.
      expect(await dueIds()).not.toContain(s.commitmentIds[0]);
    });

    it('says the time changed when the change email was refused', async () => {
      const s = await dueScenario('Change email refused, then reminded');
      const refused = vi.spyOn(getEmailTransport(), 'send').mockRejectedValue(
        Object.assign(new Error('550 5.1.1 unknown user'), {
          response: '550 5.1.1 unknown user',
          responseCode: 550,
          command: 'RCPT TO',
        }),
      );
      try {
        await runDue(s);
      } finally {
        refused.mockRestore();
      }
      await bringWithinReminderLead(s);
      const send = vi.spyOn(getEmailTransport(), 'send');
      try {
        await sendReminderJob({ commitmentId: s.commitmentIds[0]! });
        expect(send).toHaveBeenCalledTimes(1);
        // The participant never got the change email, so the reminder says so.
        expect(send.mock.calls[0]![0].subject).toMatch(/^Time changed: /);
      } finally {
        send.mockRestore();
      }
    });

    it('says the time changed when no change email went out first', async () => {
      const s = await dueScenario('Reminded before the change email');
      await bringWithinReminderLead(s);
      const send = vi.spyOn(getEmailTransport(), 'send');
      try {
        await sendReminderJob({ commitmentId: s.commitmentIds[0]! });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0]![0].subject).toMatch(/^Time changed: /);
        expect(send.mock.calls[0]![0].text).toMatch(/since\s+we\s+last\s+emailed\s+you/);
      } finally {
        send.mockRestore();
      }
      // The reminder told them the new time, so no change email follows.
      expect(await dueIds()).not.toContain(s.commitmentIds[0]);
    });
  });

  // Both emails come due the moment such a move settles, and either would say
  // the time changed. Only the reminder goes out.
  describe('a slot moved into the reminder lead time', () => {
    async function movedIntoLead(title: string, opts: { people?: number } = {}) {
      const s = await makeScenario(fx, title, opts);
      await moveSlot(fx, s.slotId, hoursFromNow(20));
      await ageMoves(fx.db, s.signupId, 11);
      return s;
    }

    /** Someone who signed up too close to the slot's time now to be reminded. */
    async function signedUpAnHourAgo(commitmentId: string) {
      await fx.db
        .update(commitments)
        .set({ createdAt: sql`now() - make_interval(hours => 1)` })
        .where(eq(commitments.id, commitmentId));
    }

    /** The subjects `run` sends, by a mail server that takes a moment over each. */
    async function subjectsSentBy(run: () => Promise<unknown>): Promise<string[]> {
      const send = vi.spyOn(getEmailTransport(), 'send').mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { id: 'test', transport: 'console' };
      });
      try {
        await run();
        return send.mock.calls.map(([mail]) => mail.subject);
      } finally {
        send.mockRestore();
      }
    }

    const change = (commitmentId: string) => sendSlotChangeJob({ commitmentId });
    const remind = (commitmentId: string) => sendReminderJob({ commitmentId });

    it.each<[string, (id: string) => Promise<unknown>]>([
      ['run together', (id) => Promise.all([change(id), remind(id)])],
      ['run change job first', (id) => change(id).then(() => remind(id))],
      ['run reminder job first', (id) => remind(id).then(() => change(id))],
    ])('sends one email, saying the time changed, with both jobs %s', async (order, run) => {
      const s = await movedIntoLead(`Both due, ${order}`);
      const [commitmentId] = s.commitmentIds as [string];
      expect(await subjectsSentBy(() => run(commitmentId))).toEqual([
        expect.stringMatching(/^Time changed: /),
      ]);
      expect(await dueIds()).not.toContain(commitmentId);
      expect(await changeSentRows(fx.db, commitmentId)).toEqual([]);
    });

    it('sends one email for a second move inside the day, after the reminder went out', async () => {
      const s = await movedIntoLead('Reminded, then moved again');
      const [commitmentId] = s.commitmentIds as [string];
      await remind(commitmentId);
      // The reminder went out a while ago, and the slot moved since.
      await fx.db
        .update(activity)
        .set({ occurredAt: sql`${activity.occurredAt} - make_interval(hours => 1)` })
        .where(and(eq(activity.signupId, s.signupId), eq(activity.eventType, 'reminder.sent')));
      await moveSlot(fx, s.slotId, hoursFromNow(10));
      await ageMoves(fx.db, s.signupId, 11);

      expect(
        await subjectsSentBy(() => Promise.all([change(commitmentId), remind(commitmentId)])),
      ).toEqual([expect.stringMatching(/^Time changed: /)]);
    });

    it('sends the change email, and no reminder, to someone who signed up too late for one', async () => {
      const s = await movedIntoLead('Late sign-up, moved into the day');
      const [commitmentId] = s.commitmentIds as [string];
      await signedUpAnHourAgo(commitmentId);

      expect(
        await subjectsSentBy(() => Promise.all([change(commitmentId), remind(commitmentId)])),
      ).toEqual([expect.stringMatching(/^Time changed: /)]);
      expect(await changeSentRows(fx.db, commitmentId)).toHaveLength(1);
    });

    it('queues whichever email each person is due, without waiting for the reminder scan', async () => {
      const soon = await movedIntoLead('Queued by the change scan', { people: 2 });
      const [reminded, late] = soon.commitmentIds as [string, string];
      await signedUpAnHourAgo(late);
      const later = await dueScenario('Moved to more than a day ahead');

      boss.send.mockClear();
      await dispatchSlotChanges();
      const queued = boss.send.mock.calls
        .filter(([, { commitmentId }]) =>
          [...soon.commitmentIds, ...later.commitmentIds].includes(commitmentId),
        )
        .map(([queue, { commitmentId }]) => [commitmentId, queue]);
      expect(Object.fromEntries(queued)).toEqual({
        [reminded]: QUEUES.reminderSend,
        [late]: QUEUES.slotChangeSend,
        [later.commitmentIds[0]!]: QUEUES.slotChangeSend,
      });
      expect(queued).toHaveLength(3);
      // The queue is shared: this goes ahead of the ordinary reminders in it, and
      // though the scan runs every 2 minutes until it is sent, one job in 10.
      expect(boss.send).toHaveBeenCalledWith(
        QUEUES.reminderSend,
        { commitmentId: reminded },
        { priority: 1, singletonKey: reminded, singletonSeconds: 600 },
      );
    });
  });
});

/** Thrown to roll a test's transaction back once it has what it needs. */
class Rollback extends Error {}

async function inRolledBackTx<T>(db: Db, run: (tx: Tx) => Promise<T>) {
  let result: T | undefined;
  await db
    .transaction(async (tx) => {
      result = await run(tx);
      throw new Rollback();
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rollback)) throw e;
    });
  return result as T;
}

describe('slot-change scan, query shape (db)', () => {
  it('sends one statement and returns nothing when no slot moved lately', async () => {
    // Counts every statement through a client with a debug hook, the way
    // src/app/query-budget.db.test.ts does. BEGIN, the DELETE and ROLLBACK are
    // outside the count.
    let statements = 0;
    let counting = false;
    const client = postgres(getEnv().DATABASE_URL, {
      max: 1,
      prepare: false,
      connection: SESSION_SETTINGS,
      debug: (_connection, query) => {
        if (counting && !query.includes('pg_catalog.pg_type')) statements += 1;
      },
    });
    try {
      const db = drizzle(client, { schema, casing: 'snake_case' });
      const rows = await inRolledBackTx(db, async (tx) => {
        // Other tests leave recent moves behind; clear them for this
        // transaction only.
        await tx.delete(activity).where(eq(activity.eventType, 'slot.rescheduled'));
        counting = true;
        const due = await selectDueSlotChanges(tx);
        counting = false;
        return due;
      });
      expect(rows).toEqual([]);
      expect(statements).toBe(1);
    } finally {
      await client.end();
    }
  });

  it('looks up what a participant was last told through activity_told_lookup', async () => {
    const client = postgres(getEnv().DATABASE_URL, { max: 1, connection: SESSION_SETTINGS });
    try {
      await applyConcurrentIndexes(client);
    } finally {
      await client.end();
    }
    const db = getDb();
    const plan = await inRolledBackTx(db, async (tx) => {
      // A test database is small enough that a sequential scan always looks
      // cheapest; turned off, the planner shows which index it can use.
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const rows = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`EXPLAIN ${slotMovedSinceToldQuery(tx, 'com_explain')}`,
      );
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(plan).toContain('activity_told_lookup');
  });

  it('finds when a held sign-up was confirmed through activity_confirmed_lookup', async () => {
    const client = postgres(getEnv().DATABASE_URL, { max: 1, connection: SESSION_SETTINGS });
    try {
      await applyConcurrentIndexes(client);
    } finally {
      await client.end();
    }
    const plan = await inRolledBackTx(getDb(), async (tx) => {
      // A site that has confirmed many: with a handful, activity_by_event
      // looks as cheap.
      await tx.execute(sql`
        INSERT INTO activity (id, actor_type, event_type, payload)
        SELECT 'act_confirmed_' || n, 'system', 'commitment.confirmed',
          jsonb_build_object('commitmentId', 'com_explain_' || n)
        FROM generate_series(1, 5000) AS n`);
      await tx.execute(sql`ANALYZE activity`);
      // As above.
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const rows = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`EXPLAIN ${joinCommitmentTables(
          tx.select({ finalAt: commitmentFinalAt }).from(commitments).$dynamic(),
        )}`,
      );
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    });
    expect(plan).toContain('activity_confirmed_lookup');
  });

  it("keeps a slot's lookups off the signup's page views", async () => {
    // Each lookup of a commitment's or slot's history once also filtered on
    // the signup, and on a large site Postgres answered that through
    // activity_by_signup_occurred, walking every page view the signup ever
    // had, for every commitment it checked.
    const client = postgres(getEnv().DATABASE_URL, { max: 1, connection: SESSION_SETTINGS });
    try {
      await applyConcurrentIndexes(client);
    } finally {
      await client.end();
    }
    const fx = await setupWorkspace();
    try {
      const s = await makeScenario(fx, 'Busy page', { people: 3 });
      await moveSlot(fx, s.slotId, dayFromNow(21));
      const plans = await inRolledBackTx(fx.db, async (tx) => {
        await tx.execute(sql`
          INSERT INTO activity (id, signup_id, workspace_id, actor_type, event_type, payload, occurred_at)
          SELECT 'act_view_' || n, ${s.signupId}, ${fx.workspaceId}, 'participant', 'signup.viewed',
            '{}'::jsonb, now() - make_interval(secs => n)
          FROM generate_series(1, 5000) AS n`);
        await tx.execute(sql`ANALYZE activity`);
        // As above: with a sequential scan allowed, a small test database
        // never shows which index the planner would reach for.
        await tx.execute(sql`SET LOCAL enable_seqscan = off`);
        const explain = async (query: SQLWrapper) => {
          const rows = await tx.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN ${query}`);
          return rows.map((r) => r['QUERY PLAN']).join('\n');
        };
        return [
          await explain(slotMovedSinceToldQuery(tx, s.commitmentIds[0]!)),
          await explain(dueOnSlotsQuery(tx, [s.slotId])),
        ];
      });
      for (const plan of plans) {
        expect(plan).toContain('activity_move_lookup');
        expect(plan).not.toContain('activity_by_signup_occurred');
        // A test database is too small for the planner to pick the signup's
        // index over the lookups' own, so check the condition that invites it
        // is gone from every lookup too.
        expect(plan).not.toMatch(
          /signup_id = commitments\.signup_id|commitments\.signup_id = \w+\.signup_id/,
        );
      }
    } finally {
      await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
      await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
    }
  });
});

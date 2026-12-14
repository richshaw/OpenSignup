import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { participants } from '@/db/schema/participants';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { editTokenFor } from '@/lib/token';
import { selectDueReminders } from '@/jobs/reminders';
import { commitToSlot } from '@/services/commitments';
import { createSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';
import {
  previewReminderOptOut,
  reminderOptOutTokenFor,
  setReminderOptOut,
} from './reminder-optout';
import { OTHER_LOCALE } from '@/i18n/testing/locales';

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
  const slug = `opt-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Optout Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Optout Workspace',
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

/** An open signup with one participant committed to a slot 20h out. */
async function makeDueCommitment(fx: Fixture, title: string, email?: string) {
  const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
    title,
    description: '',
    tags: [],
    visibility: 'unlisted' as const,
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  const slot = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 4 });
  if (!slot.ok) throw new Error(slot.error.message);
  const pub = await publishSignup(fx.db, fx.actor, created.value.id);
  if (!pub.ok) throw new Error(pub.error.message);
  const commit = await commitToSlot(fx.db, slot.value.id, {
    name: 'Dana Participant',
    email: email ?? `${slot.value.id.slice(-10).toLowerCase()}@example.test`,
    quantity: 1,
  });
  if (!commit.ok) throw new Error(commit.error.message);

  await fx.db
    .update(slots)
    .set({ slotAt: sql`now() + interval '20 hours'` })
    .where(eq(slots.id, slot.value.id));
  await fx.db
    .update(commitments)
    .set({ createdAt: sql`now() - interval '7 days'` })
    .where(eq(commitments.id, commit.value.commitment.id));

  const [row] = await fx.db
    .select({ participantId: commitments.participantId })
    .from(commitments)
    .where(eq(commitments.id, commit.value.commitment.id))
    .limit(1);
  if (!row) throw new Error('commitment not found');

  return { commitmentId: commit.value.commitment.id, participantId: row.participantId };
}

/** How many activity rows of one type name this participant. */
async function optOutActivityRows(
  db: Db,
  participantId: string,
  eventType: 'reminder.opted_out' | 'reminder.opted_in',
): Promise<number> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.eventType, eventType),
        sql`(${activity.payload}->>'participantId') = ${participantId}`,
      ),
    );
  return rows.length;
}

async function signupIdFor(fx: Fixture, participantId: string): Promise<string | undefined> {
  const [row] = await fx.db
    .select({ signupId: participants.signupId })
    .from(participants)
    .where(eq(participants.id, participantId))
    .limit(1);
  return row?.signupId;
}

describe('reminder opt-out (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  it('opting out stops the participant being selected for reminders', async () => {
    const { commitmentId, participantId } = await makeDueCommitment(fx, 'Opt out me');
    const before = await selectDueReminders(fx.db);
    expect(before.map((r) => r.commitmentId)).toContain(commitmentId);

    const result = await setReminderOptOut(
      fx.db,
      participantId,
      reminderOptOutTokenFor(participantId),
      true,
    );
    expect(result.ok).toBe(true);

    const after = await selectDueReminders(fx.db);
    expect(after.map((r) => r.commitmentId)).not.toContain(commitmentId);
  });

  it('rejects a wrong token without changing anything', async () => {
    const { commitmentId, participantId } = await makeDueCommitment(fx, 'Bad token');
    const result = await setReminderOptOut(fx.db, participantId, 'not-the-token', true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');

    const due = await selectDueReminders(fx.db);
    expect(due.map((r) => r.commitmentId)).toContain(commitmentId);
  });

  it('rejects an edit token replayed as an unsubscribe token', async () => {
    // Both are HMACs over an id; the scope string is what keeps them distinct.
    const { participantId } = await makeDueCommitment(fx, 'Scope confusion');
    const result = await setReminderOptOut(fx.db, participantId, editTokenFor(participantId), true);
    expect(result.ok).toBe(false);
  });

  it('is idempotent', async () => {
    const { participantId } = await makeDueCommitment(fx, 'Twice');
    const token = reminderOptOutTokenFor(participantId);
    const first = await setReminderOptOut(fx.db, participantId, token, true);
    const second = await setReminderOptOut(fx.db, participantId, token, true);
    expect(first.ok && second.ok).toBe(true);
    if (second.ok) expect(second.value.optedOut).toBe(true);
  });

  it('only silences the signup that was unsubscribed from', async () => {
    // The same *address* on both signups, which is the whole point: participants
    // rows are per-signup, so unsubscribing from one must leave the other alone.
    // With two different emails this passed even if opt-out were global.
    const shared = `shared-${makeId('par').slice(-8).toLowerCase()}@example.test`;
    const a = await makeDueCommitment(fx, 'Signup A', shared);
    const b = await makeDueCommitment(fx, 'Signup B', shared);
    expect(a.participantId).not.toBe(b.participantId);
    await setReminderOptOut(fx.db, a.participantId, reminderOptOutTokenFor(a.participantId), true);

    const due = (await selectDueReminders(fx.db)).map((r) => r.commitmentId);
    expect(due).not.toContain(a.commitmentId);
    expect(due).toContain(b.commitmentId);
  });

  it('writes one activity row per actual change, not per request', async () => {
    // The state check is in the UPDATE predicate, not a prior read, so a double
    // submit or a provider retry racing the human click cannot put two
    // reminder.opted_out rows in an append-only log for one opt-out.
    const { participantId } = await makeDueCommitment(fx, 'Double submit');
    const token = reminderOptOutTokenFor(participantId);
    await Promise.all([
      setReminderOptOut(fx.db, participantId, token, true),
      setReminderOptOut(fx.db, participantId, token, true),
    ]);
    await setReminderOptOut(fx.db, participantId, token, true);
    expect(await optOutActivityRows(fx.db, participantId, 'reminder.opted_out')).toBe(1);
  });

  it('turns reminders back on, and the dispatcher sees it', async () => {
    // Without a way back the opt-out is permanent and invisible: the
    // participants row is reused, so signing up again months later would
    // silently get nothing.
    const { participantId, commitmentId } = await makeDueCommitment(fx, 'Back on');
    const token = reminderOptOutTokenFor(participantId);
    await setReminderOptOut(fx.db, participantId, token, true);
    expect((await selectDueReminders(fx.db)).map((r) => r.commitmentId)).not.toContain(
      commitmentId,
    );

    const back = await setReminderOptOut(fx.db, participantId, token, false);
    expect(back.ok && back.value.optedOut).toBe(false);
    expect((await selectDueReminders(fx.db)).map((r) => r.commitmentId)).toContain(commitmentId);
    expect(await optOutActivityRows(fx.db, participantId, 'reminder.opted_in')).toBe(1);
  });

  it('refuses to turn reminders back on with a bad token', async () => {
    const { participantId } = await makeDueCommitment(fx, 'Bad token opt-in');
    const result = await setReminderOptOut(fx.db, participantId, 'not-the-token', false);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('forbidden');
  });

  it('preview reports the target without changing it', async () => {
    const { participantId } = await makeDueCommitment(fx, 'Preview only');
    const result = await previewReminderOptOut(
      fx.db,
      participantId,
      reminderOptOutTokenFor(participantId),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.optedOut).toBe(false);
      expect(result.value.signupTitle).toBe('Preview only');
    }
    const [row] = await fx.db
      .select({ optedOut: participants.remindersOptedOutAt })
      .from(participants)
      .where(eq(participants.id, participantId))
      .limit(1);
    expect(row?.optedOut).toBeNull();
  });

  // The page is in the signup's language, read from the same row as the rest
  // of the preview. Of the signup's settings, which are the organizer's, only
  // the language comes back.
  it("preview gives the signup's language as stored, and none of its other settings", async () => {
    const { participantId } = await makeDueCommitment(fx, 'Preview language');
    const signupId = (await signupIdFor(fx, participantId)) ?? '';
    const preview = () =>
      previewReminderOptOut(fx.db, participantId, reminderOptOutTokenFor(participantId));

    const none = await preview();
    expect(none.ok && none.value.signupLocale).toBeNull();

    // Written to the row: `updateSignup` refuses a language that hasn't shipped.
    await fx.db
      .update(signups)
      .set({
        settings: {
          locale: OTHER_LOCALE,
          sendReminders: true,
          lockoutHoursBeforeSlot: 6,
          confirmationMessage: 'Organizers only: the gate code is 4321',
        },
      })
      .where(eq(signups.id, signupId));
    const stored = await preview();
    if (!stored.ok) throw new Error(stored.error.message);
    expect(stored.value.signupLocale).toBe(OTHER_LOCALE);
    expect(JSON.stringify(stored.value)).not.toMatch(
      /"(settings|locale|sendReminders|lockoutHoursBeforeSlot|confirmationMessage)"|gate code/,
    );
  });

  it('does not resolve a soft-deleted signup', async () => {
    const { participantId } = await makeDueCommitment(fx, 'Deleted signup');
    await fx.db
      .update(signups)
      .set({ deletedAt: new Date() })
      .where(eq(signups.id, (await signupIdFor(fx, participantId)) ?? ''));
    const result = await previewReminderOptOut(
      fx.db,
      participantId,
      reminderOptOutTokenFor(participantId),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('reports not_found for an unknown participant with a valid-shaped token', async () => {
    const ghost = makeId('par');
    const result = await setReminderOptOut(fx.db, ghost, reminderOptOutTokenFor(ghost), true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });
});

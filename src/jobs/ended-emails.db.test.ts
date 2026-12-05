import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEmailTransport } from '@/email';
import { resetEnvCache } from '@/lib/env';
import { makeId } from '@/lib/ids';
import { log } from '@/lib/log';
import type { Actor } from '@/lib/policy';
import { spotCounts } from '@/lib/spot-counts';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { getTranslator } from '@/i18n/translator';
import { commitToSlot, committedBySlot } from '@/services/commitments';
import { copySignup } from '@/services/copy-signup';
import { archiveSignup, createSignup, deleteSignup, publishSignup } from '@/services/signups';
import { listSlotsForSignup } from '@/services/slots';
import { dispatchEndedEmails, selectDueEndedEmails, sendEndedEmailJob } from './ended-emails';
import { QUEUES } from './queue-names';

// pg-boss, as the dispatch scan sees it: a stand-in that records each job it
// is sent, so a test can see what a scan queues with no worker running.
const queue = vi.hoisted(() => ({ send: vi.fn(async (..._job: unknown[]) => 'job-id') }));
vi.mock('./queue', () => ({ getBoss: async () => ({ send: queue.send }) }));

// Every test here but the switch's own expects the ended email on, as it is
// with ORGANIZER_EMAILS unset, whatever a developer's .env.local says.
const developerOrganizerEmails = process.env.ORGANIZER_EMAILS;
beforeAll(() => {
  delete process.env.ORGANIZER_EMAILS;
  resetEnvCache();
});
afterAll(() => {
  if (developerOrganizerEmails === undefined) delete process.env.ORGANIZER_EMAILS;
  else process.env.ORGANIZER_EMAILS = developerOrganizerEmails;
  resetEnvCache();
});

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  email: string;
  actor: Extract<Actor, { kind: 'organizer' }>;
}

async function setupWorkspace(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `ended-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Ended Email Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Ended Email Workspace',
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
    email,
    actor: {
      kind: 'organizer',
      id: organizerId,
      email,
      workspaceIds: [workspaceId],
      workspaceRoles: { [workspaceId]: 'owner' },
    },
  };
}

async function teardown(fx: Fixture) {
  // Workspace first: it cascades the signups, their slots and their activity,
  // which is what still references the organizer.
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  await fx.db.delete(activity).where(eq(activity.actorId, fx.organizerId));
  await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
}

interface SignupOptions {
  /** Hours ago each slot was, in order. Defaults to one slot 25 hours ago: due. */
  slotsHoursAgo?: (number | null)[];
  /** Places taken on each slot, in order, one sign-up each. Defaults to 2 on the first. */
  taken?: number[];
  /** Leave it a draft. */
  draft?: boolean;
}

/** The manual form's Date field: what dates a slot (`slot_at`). */
const DATE_FIELD = {
  ref: 'date',
  label: 'Date',
  fieldType: 'date' as const,
  sortOrder: 0,
  config: { fieldType: 'date' as const },
};

/**
 * A published signup with dated slots and sign-ups on them, then moved back
 * in time by rewriting each slot's `slot_at`, so each test places itself
 * relative to the day after its last slot and the 72-hour bound.
 */
async function makeSignup(fx: Fixture, title: string, opts: SignupOptions = {}): Promise<string> {
  const hoursAgo = opts.slotsHoursAgo ?? [25];
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    { title, description: '', tags: [], visibility: 'unlisted', settings: {} },
    {
      template: {
        id: 'default',
        fields: [DATE_FIELD],
        slots: hoursAgo.map(() => ({ capacity: 5, values: { date: '2030-04-06' } })),
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  const signupId = created.value.id;
  const pub = await publishSignup(fx.db, fx.actor, signupId);
  if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);

  const made = await listSlotsForSignup(fx.db, signupId);
  const taken = opts.taken ?? [2];
  for (const [i, slot] of made.entries()) {
    const quantity = taken[i] ?? 0;
    if (quantity > 0) {
      const commit = await commitToSlot(fx.db, slot.id, {
        name: 'Pat Example',
        email: `pat+${slot.id.slice(-8).toLowerCase()}@example.com`,
        notes: 'Bringing the orange slices',
        quantity,
      });
      if (!commit.ok) throw new Error(`commitToSlot failed: ${commit.error.message}`);
    }
    const ago = hoursAgo[i];
    await fx.db
      .update(slots)
      .set({
        slotAt:
          ago === null || ago === undefined
            ? null
            : sql`now() - make_interval(mins => ${Math.round(ago * 60)})`,
      })
      .where(eq(slots.id, slot.id));
  }
  // Signed up for while open, then back to a draft: nothing else gets a
  // draft sign-ups, and the rule must hold whatever the history.
  if (opts.draft) {
    await fx.db.update(signups).set({ status: 'draft' }).where(eq(signups.id, signupId));
  }
  return signupId;
}

async function sentRows(db: Db, signupId: string) {
  return db
    .select({ actorType: activity.actorType, actorId: activity.actorId, payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.ended_email_sent')));
}

async function refusedRows(db: Db, signupId: string): Promise<number> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.ended_email_refused')),
    );
  return rows.length;
}

async function dueIds(db: Db): Promise<string[]> {
  return (await selectDueEndedEmails(db)).map((r) => r.signupId);
}

/** Spots taken as the signup's header counts them. */
async function headerTaken(db: Db, signupId: string): Promise<number> {
  const [signupSlots, filled] = await Promise.all([
    listSlotsForSignup(db, signupId),
    committedBySlot(db, signupId),
  ]);
  return spotCounts(signupSlots, filled).taken;
}

describe('email after a signup is over (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  /**
   * The send job, run now, sends nothing, records nothing and logs the rule
   * the signup failed.
   */
  async function expectNoSend(signupId: string, reasons: string[]) {
    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendEndedEmailJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons },
        'ended email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    expect(await sentRows(fx.db, signupId)).toHaveLength(0);
  }

  it('emails the owner of a signup that is over exactly once', async () => {
    const signupId = await makeSignup(fx, 'Snack duty — Spring season', {
      slotsHoursAgo: [50, 25.5],
      taken: [2, 1],
    });
    expect(await dueIds(fx.db)).toContain(signupId);

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      // A scan, its job, then the next scan's job for the same signup: the
      // queue does not dedupe, the signup.ended_email_sent row does.
      await sendEndedEmailJob({ signupId });
      await sendEndedEmailJob({ signupId });
      expect(send).toHaveBeenCalledTimes(1);
      const message = send.mock.calls[0]?.[0];
      expect(message?.to).toBe(fx.email);
      expect(message?.subject).toBe('Snack duty — Spring season is over: 3 spots taken');
      expect(message?.text).toContain('Run it again');
      expect(message?.text).toContain(`/app/signups/${signupId}/settings?via=email#use-again`);
      expect(message?.html).toContain(`/app/signups/${signupId}/settings?via=email#use-again`);
      expect(message?.html).toMatch(/<html[^>]* lang="en"/);
      expect(message?.text).toContain('Stop emails about your signups');
      expect(message?.text).toContain(`/login/organizer-emails?o=${fx.organizerId}&token=`);
      expect(message?.headers?.['List-Unsubscribe']).toContain(
        `/api/public/organizer-email-optout?o=${fx.organizerId}&token=`,
      );
      expect(message?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      // Nobody's name, address or note: the organizer has them on Responses.
      for (const part of [message?.subject, message?.text, message?.html]) {
        expect(part).not.toContain('Pat Example');
        expect(part).not.toContain('@example.com');
        expect(part).not.toContain('orange slices');
      }
    } finally {
      send.mockRestore();
    }

    const [lastSlot] = await fx.db
      .select({ at: sql<string>`max(${slots.slotAt})::text` })
      .from(slots)
      .where(eq(slots.signupId, signupId));
    const rows = await sentRows(fx.db, signupId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorType: 'system',
      actorId: null,
      payload: { organizerId: fx.organizerId, taken: 3 },
    });
    expect(Date.parse((rows[0]!.payload as { lastSlotAt: string }).lastSlotAt)).toBe(
      Date.parse(lastSlot!.at),
    );
    expect(await dueIds(fx.db)).not.toContain(signupId);
  });

  it('counts spots as the header does: cancelled and waitlisted sign-ups take none', async () => {
    const signupId = await makeSignup(fx, 'Counted', { slotsHoursAgo: [26, 30], taken: [3, 2] });
    const [first] = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(and(eq(commitments.signupId, signupId), eq(commitments.quantity, 3)));
    await fx.db
      .update(commitments)
      .set({ status: 'cancelled' })
      .where(eq(commitments.id, first!.id));
    const [onSecond] = await listSlotsForSignup(fx.db, signupId).then((s) => s.slice(1));
    const waitlisted = await commitToSlot(fx.db, onSecond!.id, {
      name: 'Sam Example',
      email: 'sam@example.com',
      quantity: 1,
    });
    if (!waitlisted.ok) throw new Error(waitlisted.error.message);
    await fx.db
      .update(commitments)
      .set({ status: 'waitlist' })
      .where(eq(commitments.id, waitlisted.value.commitment.id));

    expect(await headerTaken(fx.db, signupId)).toBe(2);
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendEndedEmailJob({ signupId });
      expect(send.mock.calls[0]?.[0]?.subject).toBe('Counted is over: 2 spots taken');
    } finally {
      send.mockRestore();
    }
  });

  it('emails about a closed signup', async () => {
    const signupId = await makeSignup(fx, 'Closed early');
    await fx.db.update(signups).set({ status: 'closed' }).where(eq(signups.id, signupId));
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('sends nothing for a draft', async () => {
    const signupId = await makeSignup(fx, 'Still a draft', { draft: true });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup not open or closed']);
  });

  it('sends nothing for an archived signup', async () => {
    const signupId = await makeSignup(fx, 'Archived');
    const archived = await archiveSignup(fx.db, fx.actor, signupId);
    if (!archived.ok) throw new Error(archived.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup not open or closed']);
  });

  it('sends nothing for a deleted signup', async () => {
    const signupId = await makeSignup(fx, 'Deleted');
    const del = await deleteSignup(fx.db, fx.actor, signupId);
    if (!del.ok) throw new Error(del.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup deleted']);
  });

  it('sends nothing while a slot has no date', async () => {
    const signupId = await makeSignup(fx, 'Undated slot', {
      slotsHoursAgo: [26, null],
      taken: [1],
    });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['a slot has no date', 'not over yet', 'over too long ago']);
  });

  it('sends nothing when nobody signed up', async () => {
    const signupId = await makeSignup(fx, 'Nobody came', { taken: [] });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['no spots taken']);
  });

  it('sends nothing when every sign-up was cancelled', async () => {
    const signupId = await makeSignup(fx, 'All cancelled', { taken: [2] });
    await fx.db
      .update(commitments)
      .set({ status: 'cancelled' })
      .where(eq(commitments.signupId, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['no spots taken']);
  });

  it('waits until a day has gone by since the last slot', async () => {
    const signupId = await makeSignup(fx, 'Too recent', { slotsHoursAgo: [40, 23] });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['not over yet']);
  });

  it('sends nothing once the last slot was more than three days ago', async () => {
    const signupId = await makeSignup(fx, 'Too old', { slotsHoursAgo: [73] });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['over too long ago']);
  });

  it('sends nothing for a signup already copied', async () => {
    const signupId = await makeSignup(fx, 'Run again already');
    expect(await dueIds(fx.db)).toContain(signupId);
    const copy = await copySignup(fx.db, fx.actor, signupId, { title: 'Run again — next time' });
    if (!copy.ok) throw new Error(copy.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['copied already']);
  });

  it('sends nothing once its owner is a viewer of its workspace', async () => {
    const signupId = await makeSignup(fx, 'Made a viewer');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(workspaceMembers)
      .set({ role: 'viewer' })
      .where(eq(workspaceMembers.organizerId, fx.organizerId));
    try {
      expect(await dueIds(fx.db)).not.toContain(signupId);
      await expectNoSend(signupId, ['organizer can no longer edit it']);
    } finally {
      await fx.db
        .update(workspaceMembers)
        .set({ role: 'owner' })
        .where(eq(workspaceMembers.organizerId, fx.organizerId));
    }
  });

  it("writes the email in the language stored on the owner's account", async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    await fx.db
      .update(organizers)
      .set({ locale: OTHER_LOCALE })
      .where(eq(organizers.id, fx.organizerId));
    const signupId = await makeSignup(fx, 'In their language', { taken: [4] });
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendEndedEmailJob({ signupId });
      const message = send.mock.calls[0]?.[0];
      expect(message?.html).toMatch(new RegExp(`<html[^>]* lang="${OTHER_LOCALE}"`));
      // The signup itself is still in English, so its title is marked so.
      expect(message?.html).toContain('<strong lang="en">In their language</strong>');
      expect(message?.subject).toBe(
        getTranslator(OTHER_LOCALE, 'organizer.endedEmail', {
          onError: (error) => {
            throw error;
          },
        })('subject', { title: 'In their language', taken: 4 }),
      );
    } finally {
      send.mockRestore();
      await fx.db.update(organizers).set({ locale: null }).where(eq(organizers.id, fx.organizerId));
    }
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

    it('records a permanent refusal and stops trying', async () => {
      const signupId = await makeSignup(fx, 'Refused for good');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('550 5.1.1 <pat@example.com>: Recipient address rejected'));
      try {
        await expect(sendEndedEmailJob({ signupId })).resolves.toBeUndefined();
        expect(await dueIds(fx.db)).not.toContain(signupId);
        await sendEndedEmailJob({ signupId });
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        send.mockRestore();
      }
      expect(await sentRows(fx.db, signupId)).toEqual([]);
      expect(await refusedRows(fx.db, signupId)).toBe(1);
    });

    it('rethrows a temporary refusal, so the job retries and the signup stays due', async () => {
      const signupId = await makeSignup(fx, 'Refused for now');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('421 4.7.0 Try again later'));
      try {
        await expect(sendEndedEmailJob({ signupId })).rejects.toThrow();
      } finally {
        send.mockRestore();
      }
      expect(await refusedRows(fx.db, signupId)).toBe(0);
      expect(await dueIds(fx.db)).toContain(signupId);
    });
  });

  it('warns when the signup does not exist', async () => {
    const warn = vi.spyOn(log, 'warn');
    try {
      await sendEndedEmailJob({ signupId: makeId('sig') });
      expect(warn).toHaveBeenCalledWith(
        { signupId: expect.any(String) },
        'signup not found for ended email',
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('email after a signup is over, for an organizer who turned these emails off (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  it('sends nothing once the organizer turned organizer emails off', async () => {
    const signupId = await makeSignup(fx, 'Opted out');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(organizers)
      .set({ organizerEmailsOptedOutAt: new Date() })
      .where(eq(organizers.id, fx.organizerId));
    expect(await dueIds(fx.db)).not.toContain(signupId);

    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendEndedEmailJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons: ['organizer opted out'] },
        'ended email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    const rows = await fx.db
      .select({ id: activity.id })
      .from(activity)
      .where(
        and(
          eq(activity.signupId, signupId),
          inArray(activity.eventType, ['signup.ended_email_sent', 'signup.ended_email_refused']),
        ),
      );
    expect(rows).toEqual([]);
  });
});

describe('ended email while the instance turns it off (db)', () => {
  let fx: Fixture;

  /** ORGANIZER_EMAILS as the worker would read it at its next start. */
  function organizerEmails(value: string | undefined): void {
    if (value === undefined) delete process.env.ORGANIZER_EMAILS;
    else process.env.ORGANIZER_EMAILS = value;
    resetEnvCache();
  }

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterEach(() => {
    organizerEmails(undefined);
    queue.send.mockClear();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  it.each([
    ['unset', undefined],
    ['ended', 'ended'],
    ['draft,ended', 'draft,ended'],
  ])('queues a due signup while ORGANIZER_EMAILS is %s', async (_, value) => {
    organizerEmails(value);
    const signupId = await makeSignup(fx, 'Turned on');
    const { enqueued } = await dispatchEndedEmails();
    expect(queue.send).toHaveBeenCalledWith(
      QUEUES.endedEmailSend,
      { signupId },
      { singletonKey: signupId },
    );
    expect(enqueued).toBe(queue.send.mock.calls.length);
  });

  it.each(['draft', 'unseen', 'draft,unseen', 'none'])(
    'scans and queues nothing while ORGANIZER_EMAILS is %s',
    async (value) => {
      organizerEmails(value);
      const signupId = await makeSignup(fx, 'Turned off');
      // Due by its own rules: only the setting holds it back.
      expect(await dueIds(fx.db)).toContain(signupId);
      await expect(dispatchEndedEmails()).resolves.toEqual({ enqueued: 0 });
      expect(queue.send).not.toHaveBeenCalled();
    },
  );

  it.each(['draft', 'unseen', 'draft,unseen', 'none'])(
    'sends nothing for a job queued before the worker restarted with ORGANIZER_EMAILS %s',
    async (value) => {
      const signupId = await makeSignup(fx, 'Queued before the restart');
      organizerEmails(value);
      const send = vi.spyOn(getEmailTransport(), 'send');
      const info = vi.spyOn(log, 'info');
      try {
        await sendEndedEmailJob({ signupId });
        expect(send).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledWith(
          { signupId },
          'ended emails are off (ORGANIZER_EMAILS); skipping',
        );
      } finally {
        send.mockRestore();
        info.mockRestore();
      }
      expect(await sentRows(fx.db, signupId)).toEqual([]);
      expect(await refusedRows(fx.db, signupId)).toBe(0);
      // Nothing was recorded, so turned on again it is still due.
      organizerEmails(undefined);
      expect(await dueIds(fx.db)).toContain(signupId);
    },
  );
});
